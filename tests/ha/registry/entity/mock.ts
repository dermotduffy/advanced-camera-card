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

  // Matches against the `hass.entities` this registry would give, rather than
  // the one passed in.
  public async getMatchingEntities(
    _hass: HomeAssistant,
    func: (entity: EntityRegistryDisplayEntry) => boolean,
  ): Promise<Entity[]> {
    const entities = this._cache.getMatches(() => true);
    const displayEntities = createDisplayEntities(entities);
    return entities.filter((entity) => {
      const displayEntity = displayEntities[entity.entity_id];
      return !!displayEntity && func(displayEntity);
    });
  }

  public async getEntities(
    hass: HomeAssistant,
    entityIDs: string[],
  ): Promise<Map<string, Entity>> {
    const output: Map<string, Entity> = new Map();
    for (const entityID of entityIDs) {
      const entityData = await this.getEntity(hass, entityID);
      if (entityData) {
        output.set(entityID, entityData);
      }
    }
    return output;
  }
}
