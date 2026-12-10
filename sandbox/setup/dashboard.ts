import type { RawAdvancedCameraCardConfig } from '../../src/config/types';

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
              camera_entity: 'camera.stairwell',
              // The Frigate integration ignores the browser's WebRTC candidates,
              // so the default provider cannot play this camera outside the
              // sandbox.
              live_provider: 'go2rtc',
            },
          ],
        }),
        getCard({ cameras: [{ camera_entity: 'camera.test_signal' }] }),
        getCard({ cameras: [{ camera_entity: 'camera.test_signal_hls' }] }),
      ],
    },
  ],
};
