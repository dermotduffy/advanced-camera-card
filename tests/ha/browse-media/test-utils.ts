import { vi } from 'vitest';

import type { BrowseMedia } from '../../../src/ha/browse-media/types';
import { homeAssistantWSRequest } from '../../../src/ha/ws-request';
import { flushPromises } from '../../test-utils';

// Serves browse media responses from `tree`, keyed by media content ID. Records
// each requested ID, and the max requests open at once. The calling test file
// must mock `src/ha/ws-request`.
export const mockBrowseMediaTree = (
  tree: Record<string, BrowseMedia>,
): { requested: string[]; maxInFlight: () => number } => {
  const requested: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  vi.mocked(homeAssistantWSRequest).mockImplementation(
    async (_hass, _schema, request) => {
      const id = request.media_content_id;
      requested.push(id);

      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);

      // Keeps this request open while its siblings start, so `maxInFlight` counts them.
      await flushPromises();

      inFlight--;

      if (!(id in tree)) {
        throw new Error(`Unexpected media_content_id in mock: ${id}`);
      }
      return tree[id];
    },
  );

  return { requested, maxInFlight: () => maxInFlight };
};
