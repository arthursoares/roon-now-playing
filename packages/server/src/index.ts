import express from 'express';
import { createServer } from 'http';
import type { Socket } from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import type { NowPlaying } from '@roon-screen-cover/shared';
import { getRoonClient, isRoonEnabled } from './roon.js';
import { WebSocketManager } from './websocket.js';
import { ArtworkWarmer, createArtworkRouter } from './artwork.js';
import { createAdminRouter } from './admin.js';
import { createFactsRouter } from './facts.js';
import { ClientNameStore } from './clientNames.js';
import { ClientSettingsStore } from './clientSettings.js';
import { logger } from './logger.js';
import { ExternalSourceManager } from './externalSources.js';
import { SourcesConfigStore } from './sourcesConfig.js';
import { createSourcesRouter } from './routes/sources.js';
import { cacheBase64Artwork, cacheExternalArtwork } from './artwork.js';
import { AlbumHistoryStore } from './albumHistory.js';
import { CodexAuthService } from './codexAuth.js';
import { createCodexAccountRouter } from './routes/codex.js';
import { CodexFactsService } from './codexFacts.js';
import { createAudioSignalAdminRouter, createAudioSignalRouter } from './routes/audioSignal.js';
import { AudioSignalRegistry } from './audioSignalRegistry.js';
import { startAudioSignalMdns, type AudioSignalMdnsAdvertisement } from './audioSignalMdns.js';
import { OpenAIOAuthService } from './openaiOAuth.js';
import { createOpenAIOAuthRouter } from './routes/openaiOAuth.js';
import { createRoonLibraryRouter, resolveRoonLibrarySdk } from './routes/roonLibrary.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';

async function main(): Promise<void> {
  const app = express();
  const server = createServer(app);
  const sockets = new Set<Socket>();
  let shuttingDown = false;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  // Existing keep-alive connections must not start new writes during disposal.
  app.use((_req, res, next) => {
    if (shuttingDown) {
      res.set('Connection', 'close').status(503).json({ error: 'Server shutting down' });
      return;
    }
    next();
  });
  const codexRequested = process.env.CODEX_ENABLED === 'true';
  const codexAuth = codexRequested
    ? new CodexAuthService({
      homeDir: path.resolve(process.env.CODEX_ACCOUNT_DIR || path.join(process.env.DATA_DIR || './config', 'codex-account')),
      binaryPath: process.env.CODEX_BINARY || 'codex',
      generationEnabled: true,
    })
    : null;
  const codexFacts = codexAuth ? new CodexFactsService({ client: codexAuth }) : undefined;
  const openaiOAuth = new OpenAIOAuthService();

  // Initialize Roon client
  const roonClient = getRoonClient();

  // Initialize client name store
  const clientNameStore = new ClientNameStore();

  // Initialize client settings store
  const clientSettingsStore = new ClientSettingsStore();

  // Initialize sources config store
  const sourcesConfigStore = new SourcesConfigStore();

  // Initialize external source manager
  const externalSourceManager = new ExternalSourceManager();
  externalSourceManager.setArtworkCallback(cacheExternalArtwork);
  externalSourceManager.setBase64ArtworkCallback(cacheBase64Artwork);

  // Initialize WebSocket manager
  const wsManager = new WebSocketManager(server, roonClient);

  // Load saved friendly names into WebSocket manager
  wsManager.loadFriendlyNames(clientNameStore.getAll());

  // Set up persistence callback for name changes
  wsManager.setFriendlyNameChangeCallback((clientId, name) => {
    clientNameStore.set(clientId, name);
  });

  // Wire client settings store for persistence
  wsManager.setClientSettingsStore(clientSettingsStore);
  wsManager.setAlbumHistoryStore(new AlbumHistoryStore());

  // Keep covers for played albums cached for the Album Wall, even with no display connected.
  if (roonClient) {
    const artworkWarmer = new ArtworkWarmer(roonClient);
    roonClient.on('now_playing', (nowPlaying: NowPlaying) => { void artworkWarmer.warm(nowPlaying); });
  }

  // Connect external source manager to WebSocket
  wsManager.setExternalSourceManager(externalSourceManager);

  const audioSignalToken = process.env.AUDIO_SIGNAL_TOKEN;
  const audioSignalEnabled = Boolean(audioSignalToken) || process.env.AUDIO_SIGNAL_ENABLED === 'true';
  const audioSignalRegistry = audioSignalEnabled
    ? new AudioSignalRegistry(process.env.DATA_DIR || './config', {
      enabled: true,
      legacyToken: audioSignalToken,
      legacyOutputId: process.env.AUDIO_SIGNAL_ROON_OUTPUT_ID,
    })
    : null;
  const listAudioSignalOutputs = () => roonClient?.getAudioSignalOutputs() ?? [];
  app.use('/api/admin/audio-signal', createAudioSignalAdminRouter(audioSignalRegistry, listAudioSignalOutputs));
  if (audioSignalRegistry) {
    const externalZoneId = process.env.AUDIO_SIGNAL_EXTERNAL_ZONE_ID;
    app.use('/api/experimental/audio-signal', createAudioSignalRouter({
      registry: audioSignalRegistry,
      resolveZone: (outputId, helperId) => {
        if (roonClient && outputId) return roonClient.getPlayingZoneForOutput(outputId);
        if (
          helperId === 'legacy'
          && externalZoneId
          && externalSourceManager.getNowPlaying(externalZoneId)?.state === 'playing'
        ) {
          return externalZoneId;
        }
        return null;
      },
      listOutputs: listAudioSignalOutputs,
      forward: (zoneId, signal) => wsManager.publishAudioSignal(zoneId, signal),
    }));
  }

  // API routes. Raise the body limit above the 100kb default so external-source
  // pushers can include embedded artwork (base64 / data: URLs) in now-playing
  // payloads without hitting PayloadTooLargeError.
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createArtworkRouter(roonClient));
  app.use('/api/admin', createAdminRouter(wsManager));
  app.use('/api', createFactsRouter({ codexFacts, openaiOAuth }));
  app.use('/api/openai-oauth', createOpenAIOAuthRouter(openaiOAuth));
  app.use('/api/sources', createSourcesRouter(externalSourceManager, sourcesConfigStore));
  app.use('/api/codex', createCodexAccountRouter({ service: codexAuth, generationEnabled: !!codexFacts }));
  const librarySdkPath = resolveRoonLibrarySdk(roonClient !== null);
  if (roonClient && librarySdkPath) {
    app.use('/api/roon/library-details', createRoonLibraryRouter({ roonClient, sdkPath: librarySdkPath }));
  }

  // Zones endpoint
  app.get('/api/zones', (_req, res) => {
    const roonZones = roonClient?.getZones().map(z => ({ ...z, source: 'roon' as const })) ?? [];
    const externalZones = externalSourceManager.getZones().map(z => ({ ...z, source: 'external' as const }));
    res.json({
      zones: [...roonZones, ...externalZones],
      connected: roonClient?.isConnected() ?? false,
      roon_enabled: isRoonEnabled(),
    });
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      roon_enabled: isRoonEnabled(),
      roon_connected: roonClient?.isConnected() ?? false,
      clients: wsManager.getConnectedClientCount(),
    });
  });

  // Serve static files from client build (in production)
  const clientDistPath = path.resolve(__dirname, '../../client/dist');
  app.use(express.static(clientDistPath));

  // SPA fallback - serve index.html for all non-API routes
  // Express 5 requires named wildcard parameters
  app.get('*splat', (req, res, next) => {
    // Skip API routes
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDistPath, 'index.html'), (err) => {
      if (err) {
        // In development, client might not be built yet
        res.status(200).send(`
          <!DOCTYPE html>
          <html>
            <head><title>Roon Screen Cover</title></head>
            <body>
              <h1>Roon Screen Cover</h1>
              <p>Client not built. Run <code>pnpm build:client</code> or <code>pnpm dev</code></p>
            </body>
          </html>
        `);
      }
    });
  });

  // Start Roon discovery (only if enabled)
  if (roonClient) {
    roonClient.start();
  }

  // Start HTTP server
  let mdns: AudioSignalMdnsAdvertisement | null = null;
  server.listen(PORT, HOST, () => {
    const address = server.address();
    const port = address && typeof address === 'object' ? address.port : PORT;
    logger.info(`Server running at http://${HOST}:${port}`);
    const mdnsEnabled = process.env.MDNS_ENABLED === 'true';
    const legacyMdnsEnabled = audioSignalRegistry !== null && process.env.AUDIO_SIGNAL_MDNS === 'true';
    if (mdnsEnabled || legacyMdnsEnabled) {
      const mdnsPort = mdnsEnabled ? process.env.MDNS_PORT : undefined;
      mdns = startAudioSignalMdns({
        listeningPort: port,
        advertisedPort: mdnsPort ?? (legacyMdnsEnabled ? process.env.AUDIO_SIGNAL_MDNS_PORT : undefined),
        advertisedPortVariable: mdnsPort === undefined ? 'AUDIO_SIGNAL_MDNS_PORT' : 'MDNS_PORT',
        logger,
      });
    }
    if (roonClient) {
      logger.info('Waiting for Roon Core pairing...');
    } else {
      logger.info('Roon integration disabled (ROON_ENABLED=false)');
    }
  });

  // Graceful shutdown
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received, shutting down...`);
    mdns?.stop();
    // Arm the deadline before awaiting any service. Keep existing serialized
    // persistence/disposal paths; shutdown does not introduce another writer.
    const deadline = setTimeout(() => {
      logger.error('Shutdown deadline reached; forcing exit');
      for (const socket of sockets) socket.destroy();
      process.exit(1);
    }, 3000);
    const httpClosed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();
    const wsClosed = wsManager.close();
    // Includes incomplete HTTP requests and upgraded sockets, which
    // closeAllConnections alone cannot cover.
    const drainDeadline = setTimeout(() => {
      for (const socket of sockets) socket.destroy();
    }, 750);
    let exitCode = 0;
    try {
      await codexFacts?.dispose();
    } catch {
      logger.error('Failed to dispose Codex facts during shutdown');
      exitCode = 1;
    }
    try {
      await codexAuth?.dispose();
    } catch {
      logger.error('Failed to dispose Codex account during shutdown');
      exitCode = 1;
    }
    await Promise.all([httpClosed, wsClosed]);
    clearTimeout(drainDeadline);
    clearTimeout(deadline);
    logger.info('Server closed');
    process.exit(exitCode);
  };
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
}

main().catch((error) => {
  logger.error(`Failed to start server: ${error}`);
  process.exit(1);
});
