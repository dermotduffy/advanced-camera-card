import {
  EntityCache,
  type Entity,
  type EntityRegistryManager,
} from '../../../../src/ha/registry/entity/types';
import type {
  EntityRegistryDisplayEntry,
  HomeAssistant,
} from '../../../../src/ha/types';
import { createDisplayEntities } from '../../../test-utils';

export class EntityRegistryManagerMock implements EntityRegistryManager {
  private _cache = new EntityCache();

  constructor(data?: Entity[]) {
    data?.forEach((entity) => {
      this._cache.set(entity.entity_id, entity);
    });
  }

  public async getEntity(
    _hass: HomeAssistant,
    entityID: string,
  ): Promise<Entity | null> {
    return this._cache.get(entityID);
  }

  // Ignores `_hass`: the `hass.entities` entries are built from this mock's own
  // entities, so tests do not have to set up both.
  public async getMatchingEntities(
    _hass: HomeAssistant,
    shouldLookUp: (entity: EntityRegistryDisplayEntry) => boolean,
  ): Promise<Entity[]> {
    const entities = this._cache.getMatches(() => true);
    const displayEntities = createDisplayEntities(entities);
    return entities.filter((entity) => {
      const displayEntity = displayEntities[entity.entity_id];
      return !!displayEntity && shouldLookUp(displayEntity);
    });
  }
}
