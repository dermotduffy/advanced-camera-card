import type { RawAdvancedCameraCardConfig } from '../../src/config/types';
import type { Size } from '../../src/utils/basic';

// The Frigate integration's entity for the sandbox's Frigate doorbell camera
// (see `../frigate/config.yml`).
export const CAMERA_ENTITY_DOORBELL = 'camera.doorbell';

// Home Assistant's `ffmpeg` camera, which reads go2rtc's `parking_lot` stream
// (see `../home-assistant/configuration.yaml`).
export const CAMERA_ENTITY_PARKING_LOT = 'camera.parking_lot';

// The Frigate integration's entity for the sandbox's Frigate camera (see
// `../frigate/config.yml`).
export const CAMERA_ENTITY_STAIRWELL = 'camera.stairwell';

// Home Assistant's `ffmpeg` camera, which reads go2rtc's `test_signal` stream
// (see `../home-assistant/configuration.yaml`).
export const CAMERA_ENTITY_TEST_SIGNAL = 'camera.test_signal';

// Home Assistant's `ffmpeg` camera that offers only HLS (see
// `../home-assistant/configuration.yaml`).
export const CAMERA_ENTITY_TEST_SIGNAL_HLS = 'camera.test_signal_hls';

// The doorbell's event, which fires on each press of its button (see
// `../home-assistant/configuration.yaml`).
export const EVENT_ENTITY_DOORBELL = 'event.doorbell';

// Only a browser inside the sandbox can reach go2rtc at this address.
export const GO2RTC_URL = 'http://go2rtc:1984';

// Stands in for the doorbell's button (see
// `../home-assistant/configuration.yaml`).
export const INPUT_BUTTON_ENTITY_DOORBELL = 'input_button.doorbell';

// Template lights (see `../home-assistant/configuration.yaml`).
export const LIGHT_ENTITY_PARKING_LOT_LIGHTS = 'light.parking_lot_lights';
export const LIGHT_ENTITY_STAIRWELL_LAMP = 'light.stairwell_lamp';
export const LIGHT_ENTITY_STAIRWELL_LIGHTS = 'light.stairwell_lights';

// `setup.ts` copies the parking lot camera's clips into this directory of Home
// Assistant's local media.
export const MEDIA_DIRECTORY_PARKING_LOT = 'parking-lot';

// The card's folder of the parking lot camera's clips, which `setup.ts` puts in a
// folder for each day, e.g. `2026-12-08/`, and names after their start time on
// that day, e.g. `09:00:00-car.mp4`, with each clip's thumbnail beside it, e.g.
// `09:00:00-car.jpg`.
export const FOLDER_PARKING_LOT: RawAdvancedCameraCardConfig = {
  id: 'parking_lot',
  type: 'ha',
  ha: {
    path: [
      { id: `media-source://media_source/local/${MEDIA_DIRECTORY_PARKING_LOT}` },
      { parsers: [{ type: 'startdate' }] },
      { parsers: [{ type: 'startdate' }, { type: 'thumbnail' }] },
    ],
  },
};

// The sandbox's parking lot camera, played straight from go2rtc, with its clips
// as its media.
export const CAMERA_PARKING_LOT: RawAdvancedCameraCardConfig = {
  id: 'parking_lot',
  title: 'Parking Lot',
  live_provider: 'go2rtc',
  go2rtc: { url: GO2RTC_URL, stream: 'parking_lot', modes: ['webrtc'] },
  media: { type: 'folder', folders: [FOLDER_PARKING_LOT.id] },
};

// The sandbox's stairwell camera, played straight from go2rtc.
export const CAMERA_STAIRWELL: RawAdvancedCameraCardConfig = {
  id: 'stairwell',
  title: 'Stairwell',
  live_provider: 'go2rtc',
  go2rtc: { url: GO2RTC_URL, stream: 'stairwell', modes: ['webrtc'] },
};

// go2rtc and Frigate show the sandbox's doorbell video at the video's own size
// (see `../assets/README.md`).
export const VIDEO_SIZE_DOORBELL: Size = { width: 720, height: 1280 };

// go2rtc and Home Assistant's media show the sandbox's parking lot video at the
// video's own size (see `../assets/README.md`).
export const VIDEO_SIZE_PARKING_LOT: Size = { width: 1280, height: 720 };

// go2rtc and Frigate show the sandbox's stairwell video at the video's own size
// (see `../assets/README.md`).
export const VIDEO_SIZE_STAIRWELL: Size = { width: 1280, height: 720 };

// go2rtc generates its test signal streams at this size (see
// `../go2rtc/go2rtc.yaml`).
export const VIDEO_SIZE_TEST_SIGNAL: Size = { width: 640, height: 360 };
