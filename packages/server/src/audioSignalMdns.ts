import { spawn, type SpawnOptions } from 'node:child_process';

export const AUDIO_SIGNAL_MDNS_SERVICE = '_roon-nowplay._tcp';
const INSTANCE_NAME = 'Roon Now Playing';
const TXT_RECORDS = ['v=1', 'scheme=http'];

interface AdvertiserChild {
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'spawn', listener: () => void): this;
  once(event: 'error', listener: (error: Error) => void): this;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
}
type SpawnAdvertiser = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => AdvertiserChild;

interface AdvertisementLogger {
  info(message: string): void;
  warn(message: string): void;
}

interface AudioSignalMdnsOptions {
  listeningPort: number;
  advertisedPort?: string;
  advertisedPortVariable?: 'MDNS_PORT' | 'AUDIO_SIGNAL_MDNS_PORT';
  platform?: NodeJS.Platform;
  environment?: NodeJS.ProcessEnv;
  spawnAdvertiser?: SpawnAdvertiser;
  logger: AdvertisementLogger;
}

export interface AudioSignalMdnsAdvertisement {
  stop(): void;
}

function parsePort(value: string | undefined, fallback: number): number | null {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65_535 ? parsed : null;
}

function advertiserEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    PATH: source.PATH || '/usr/local/bin:/usr/bin:/bin',
  };
  for (const name of ['LANG', 'LC_ALL', 'DBUS_SYSTEM_BUS_ADDRESS'] as const) {
    if (source[name]) environment[name] = source[name];
  }
  return environment;
}

export function startAudioSignalMdns(options: AudioSignalMdnsOptions): AudioSignalMdnsAdvertisement | null {
  const platform = options.platform ?? process.platform;
  const port = parsePort(options.advertisedPort, options.listeningPort);
  if (port === null) {
    const variable = options.advertisedPortVariable ?? 'AUDIO_SIGNAL_MDNS_PORT';
    options.logger.warn(`Audio signal mDNS disabled: ${variable} must be an integer from 1 to 65535`);
    return null;
  }

  let command: string;
  let args: string[];
  if (platform === 'linux') {
    command = 'avahi-publish-service';
    args = ['--domain=local', INSTANCE_NAME, AUDIO_SIGNAL_MDNS_SERVICE, String(port), ...TXT_RECORDS];
  } else if (platform === 'darwin') {
    command = 'dns-sd';
    args = ['-R', INSTANCE_NAME, AUDIO_SIGNAL_MDNS_SERVICE, 'local.', String(port), ...TXT_RECORDS];
  } else {
    options.logger.warn('Audio signal mDNS disabled: ' + platform + ' has no supported DNS-SD publisher');
    return null;
  }

  let child: AdvertiserChild;
  try {
    child = (options.spawnAdvertiser ?? spawn)(
      command,
      args,
      {
        env: advertiserEnvironment(options.environment ?? process.env),
        stdio: 'ignore',
        windowsHide: true,
      },
    );
  } catch (error) {
    options.logger.warn('Audio signal mDNS could not start ' + command + ': ' + String(error));
    return null;
  }

  let stopping = false;
  let failed = false;
  child.once('spawn', () => {
    options.logger.info(
      'Starting audio signal mDNS advertisement for ' + AUDIO_SIGNAL_MDNS_SERVICE + ' on port ' + port,
    );
  });
  child.once('error', (error) => {
    failed = true;
    options.logger.warn('Audio signal mDNS could not start ' + command + ': ' + error.message);
  });
  child.once('exit', (code, signal) => {
    if (!stopping && !failed) {
      const reason = signal ? 'signal ' + signal : 'status ' + (code ?? 'unknown');
      options.logger.warn('Audio signal mDNS publisher exited with ' + reason);
    }
  });

  return {
    stop(): void {
      if (stopping) return;
      stopping = true;
      child.kill('SIGTERM');
    },
  };
}
