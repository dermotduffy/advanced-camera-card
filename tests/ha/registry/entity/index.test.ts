import { afterEach, describe, expect, it, vi } from 'vitest';

import { ERR_NOT_FOUND } from '../../../../src/ha/const';
import { EntityRegistryManagerLive } from '../../../../src/ha/registry/entity';
import { EntityCache } from '../../../../src/ha/registry/entity/types';
import type { HomeAssistant } from '../../../../src/ha/types';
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

    it('should return null without logging when the registry has no entry', async () => {
      const hass = createHASS();
      vi.mocked(hass.callWS).mockRejectedValueOnce({
        code: ERR_NOT_FOUND,
        message: 'Entity not found',
      });

      const manager = new EntityRegistryManagerLive(new EntityCache());
      expect(await manager.getEntity(hass, 'missing')).toBeNull();

      expect(console.warn).not.toHaveBeenCalled();
    });

    it('should return null and log when the request fails', async () => {
      const hass = createHASS();
      vi.mocked(hass.callWS).mockRejectedValueOnce(new Error('Fetch error'));

      const manager = new EntityRegistryManagerLive(new EntityCache());
      expect(await manager.getEntity(hass, 'test')).toBeNull();

      expect(console.warn).toHaveBeenCalledWith(
        expect.any(AdvancedCameraCardError),
        expect.anything(),
      );
    });
  });

  describe('getMatchingEntities', () => {
    // A `hass` whose `hass.entities` lists these entities.
    const createHASSWithEntities = (entityIDs: string[]): HomeAssistant => {
      const hass = createHASS();
      hass.entities = Object.fromEntries(
        entityIDs.map((entityID) => [entityID, { entity_id: entityID }]),
      );
      return hass;
    };
    const all = () => true;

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
      const hass = createHASSWithEntities(['sensor.other']);

      const manager = new EntityRegistryManagerLive(new EntityCache());
      expect(await manager.getMatchingEntities(hass, () => false)).toEqual([]);
      expect(hass.callWS).not.toHaveBeenCalled();
    });

    it('should fetch only the uncached entries, in one request', async () => {
      const cachedEntity = createRegistryEntity({ entity_id: 'cached' });
      const notCachedEntity = createRegistryEntity({ entity_id: 'not-cached' });

      const cache = new EntityCache();
      cache.set('cached', cachedEntity);

      const hass = createHASSWithEntities(['cached', 'not-cached', 'missing']);
      const manager = new EntityRegistryManagerLive(cache);

      // Home Assistant answers `null` for an entity it does not know.
      vi.mocked(hass.callWS).mockResolvedValueOnce({
        missing: null,
        'not-cached': notCachedEntity,
      });

      expect(await manager.getMatchingEntities(hass, all)).toEqual([
        cachedEntity,
        notCachedEntity,
      ]);
      expect(hass.callWS).toHaveBeenCalledTimes(1);
      expect(hass.callWS).toHaveBeenCalledWith({
        type: 'config/entity_registry/get_entries',
        entity_ids: ['not-cached', 'missing'],
      });
      expect(console.warn).not.toHaveBeenCalled();

      // Fetched entries are cached.
      expect(await manager.getEntity(hass, 'not-cached')).toEqual(notCachedEntity);
      expect(hass.callWS).toHaveBeenCalledTimes(1);
    });

    it('should not fetch when every entry is cached', async () => {
      const cachedEntity = createRegistryEntity({ entity_id: 'cached' });
      const cache = new EntityCache();
      cache.set('cached', cachedEntity);

      const hass = createHASSWithEntities(['cached']);
      const manager = new EntityRegistryManagerLive(cache);

      expect(await manager.getMatchingEntities(hass, all)).toEqual([cachedEntity]);
      expect(hass.callWS).not.toHaveBeenCalled();
    });

    it('should share a fetch in flight with a concurrent caller', async () => {
      const a = createRegistryEntity({ entity_id: 'a' });
      const b = createRegistryEntity({ entity_id: 'b' });
      const c = createRegistryEntity({ entity_id: 'c' });

      const hass = createHASSWithEntities(['a', 'b', 'c']);
      vi.mocked(hass.callWS)
        .mockResolvedValueOnce({ a, b })
        .mockResolvedValueOnce({ c });

      const manager = new EntityRegistryManagerLive(new EntityCache());

      expect(
        await Promise.all([
          manager.getMatchingEntities(hass, (entity) => entity.entity_id !== 'c'),
          manager.getMatchingEntities(hass, (entity) => entity.entity_id !== 'a'),
        ]),
      ).toEqual([
        [a, b],
        [b, c],
      ]);
      expect(hass.callWS).toHaveBeenCalledTimes(2);
      expect(hass.callWS).toHaveBeenNthCalledWith(2, {
        type: 'config/entity_registry/get_entries',
        entity_ids: ['c'],
      });
    });

    it('should log to console on error and fetch again later', async () => {
      const entity = createRegistryEntity({ entity_id: 'entity' });
      const hass = createHASSWithEntities(['entity']);
      vi.mocked(hass.callWS)
        .mockRejectedValueOnce(new Error('Fetch error'))
        .mockResolvedValueOnce({ entity });

      const manager = new EntityRegistryManagerLive(new EntityCache());

      expect(await manager.getMatchingEntities(hass, all)).toEqual([]);
      expect(console.warn).toHaveBeenCalledWith(
        expect.any(AdvancedCameraCardError),
        expect.anything(),
      );

      expect(await manager.getMatchingEntities(hass, all)).toEqual([entity]);
      expect(hass.callWS).toHaveBeenCalledTimes(2);
    });
  });
});
