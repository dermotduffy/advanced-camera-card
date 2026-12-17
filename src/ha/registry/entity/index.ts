import { errorToConsole, isTruthy } from '../../../utils/basic.js';
import { ERR_NOT_FOUND } from '../../const.js';
import type { EntityRegistryDisplayEntry, HomeAssistant } from '../../types.js';
import { HomeAssistantRequestError, homeAssistantWSRequest } from '../../ws-request.js';
import {
  entityEntriesSchema,
  entitySchema,
  type Entity,
  type EntityCache,
  type EntityRegistryManager,
} from './types.js';

// Resolves once the fetched entries are in the cache, or the fetch has failed.
type EntityRegistryFetch = Promise<void>;

// This class manages interactions with entities, fetching only the registry
// entries asked for and caching them forever.

export class EntityRegistryManagerLive implements EntityRegistryManager {
  private _cache: EntityCache;

  // Cameras initialize concurrently and often look up the same entries, so a
  // fetch in flight is shared rather than repeated.
  private _fetches = new Map<string, EntityRegistryFetch>();

  constructor(cache: EntityCache) {
    this._cache = cache;
  }

  public async getEntity(hass: HomeAssistant, entityID: string): Promise<Entity | null> {
    const cachedEntity = this._cache.get(entityID);
    if (cachedEntity) {
      return cachedEntity;
    }

    let entity: Entity | null = null;
    try {
      entity = await homeAssistantWSRequest<Entity>(hass, entitySchema, {
        type: 'config/entity_registry/get',
        entity_id: entityID,
      });
    } catch (e) {
      // Don't log to the console for missing registry entities.
      if (!(e instanceof HomeAssistantRequestError && e.code === ERR_NOT_FOUND)) {
        errorToConsole(e);
      }
      return null;
    }
    this._cache.set(entity.entity_id, entity);
    return entity;
  }

  public async getMatchingEntities(
    hass: HomeAssistant,
    shouldLookUp: (entity: EntityRegistryDisplayEntry) => boolean,
  ): Promise<Entity[]> {
    // `hass.entities` holds only some fields of each entry, so it narrows the
    // search before the full entries of the matches are fetched.
    const entityIDs = Object.values(hass.entities)
      .filter(shouldLookUp)
      .map((entity) => entity.entity_id);

    const toFetch = entityIDs.filter(
      (entityID) => !this._cache.has(entityID) && !this._fetches.has(entityID),
    );
    if (toFetch.length) {
      const request = this._fetchEntries(hass, toFetch).finally(() =>
        toFetch.forEach((entityID) => this._fetches.delete(entityID)),
      );
      toFetch.forEach((entityID) => this._fetches.set(entityID, request));
    }
    await Promise.all(entityIDs.map((entityID) => this._fetches.get(entityID)));

    // Entities missing from the registry are left out of the output.
    return entityIDs.map((entityID) => this._cache.get(entityID)).filter(isTruthy);
  }

  private async _fetchEntries(hass: HomeAssistant, entityIDs: string[]): Promise<void> {
    try {
      const entries = await homeAssistantWSRequest(hass, entityEntriesSchema, {
        type: 'config/entity_registry/get_entries',
        entity_ids: entityIDs,
      });
      for (const entity of Object.values(entries)) {
        if (entity) {
          this._cache.set(entity.entity_id, entity);
        }
      }
    } catch (e) {
      errorToConsole(e);
    }
  }
}
