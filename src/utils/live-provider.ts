import type { ReadonlyDeep } from 'type-fest';

import type { CameraConfig } from '../config/schema/cameras';
import type { LiveProvider, ResolvedLiveProvider } from '../config/schema/cameras.js';
import type { EnabledProxyConfig } from '../config/schema/common/proxy';
import { supports2WayAudio as gortcSupports2WayAudio } from '../go2rtc/audio';
import { supportsHA2WayAudio } from '../ha/camera-webrtc';
import type { HomeAssistant } from '../ha/types';
import type { Endpoint } from '../types';

export const getResolvedLiveProvider = (
  config: ReadonlyDeep<CameraConfig> | undefined,
): ResolvedLiveProvider => {
  if (config?.live_provider === 'auto') {
    if (config.webrtc_card?.entity || config.webrtc_card?.url) {
      return 'webrtc-card';
    } else if (config.camera_entity) {
      return 'ha';
    } else if (config.frigate?.camera_name) {
      return 'jsmpeg';
    }
    // Default for auto is 'image'
    return 'image';
  }
  return config?.live_provider ?? 'image';
};

// Live providers that stream from a go2rtc server and share the `go2rtc`
// config block and endpoints.
const GO2RTC_LIVE_PROVIDERS: readonly LiveProvider[] = ['go2rtc', 'go2rtc-experimental'];

export const isGo2RTCLiveProvider = (provider: LiveProvider): boolean =>
  GO2RTC_LIVE_PROVIDERS.includes(provider);

export const liveProviderSupports2WayAudio = async (
  hass: HomeAssistant,
  config: ReadonlyDeep<CameraConfig>,
  metadataFetchTimeoutSeconds: number,
  go2rtcMetadataEndpoint?: Endpoint | null,
  proxyConfig?: EnabledProxyConfig,
): Promise<boolean | null> => {
  const provider = getResolvedLiveProvider(config);
  if (provider === 'ha') {
    return config.camera_entity
      ? await supportsHA2WayAudio(hass, config.camera_entity)
      : false;
  }
  if (!isGo2RTCLiveProvider(provider)) {
    return false;
  }

  return gortcSupports2WayAudio(
    hass,
    metadataFetchTimeoutSeconds,
    go2rtcMetadataEndpoint,
    proxyConfig,
  );
};
