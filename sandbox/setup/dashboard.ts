import type { RawAdvancedCameraCardConfig } from '../../src/config/types';
import {
  CAMERA_ENTITY_DOORBELL,
  CAMERA_ENTITY_PARKING_LOT,
  CAMERA_ENTITY_STAIRWELL,
  CAMERA_ENTITY_TEST_SIGNAL,
  CAMERA_ENTITY_TEST_SIGNAL_HLS,
  FOLDER_PARKING_LOT,
} from './const.ts';

// Home Assistant requires a dash in a dashboard's URL path.
export const DASHBOARD_URL_PATH = 'advanced-camera-card';

const getCard = (config: RawAdvancedCameraCardConfig): RawAdvancedCameraCardConfig => ({
  type: 'custom:advanced-camera-card',
  ...config,
});

// A new sandbox starts with a card for each of its cameras that a browser
// outside the sandbox can play: those that Home Assistant serves.
export const DASHBOARD_CONFIG = {
  views: [
    {
      path: 'cameras',
      title: 'Cameras',
      cards: [
        getCard({
          cameras: [
            {
              camera_entity: CAMERA_ENTITY_STAIRWELL,
              // The Frigate integration ignores the browser's WebRTC candidates,
              // so the default provider cannot play this camera outside the
              // sandbox.
              live_provider: 'go2rtc',
            },
          ],
        }),
        getCard({
          cameras: [
            {
              camera_entity: CAMERA_ENTITY_PARKING_LOT,
              media: { type: 'folder', folders: [FOLDER_PARKING_LOT.id] },
            },
          ],
          folders: [FOLDER_PARKING_LOT],
        }),
        getCard({
          cameras: [
            {
              camera_entity: CAMERA_ENTITY_DOORBELL,
              // See note for the stairwell camera above.
              live_provider: 'go2rtc',
            },
          ],
        }),
        getCard({ cameras: [{ camera_entity: CAMERA_ENTITY_TEST_SIGNAL }] }),
        getCard({ cameras: [{ camera_entity: CAMERA_ENTITY_TEST_SIGNAL_HLS }] }),
      ],
    },
  ],
};
