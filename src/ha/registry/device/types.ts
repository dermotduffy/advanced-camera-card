import { z } from 'zod';

import { Cache } from '../../../cache/cache';

// Only `id` is certain to be present: the list also holds child devices, which
// Home Assistant serializes without most of the fields below. See:
// https://contributors.home-assistant.io/blog/2026/08/19/device-registry-websocket-api-changes
const deviceSchema = z.object({
  id: z.string(),
  model: z.string().nullable().optional(),
  config_entry_id: z.string().optional(),
  manufacturer: z.string().nullable().optional(),
  configuration_url: z.string().nullable().optional(),

  // Legacy: Home Assistant 2026.8 replaced this with `config_entry_id`, so it
  // can be removed once the card requires 2026.8 or later.
  config_entries: z.string().array().optional(),
});
export type Device = z.infer<typeof deviceSchema>;

export const deviceListSchema = deviceSchema.array();
export type DeviceList = z.infer<typeof deviceListSchema>;

export class DeviceCache extends Cache<string, Device> {}
