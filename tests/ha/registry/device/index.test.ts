import { afterEach, describe, expect, it, vi } from 'vitest';

import { DeviceRegistryManager } from '../../../../src/ha/registry/device';
import { DeviceCache } from '../../../../src/ha/registry/device/types';
import { AdvancedCameraCardError } from '../../../../src/types';
import { createHASS, createRegistryDevice } from '../../../test-utils.js';

vi.spyOn(global.console, 'warn').mockImplementation(() => true);

describe('DeviceRegistryManager', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getDevice', () => {
    it('should not fetch when cached', async () => {
      const cache = new DeviceCache();
      const testDevice = createRegistryDevice({ id: 'test' });

      cache.set('test', testDevice);

      const hass = createHASS();
      const manager = new DeviceRegistryManager(cache);
      expect(await manager.getDevice(hass, 'test')).toEqual(testDevice);

      expect(hass.callWS).not.toHaveBeenCalled();
    });

    it('should fetch and cache when not cached', async () => {
      const testDevice = createRegistryDevice({ id: 'test' });

      const hass = createHASS();
      const manager = new DeviceRegistryManager(new DeviceCache());
      vi.mocked(hass.callWS).mockResolvedValueOnce([testDevice]);

      expect(await manager.getDevice(hass, 'test')).toEqual(testDevice);
      expect(hass.callWS).toHaveBeenCalledTimes(1);

      expect(await manager.getDevice(hass, 'test')).toEqual(testDevice);
      expect(hass.callWS).toHaveBeenCalledTimes(1);

      expect(await manager.getDevice(hass, 'missing')).toBeNull();

      // The fetch call is called exactly once.
      expect(hass.callWS).toHaveBeenCalledTimes(1);
    });

    it('should fetch once for callers that arrive while a fetch is running', async () => {
      const testDevice = createRegistryDevice({ id: 'test' });

      const hass = createHASS();
      const manager = new DeviceRegistryManager(new DeviceCache());
      vi.mocked(hass.callWS).mockResolvedValueOnce([testDevice]);

      expect(
        await Promise.all([
          manager.getDevice(hass, 'test'),
          manager.getDevice(hass, 'test'),
        ]),
      ).toEqual([testDevice, testDevice]);

      expect(hass.callWS).toHaveBeenCalledTimes(1);
    });

    // See: https://github.com/dermotduffy/advanced-camera-card/issues/2949
    it('should fetch devices from a list that includes child devices', async () => {
      const testDevice = createRegistryDevice({ id: 'test' });

      // A child device as Home Assistant serializes it: without the hardware
      // metadata or the config entry list that a regular device has.
      const childDevice = {
        id: 'child',
        parent_device_id: 'test',
        config_entry_id: 'config-entry',
        config_subentry_id: null,
        area_id: null,
        name: 'Left channel',
        name_by_user: null,
        labels: [],
        identifiers: [['demo', 'left']],
        disabled_by: null,
        created_at: 1723987200.0,
        modified_at: 1723987200.0,
      };

      const hass = createHASS();
      const manager = new DeviceRegistryManager(new DeviceCache());
      vi.mocked(hass.callWS).mockResolvedValueOnce([testDevice, childDevice]);

      expect(await manager.getDevice(hass, 'test')).toEqual(testDevice);
      expect(await manager.getDevice(hass, 'child')).toEqual({
        id: 'child',
        config_entry_id: 'config-entry',
      });
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('should return null when fetch fails', async () => {
      const hass = createHASS();
      vi.mocked(hass.callWS).mockRejectedValueOnce(new Error('Fetch error'));

      const manager = new DeviceRegistryManager(new DeviceCache());
      expect(await manager.getDevice(hass, 'test')).toBeNull();

      expect(console.warn).toHaveBeenCalledWith(
        expect.any(AdvancedCameraCardError),
        expect.anything(),
      );
    });

    it('should fetch again after a failure', async () => {
      const testDevice = createRegistryDevice({ id: 'test' });

      const hass = createHASS();
      vi.mocked(hass.callWS)
        .mockRejectedValueOnce(new Error('Fetch error'))
        .mockResolvedValueOnce([testDevice]);

      const manager = new DeviceRegistryManager(new DeviceCache());

      expect(await manager.getDevice(hass, 'test')).toBeNull();
      expect(await manager.getDevice(hass, 'test')).toEqual(testDevice);

      expect(hass.callWS).toHaveBeenCalledTimes(2);
    });
  });

  it('getMatchingDevices', async () => {
    const matchingDevice = createRegistryDevice({ id: 'matching' });
    const notMatchingDevice = createRegistryDevice({ id: 'not-matching' });
    const hass = createHASS();

    vi.mocked(hass.callWS).mockResolvedValueOnce([matchingDevice, notMatchingDevice]);

    const manager = new DeviceRegistryManager(new DeviceCache());
    expect(
      await manager.getMatchingDevices(hass, (entity) => entity.id == 'matching'),
    ).toEqual([matchingDevice]);
  });
});
