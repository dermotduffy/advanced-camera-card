import { test } from '../fixtures';
import type { PlaybackWatch } from '../test-utils';
import { expectCameraEntityToPlay } from './test-utils';

// The player shows a new snapshot about every 2 s, because Home Assistant takes
// about 1.2 s to grab one and the player waits for it before asking for the
// next.
const SNAPSHOT_WATCH: PlaybackWatch = { watchSeconds: 6, frameTimeoutSeconds: 5 };

test('should refresh the camera snapshot', async ({ page }) => {
  await expectCameraEntityToPlay(page, 'image', 'img', SNAPSHOT_WATCH);
});
