// @vitest-environment node

import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { AUDIO_SIGNAL_MDNS_SERVICE, startAudioSignalMdns } from './audioSignalMdns.js';

class FakeChild extends EventEmitter {
  readonly kill = vi.fn(() => true);
}

function setup(overrides: Partial<Parameters<typeof startAudioSignalMdns>[0]> = {}) {
  const child = new FakeChild();
  const spawnAdvertiser = vi.fn(() => child);
  const logger = { info: vi.fn(), warn: vi.fn() };
  const advertisement = startAudioSignalMdns({
    listeningPort: 3000,
    platform: 'linux',
    environment: {
      PATH: '/test/bin',
      LANG: 'en_US.UTF-8',
      AUDIO_SIGNAL_TOKEN: 'must-not-leak',
      PRIVATE_VALUE: 'also-not-needed',
    },
    spawnAdvertiser,
    logger,
    ...overrides,
  });
  return { advertisement, child, spawnAdvertiser, logger };
}

describe('audio signal DNS-SD advertisement', () => {
  it('publishes the Linux service without inheriting credentials', () => {
    const { advertisement, child, spawnAdvertiser, logger } = setup();

    expect(advertisement).not.toBeNull();
    expect(spawnAdvertiser).toHaveBeenCalledWith(
      'avahi-publish-service',
      ['--domain=local', 'Roon Now Playing', AUDIO_SIGNAL_MDNS_SERVICE, '3000', 'v=1', 'scheme=http'],
      {
        env: { PATH: '/test/bin', LANG: 'en_US.UTF-8' },
        stdio: 'ignore',
        windowsHide: true,
      },
    );
    child.emit('spawn');
    expect(logger.info).toHaveBeenCalledWith(
      'Starting audio signal mDNS advertisement for ' + AUDIO_SIGNAL_MDNS_SERVICE + ' on port 3000',
    );
  });

  it('uses the Bonjour registration contract and public port override on macOS', () => {
    const { spawnAdvertiser } = setup({
      platform: 'darwin',
      listeningPort: 41_327,
      advertisedPort: '8443',
    });

    expect(spawnAdvertiser).toHaveBeenCalledWith(
      'dns-sd',
      ['-R', 'Roon Now Playing', AUDIO_SIGNAL_MDNS_SERVICE, 'local.', '8443', 'v=1', 'scheme=http'],
      expect.any(Object),
    );
  });

  it('keeps startup alive for invalid ports and unsupported platforms', () => {
    const invalid = setup({ advertisedPort: '0' });
    expect(invalid.advertisement).toBeNull();
    expect(invalid.spawnAdvertiser).not.toHaveBeenCalled();
    expect(invalid.logger.warn).toHaveBeenCalledWith(expect.stringContaining('AUDIO_SIGNAL_MDNS_PORT'));

    const unsupported = setup({ platform: 'win32' });
    expect(unsupported.advertisement).toBeNull();
    expect(unsupported.spawnAdvertiser).not.toHaveBeenCalled();
    expect(unsupported.logger.warn).toHaveBeenCalledWith(expect.stringContaining('win32'));
  });

  it('reports publisher failures without retrying and removes registration on shutdown', () => {
    const failed = setup();
    failed.child.emit('error', new Error('publisher missing'));
    failed.child.emit('exit', 1, null);
    expect(failed.spawnAdvertiser).toHaveBeenCalledTimes(1);
    expect(failed.logger.warn).toHaveBeenCalledOnce();
    expect(failed.logger.warn).toHaveBeenCalledWith(expect.stringContaining('publisher missing'));

    const stopped = setup();
    stopped.advertisement?.stop();
    stopped.advertisement?.stop();
    expect(stopped.child.kill).toHaveBeenCalledOnce();
    expect(stopped.child.kill).toHaveBeenCalledWith('SIGTERM');
    stopped.child.emit('exit', null, 'SIGTERM');
    expect(stopped.logger.warn).not.toHaveBeenCalled();
  });
});
