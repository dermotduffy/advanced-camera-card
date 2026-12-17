import { z } from 'zod';

import { Cache } from '../../../cache/cache';
import type { EntityRegistryDisplayEntry, HomeAssistant } from '../../types';

export const entitySchema = z.object({
  config_entry_id: z.string().nullable(),
  device_id: z.string().nullable(),
  disabled_by: z.string().nullable(),
  entity_id: z.string(),
  hidden_by: z.string().nullable(),
  platform: z.string(),
  translation_key: z.string().nullable(),
  // Technically the unique_id should be a string, but we want to tolerate
  // numeric unique_ids also in case they are used. See:
  // https://github.com/dermotduffy/advanced-camera-card/issues/1016
  unique_id: z.string().or(z.number()).optional(),
});
export type Entity = z.infer<typeof entitySchema>;

// `config/entity_registry/get_entries` answers `null` for an unknown entity.
export const entityEntriesSchema = z.record(z.string(), entitySchema.nullable());

export interface EntityRegistryManager {
  getEntity(hass: HomeAssistant, entityID: string): Promise<Entity | null>;

  // `shouldLookUp` is given the `hass.entities` entry. It should return `true`
  // for entities that are to be fetched.
  getMatchingEntities(
    hass: HomeAssistant,
    shouldLookUp: (entity: EntityRegistryDisplayEntry) => boolean,
  ): Promise<Entity[]>;
}

export class EntityCache extends Cache<string, Entity> {}
