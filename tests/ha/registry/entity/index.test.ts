import { afterEach, describe, expect, it, vi } from 'vitest';

import { EntityRegistryManagerLive } from '../../../../src/ha/registry/entity';
import { EntityCache } from '../../../../src/ha/registry/entity/types';
import { AdvancedCameraCardError } from '../../../../src/types';
import { createHASS, createRegistryEntity } from '../../../test-utils.js';

vi.spyOn(global.console, 'warn').mockImplementation(() => true);

describe('EntityRegistryManager', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getEntity', () => {
    it('should not fetch when cached', async () => {
      const cache = new EntityCache();
      const testEntity = createRegistryEntity({ entity_id: 'test' });

      cache.set('test', testEntity);

      const hass = createHASS();
      const manager = new EntityRegistryManagerLive(cache);
      expect(await manager.getEntity(hass, 'test')).toEqual(testEntity);

      expect(hass.callWS).not.toHaveBeenCalled();
    });

    it('should fetch and cache when not cached', async () => {
      const testEntity = createRegistryEntity({ entity_id: 'test' });

      const hass = createHASS();
      const manager = new EntityRegistryManagerLive(new EntityCache());
      vi.mocked(hass.callWS).mockResolvedValueOnce(testEntity);

      expect(await manager.getEntity(hass, 'test')).toEqual(testEntity);
      expect(hass.callWS).toHaveBeenCalledTimes(1);

      expect(await manager.getEntity(hass, 'test')).toEqual(testEntity);
      expect(hass.callWS).toHaveBeenCalledTimes(1);
    });

    it('should return null when entity does not exist', async () => {
      const hass = createHASS();
      vi.mocked(hass.callWS).mockRejectedValueOnce(new Error('Not found'));

      const manager = new EntityRegistryManagerLive(new EntityCache());
      expect(await manager.getEntity(hass, 'missing')).toBeNull();

      expect(console.warn).toHaveBeenCalledWith(
        expect.any(AdvancedCameraCardError),
        expect.anything(),
      );
    });
  });

  describe('getEntities', () => {
    it('should fetch only the uncached entries, in one request', async () => {
      const cachedEntity = createRegistryEntity({ entity_id: 'cached' });
      const notCachedEntity = createRegistryEntity({ entity_id: 'not-cached' });

      const cache = new EntityCache();
      cache.set('cached', cachedEntity);

      const hass = createHASS();
      const manager = new EntityRegistryManagerLive(cache);
      vi.mocked(hass.callWS).mockResolvedValueOnce({
        'not-cached': notCachedEntity,
        missing: null,
      });

      expect(
        await manager.getEntities(hass, ['cached', 'not-cached', 'missing']),
      ).toEqual(
        new Map([
          ['cached', cachedEntity],
          ['not-cached', notCachedEntity],
        ]),
      );
      expect(hass.callWS).toHaveBeenCalledTimes(1);
      expect(hass.callWS).toHaveBeenCalledWith({
        type: 'config/entity_registry/get_entries',
        entity_ids: ['not-cached', 'missing'],
      });

      // Fetched entries are cached.
      expect(await manager.getEntity(hass, 'not-cached')).toEqual(notCachedEntity);
      expect(hass.callWS).toHaveBeenCalledTimes(1);
    });

    it('should not fetch when every entry is cached', async () => {
      const cachedEntity = createRegistryEntity({ entity_id: 'cached' });
      const cache = new EntityCache();
      cache.set('cached', cachedEntity);

      const hass = createHASS();
      const manager = new EntityRegistryManagerLive(cache);

      expect(await manager.getEntities(hass, ['cached'])).toEqual(
        new Map([['cached', cachedEntity]]),
      );
      expect(hass.callWS).not.toHaveBeenCalled();
    });

    it('should share a fetch in flight with a concurrent caller', async () => {
      const a = createRegistryEntity({ entity_id: 'a' });
      const b = createRegistryEntity({ entity_id: 'b' });
      const c = createRegistryEntity({ entity_id: 'c' });

      const hass = createHASS();
      vi.mocked(hass.callWS)
        .mockResolvedValueOnce({ a, b })
        .mockResolvedValueOnce({ c });

      const manager = new EntityRegistryManagerLive(new EntityCache());

      expect(
        await Promise.all([
          manager.getEntities(hass, ['a', 'b']),
          manager.getEntities(hass, ['b', 'c']),
        ]),
      ).toEqual([
        new Map([
          ['a', a],
          ['b', b],
        ]),
        new Map([
          ['b', b],
          ['c', c],
        ]),
      ]);
      expect(hass.callWS).toHaveBeenCalledTimes(2);
      expect(hass.callWS).toHaveBeenNthCalledWith(2, {
        type: 'config/entity_registry/get_entries',
        entity_ids: ['c'],
      });
    });

    it('should log to console on error and fetch again later', async () => {
      const entity = createRegistryEntity({ entity_id: 'entity' });
      const hass = createHASS();
      vi.mocked(hass.callWS)
        .mockRejectedValueOnce(new Error('Fetch error'))
        .mockResolvedValueOnce({ entity });

      const manager = new EntityRegistryManagerLive(new EntityCache());

      expect(await manager.getEntities(hass, ['entity'])).toEqual(new Map());
      expect(console.warn).toHaveBeenCalledWith(
        expect.any(AdvancedCameraCardError),
        expect.anything(),
      );

      expect(await manager.getEntities(hass, ['entity'])).toEqual(
        new Map([['entity', entity]]),
      );
      expect(hass.callWS).toHaveBeenCalledTimes(2);
    });
  });

  describe('getMatchingEntities', () => {
    it('should fetch only the entries whose display entry matches', async () => {
      const first = createRegistryEntity({ entity_id: 'binary_sensor.first' });
      const second = createRegistryEntity({ entity_id: 'binary_sensor.second' });

      const hass = createHASS();
      hass.entities = {
        'binary_sensor.first': { entity_id: 'binary_sensor.first', platform: 'match' },
        'sensor.other': { entity_id: 'sensor.other', platform: 'other' },
        'binary_sensor.second': { entity_id: 'binary_sensor.second', platform: 'match' },
      };
      vi.mocked(hass.callWS).mockResolvedValueOnce({
        'binary_sensor.second': second,
        'binary_sensor.first': first,
      });

      const manager = new EntityRegistryManagerLive(new EntityCache());
      expect(
        await manager.getMatchingEntities(hass, (entity) => entity.platform === 'match'),
      ).toEqual([first, second]);
      expect(hass.callWS).toHaveBeenCalledWith({
        type: 'config/entity_registry/get_entries',
        entity_ids: ['binary_sensor.first', 'binary_sensor.second'],
      });
    });

    it('should not fetch when nothing matches', async () => {
      const hass = createHASS();
      hass.entities = {
        'sensor.other': { entity_id: 'sensor.other', platform: 'other' },
      };

      const manager = new EntityRegistryManagerLive(new EntityCache());
      expect(
        await manager.getMatchingEntities(hass, (entity) => entity.platform === 'match'),
      ).toEqual([]);
      expect(hass.callWS).not.toHaveBeenCalled();
    });
  });
});
