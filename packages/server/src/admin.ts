import { Router } from 'express';
import type { WebSocketManager } from './websocket.js';
import {
  LAYOUTS, FONTS, BACKGROUNDS, VISUALIZER_SCENES, VISUALIZER_RENDER_SCALES,
  isVisualizerScene, isVisualizerRenderScale, type ServerRemoteSettingsMessage,
} from '@roon-screen-cover/shared';
import { logger } from './logger.js';
import { loadDisplaySettings, saveDisplaySettings, validateDisplaySettingsUpdate } from './display-settings.js';

export function createAdminRouter(wsManager: WebSocketManager): Router {
  const router = Router();

  // Get all connected clients
  router.get('/clients', (_req, res) => {
    const clients = wsManager.getAllClientsMetadata();
    res.json({ clients });
  });

  // Get available zones
  router.get('/zones', (_req, res) => {
    const zones = wsManager.getZones();
    res.json({ zones });
  });

  router.get('/display-options', (_req, res) => {
    res.json({
      layouts: LAYOUTS,
      fonts: FONTS,
      backgrounds: BACKGROUNDS,
      scenes: VISUALIZER_SCENES,
    });
  });

  // Set client friendly name
  router.post('/clients/:clientId/name', (req, res) => {
    const { clientId } = req.params;
    const { name } = req.body as { name?: string };

    if (name !== undefined && name !== null && typeof name !== 'string') {
      res.status(400).json({ error: 'Name must be a string or null' });
      return;
    }

    if (name && name.length > 50) {
      res.status(400).json({ error: 'Name must be 50 characters or fewer' });
      return;
    }

    // Check uniqueness — another screen shouldn't already have this name
    if (name) {
      const existing = wsManager.getClientByFriendlyName(name);
      if (existing && existing.clientId !== clientId) {
        res.status(409).json({ error: 'Name already in use by another screen' });
        return;
      }
    }

    const success = wsManager.setClientFriendlyName(clientId, name || null);
    if (success) {
      logger.info(`Set friendly name for ${clientId}: ${name || '(cleared)'}`);
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Client not found' });
    }
  });

  // Push settings to client
  router.post('/clients/:clientId/push', (req, res) => {
    const { clientId } = req.params;
    const {
      layout, font, background, scene, visualizerRenderScale, zoneId,
      fontScaleOverride, artworkScaleOverride, enabledLayouts, lockInteractions, showRatingMetadata,
    } = req.body as Omit<ServerRemoteSettingsMessage, 'type' | 'zoneName'>;

    // Validate layout
    if (layout !== undefined && !(LAYOUTS as readonly string[]).includes(layout)) {
      res.status(400).json({ error: `Invalid layout. Must be one of: ${LAYOUTS.join(', ')}` });
      return;
    }

    // Validate font
    if (font !== undefined && !(FONTS as readonly string[]).includes(font)) {
      res.status(400).json({ error: `Invalid font. Must be one of: ${FONTS.join(', ')}` });
      return;
    }

    // Validate background
    if (background !== undefined && !(BACKGROUNDS as readonly string[]).includes(background)) {
      res.status(400).json({ error: `Invalid background. Must be one of: ${BACKGROUNDS.join(', ')}` });
      return;
    }

    if (scene !== undefined && !isVisualizerScene(scene)) {
      res.status(400).json({ error: `Invalid scene. Must be one of: ${VISUALIZER_SCENES.join(', ')}` });
      return;
    }

    if (visualizerRenderScale !== undefined && visualizerRenderScale !== null && !isVisualizerRenderScale(visualizerRenderScale)) {
      res.status(400).json({ error: `visualizerRenderScale must be one of: ${VISUALIZER_RENDER_SCALES.join(', ')}, or null` });
      return;
    }

    // Validate fontScaleOverride
    if (fontScaleOverride !== undefined && fontScaleOverride !== null) {
      if (typeof fontScaleOverride !== 'number' || fontScaleOverride < 0.75 || fontScaleOverride > 1.5) {
        res.status(400).json({ error: 'fontScaleOverride must be a number between 0.75 and 1.5, or null' });
        return;
      }
    }

    // Validate artworkScaleOverride
    if (artworkScaleOverride !== undefined && artworkScaleOverride !== null) {
      if (typeof artworkScaleOverride !== 'number' || artworkScaleOverride < 50 || artworkScaleOverride > 100) {
        res.status(400).json({ error: 'artworkScaleOverride must be a number between 50 and 100, or null' });
        return;
      }
    }

    // Validate enabledLayouts
    if (enabledLayouts !== undefined && enabledLayouts !== null) {
      if (!Array.isArray(enabledLayouts) || enabledLayouts.length === 0) {
        res.status(400).json({ error: 'enabledLayouts must be a non-empty array of layout types, or null' });
        return;
      }
      for (const l of enabledLayouts) {
        if (!(LAYOUTS as readonly string[]).includes(l)) {
          res.status(400).json({ error: `Invalid layout in enabledLayouts: ${l}. Must be one of: ${LAYOUTS.join(', ')}` });
          return;
        }
      }
    }

    // Validate lockInteractions
    if (lockInteractions !== undefined && typeof lockInteractions !== 'boolean') {
      res.status(400).json({ error: 'lockInteractions must be a boolean' });
      return;
    }

    // Check if any settings provided
    if (showRatingMetadata !== undefined && typeof showRatingMetadata !== 'boolean') {
      res.status(400).json({ error: 'showRatingMetadata must be a boolean' });
      return;
    }

    const settings = {
      layout, font, background, scene, visualizerRenderScale, zoneId,
      fontScaleOverride, artworkScaleOverride, enabledLayouts, lockInteractions, showRatingMetadata,
    };
    if (Object.values(settings).every((value) => value === undefined)) {
      res.status(400).json({ error: 'At least one setting is required' });
      return;
    }

    const success = wsManager.pushSettingsToClient(clientId, settings);
    if (success) {
      logger.info(
        `Pushed settings to ${clientId}: layout=${layout}, font=${font}, background=${background}, scene=${scene}, visualizerRenderScale=${visualizerRenderScale}, zoneId=${zoneId}, fontScaleOverride=${fontScaleOverride}, artworkScaleOverride=${artworkScaleOverride}, enabledLayouts=${enabledLayouts}, lockInteractions=${lockInteractions}, showRatingMetadata=${showRatingMetadata}`
      );
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Client not found or not connected' });
    }
  });

  // Get screen by friendly name
  router.get('/screens/:friendlyName', (req, res) => {
    const { friendlyName } = req.params;
    const client = wsManager.getClientByFriendlyName(friendlyName);
    if (client) {
      res.json({ client });
    } else {
      res.status(404).json({ error: 'Screen not found' });
    }
  });

  // Get display settings
  router.get('/display-settings', (_req, res) => {
    const settings = loadDisplaySettings();
    res.json(settings);
  });

  // Update display settings
  router.post('/display-settings', (req, res) => {
    const error = validateDisplaySettingsUpdate(req.body);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    const settings = loadDisplaySettings();
    Object.assign(settings, req.body);

    try {
      saveDisplaySettings(settings);
    } catch (saveError) {
      logger.error(`Failed to save display settings: ${saveError instanceof Error ? saveError.message : 'unknown error'}`);
      res.status(500).json({ error: 'Failed to save display settings' });
      return;
    }
    wsManager.broadcastDisplaySettings(settings);
    res.json(settings);
  });

  // Remove a client (full reset)
  router.delete('/clients/:clientId', (req, res) => {
    const { clientId } = req.params;
    const success = wsManager.removeClient(clientId);
    if (success) {
      logger.info(`Removed client ${clientId}`);
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Client not found' });
    }
  });

  return router;
}
