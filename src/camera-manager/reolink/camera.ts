import type { ActionsExecutor } from '../../card-controller/actions/types';
import type {
  PTZAction,
  PTZActionPhase,
  PTZBaseAction,
} from '../../config/schema/actions/custom/ptz';
import type { CameraConfig } from '../../config/schema/cameras';
import { computeDomain } from '../../ha/compute-domain';
import type { DeviceRegistryManager } from '../../ha/registry/device/index';
import type { Entity, EntityRegistryManager } from '../../ha/registry/entity/types';
import type { HomeAssistant } from '../../ha/types';
import {
  PTZMovementType,
  type CapabilitiesRaw,
  type Endpoint,
  type PTZCapabilities,
} from '../../types';
import { createSelectOptionAction } from '../../utils/action.js';
import type { Camera, CameraDependencies, CameraOptions } from '../camera';
import type { CameraManagerEngine } from '../engine';
import { EntityCamera } from '../entity-camera';
import { ReolinkInitializationError } from '../error';
import type { CameraEndpointsContext, CameraProxyConfig } from '../types';
import { getPTZCapabilitiesFromCameraConfig, mergePTZCapabilities } from '../utils/ptz';
import type { ReolinkIdentity } from './types';

// Reolink channels are zero indexed.
const REOLINK_DEFAULT_CHANNEL = 0;

// Reolink cameras expose zoom via two independent entity types:
//  - Button entities (ptz_zoom_in / ptz_zoom_out): continuous start/stop
//    movement, disabled by default in the Reolink integration.
//  - Number entity (zoom): absolute position, always enabled. Present on
//    digital-zoom-only models that lack button entities entirely.
//
// When only the number entity is available we call `number.set_value` with a
// target computed as a fraction of the entity's range per tap (so ~10 taps
// covers it). Rapid taps may collapse into a single step since HA state lags
// (e.g. 3 rapid taps may only result in a single apparent zoom -- local state
// may need to be introduced if this presents an unacceptable UX).

// Fraction of the zoom range to step per zoom action when using number entity.
const ZOOM_POSITION_STEP_FRACTION = 0.1;

export interface ReolinkCameraDependencies extends CameraDependencies {
  entityRegistryManager: EntityRegistryManager;
  deviceRegistryManager: DeviceRegistryManager;
}

// Button entities for continuous PTZ movement (press to start, press stop to
// end). Discovered from button.{name}_ptz_{action} entities. Zoom button
// entities are disabled by default in the Reolink integration.
interface PTZButtonEntities {
  stop?: string;
  left?: string;
  right?: string;
  up?: string;
  down?: string;
  zoom_in?: string;
  zoom_out?: string;
}

interface PTZEntities extends PTZButtonEntities {
  // Number entity for absolute zoom positioning (number.{name}_zoom).
  // Used as a fallback when zoom_in/zoom_out button entities are absent.
  // Some Reolink cameras (e.g. digital-zoom-only models) expose zoom only
  // through this entity.
  zoom?: string;

  // Select entity for PTZ presets (select.{name}_ptz_preset).
  presets?: string;
}

const PTZ_BUTTON_ENTITY_KEYS: readonly (keyof PTZButtonEntities)[] = [
  'stop',
  'left',
  'right',
  'up',
  'down',
  'zoom_in',
  'zoom_out',
];

export const isReolinkCamera = (camera: Camera | null): camera is ReolinkCamera =>
  camera instanceof ReolinkCamera;

export class ReolinkCamera extends EntityCamera {
  // Reolink cameras require a registry manager to resolve their PTZ entities,
  // which the constructor below guarantees; the base camera only optionally
  // has one.
  protected declare _entityRegistryManager: EntityRegistryManager;

  private _deviceRegistryManager: DeviceRegistryManager;

  private _identity: ReolinkIdentity | null = null;

  // Entities used for PTZ control.
  private _ptzEntities: PTZEntities | null = null;

  constructor(
    config: CameraConfig,
    engine: CameraManagerEngine,
    dependencies: ReolinkCameraDependencies,
    options?: CameraOptions,
  ) {
    super(config, engine, dependencies, options);
    this._deviceRegistryManager = dependencies.deviceRegistryManager;
  }

  private async _getChannelFromConfigurationURL(
    hass: HomeAssistant,
  ): Promise<number | null> {
    const deviceID = this._entity?.device_id;
    if (!deviceID) {
      return null;
    }
    const device = await this._deviceRegistryManager.getDevice(hass, deviceID);
    if (!device?.configuration_url) {
      return null;
    }
    try {
      const url = new URL(device.configuration_url);
      const channel = Number(url.searchParams.get('ch'));
      return isNaN(channel) ? null : channel;
    } catch {
      // Ignore invalid URLs.
      return null;
    }
  }

  private async _initializeChannel(hass: HomeAssistant): Promise<void> {
    const uniqueID = this._entity?.unique_id;

    // Reolink camera unique IDs are dual-mode, they may be in either of these
    // forms:
    //  - Directly connected cameras: [HostID]_[Channel #]_[...]
    //    (e.g. `95270002FS8D4RUP_0_sub`)
    //  - NVR/Hub connected cameras: [HostID]_[Camera UID]_[...]
    //    (e.g. `9527000HXU4V1VHZ_9527000I7E5F1GYU_sub`)
    //
    // The channel number is always numeric and assumed to be <1000, see similar
    // comparisons in the integration itself:
    // https://github.com/home-assistant/core/blob/dev/homeassistant/components/reolink/media_source.py#L174
    //
    // In the latter form, the channel number cannot be inferred from the entity
    // and must only be taken from the user config instead.

    const match = uniqueID
      ? String(uniqueID).match(/^(?<hostid>[^_]+)_(?<channel_or_uid>[^_]+)_/)
      : null;

    const hostid = match?.groups?.hostid ?? null;
    const channelOrUID = match?.groups?.channel_or_uid ?? null;

    if (hostid === null || channelOrUID === null) {
      throw new ReolinkInitializationError(this.getConfig());
    }

    const channelCandidate = Number(channelOrUID);
    const isValidChannel = !isNaN(channelCandidate) && channelCandidate <= 999;
    const channel =
      // Channel from the unique ID itself (for directly connected cameras).
      (isValidChannel ? channelCandidate : null) ??
      // Channel from the configuration URL (for NVRs where the entity unique
      // id is based on the UID).
      (await this._getChannelFromConfigurationURL(hass)) ??
      // Fallback.
      REOLINK_DEFAULT_CHANNEL;

    const reolinkCameraUID = !isValidChannel ? channelOrUID : null;

    this._identity = {
      hostID: hostid,
      channel,
      ...(reolinkCameraUID && { cameraUID: reolinkCameraUID }),
    };
  }

  protected async _initializeBeforeCapabilities(hass: HomeAssistant): Promise<void> {
    await super._initializeBeforeCapabilities(hass);
    await this._initializeChannel(hass);
    this._ptzEntities = await this._getPTZEntities(hass);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected override _getUIEndpoint(_context?: CameraEndpointsContext): Endpoint | null {
    return this._config.reolink?.url ? { endpoint: this._config.reolink.url } : null;
  }

  protected override _deriveConfiguredCapabilities(): CapabilitiesRaw {
    return {
      ...super._deriveConfiguredCapabilities(),
      clips: true,
    };
  }

  protected override async _deriveResolvedCapabilities(
    hass: HomeAssistant,
  ): Promise<CapabilitiesRaw> {
    const configPTZ = getPTZCapabilitiesFromCameraConfig(this.getConfig());
    const reolinkPTZ = this._ptzEntities
      ? this._entitiesToCapabilities(hass, this._ptzEntities)
      : null;

    const combinedPTZ = mergePTZCapabilities(reolinkPTZ, configPTZ);

    return {
      ...(combinedPTZ && { ptz: combinedPTZ }),
    };
  }

  private _entitiesToCapabilities(
    hass: HomeAssistant,
    ptzEntities: PTZEntities,
  ): PTZCapabilities | null {
    const reolinkPTZCapabilities: PTZCapabilities = {};
    for (const key of Object.keys(ptzEntities)) {
      switch (key) {
        case 'left':
        case 'right':
        case 'up':
        case 'down':
          reolinkPTZCapabilities[key] = [PTZMovementType.Continuous];
          break;
        case 'zoom_in':
          reolinkPTZCapabilities.zoomIn = [PTZMovementType.Continuous];
          break;
        case 'zoom_out':
          reolinkPTZCapabilities.zoomOut = [PTZMovementType.Continuous];
          break;
      }
    }

    if (!reolinkPTZCapabilities.zoomIn && ptzEntities.zoom) {
      reolinkPTZCapabilities.zoomIn = [PTZMovementType.Relative];
    }
    if (!reolinkPTZCapabilities.zoomOut && ptzEntities.zoom) {
      reolinkPTZCapabilities.zoomOut = [PTZMovementType.Relative];
    }

    const ptzPresetsEntityState = ptzEntities?.presets
      ? hass.states[ptzEntities.presets]
      : null;
    if (Array.isArray(ptzPresetsEntityState?.attributes.options)) {
      reolinkPTZCapabilities.presets = ptzPresetsEntityState.attributes.options;
    }

    /* v8 ignore next: this path cannot be reached as ptzEntities will
    always have contents when this function is called  -- @preserve */
    return Object.keys(reolinkPTZCapabilities).length ? reolinkPTZCapabilities : null;
  }

  private async _getPTZEntities(hass: HomeAssistant): Promise<PTZEntities | null> {
    /* v8 ignore next: this path cannot be reached as an exception is
       thrown in initialize() if this value is not found -- @preserve */
    if (!this._identity) {
      return null;
    }

    const uniqueIDPrefix = this._getPTZEntityUniqueIDPrefix(this._identity);
    const candidates = await this._entityRegistryManager.getMatchingEntities(
      hass,
      (ent) =>
        ent.platform === 'reolink' &&
        ['button', 'number', 'select'].includes(computeDomain(ent.entity_id)),
    );

    // getMatchingEntities uses `hass.entities`, which has no `unique_id` or
    // `config_entry_id`, so those are checked once the full entries have been
    // fetched above.
    const allRelevantEntities = candidates.filter(
      (ent: Entity) =>
        ent.config_entry_id === this._entity?.config_entry_id &&
        !!ent.unique_id &&
        String(ent.unique_id).startsWith(uniqueIDPrefix),
    );
    const buttonEntities = allRelevantEntities.filter((ent: Entity) =>
      ent.entity_id.startsWith('button.'),
    );
    const ptzPresetEntities = allRelevantEntities.filter(
      (ent: Entity) =>
        ent.unique_id === `${uniqueIDPrefix}ptz_preset` &&
        ent.entity_id.startsWith('select.'),
    );

    const ptzEntities: PTZEntities = {};
    for (const buttonEntity of buttonEntities) {
      for (const uniqueIDSuffix of PTZ_BUTTON_ENTITY_KEYS) {
        if (
          buttonEntity.unique_id &&
          String(buttonEntity.unique_id).endsWith(uniqueIDSuffix)
        ) {
          ptzEntities[uniqueIDSuffix] = buttonEntity.entity_id;
        }
      }
    }

    if (ptzPresetEntities.length === 1) {
      ptzEntities.presets = ptzPresetEntities[0].entity_id;
    }

    const zoomNumberEntities = allRelevantEntities.filter(
      (ent: Entity) =>
        ent.unique_id === `${uniqueIDPrefix}zoom` && ent.entity_id.startsWith('number.'),
    );
    if (zoomNumberEntities.length === 1) {
      ptzEntities.zoom = zoomNumberEntities[0].entity_id;
    }

    return Object.keys(ptzEntities).length ? ptzEntities : null;
  }

  // How the Reolink integration refers to this camera. Null until the camera has
  // been initialized, since none of it can be configured.
  public getIdentity(): ReolinkIdentity | null {
    return this._identity;
  }

  private _getPTZEntityUniqueIDPrefix(identity: ReolinkIdentity): string {
    return `${identity.hostID}_${identity.cameraUID ?? identity.channel}_`;
  }

  public getProxyConfig(): CameraProxyConfig {
    return {
      ...super.getProxyConfig(),

      // For reolink, media is always proxied unless explicitly turned off.
      media: this._config.proxy.media === 'auto' ? true : this._config.proxy.media,

      // Reolink does not verify SSL certificates since they may be self-signed.
      ssl_verification:
        this._config.proxy.ssl_verification === 'auto'
          ? false
          : this._config.proxy.ssl_verification,

      // Through experimentation 'intermediate' is the "highest
      // lowest-common-denominator" Reolink devices appear to support.
      ssl_ciphers:
        this._config.proxy.ssl_ciphers === 'auto'
          ? 'intermediate'
          : this._config.proxy.ssl_ciphers,
    };
  }

  public async executePTZAction(
    executor: ActionsExecutor,
    action: PTZAction,
    options?: {
      hass?: HomeAssistant;
      phase?: PTZActionPhase;
      preset?: string;
    },
  ): Promise<boolean> {
    if (await super.executePTZAction(executor, action, options)) {
      return true;
    }

    if (!this._ptzEntities) {
      return false;
    }

    if (action === 'preset') {
      const entityID = this._ptzEntities.presets;
      const preset = options?.preset;
      if (!preset || !entityID) {
        return false;
      }

      await executor.executeActions({
        actions: [createSelectOptionAction('select', entityID, preset)],
      });
      return true;
    }

    if (action === 'zoom_in' || action === 'zoom_out') {
      return (
        // Try a continuous action first, if not available fall back to an
        // absolute step.
        (await this._executeContinuousPTZAction(executor, action, options)) ||
        (await this._executeAbsoluteZoomAction(executor, action, options))
      );
    }

    return this._executeContinuousPTZAction(executor, action, options);
  }

  // Handles PTZ via button entities (button.press) for continuous start/stop
  // movement.
  private async _executeContinuousPTZAction(
    executor: ActionsExecutor,
    action: PTZBaseAction,
    options?: {
      phase?: PTZActionPhase;
    },
  ): Promise<boolean> {
    const entityID =
      options?.phase === 'start'
        ? this._ptzEntities?.[action]
        : options?.phase === 'stop'
          ? this._ptzEntities?.stop
          : null;
    if (!entityID) {
      return false;
    }

    await executor.executeActions({
      actions: [
        {
          action: 'perform-action',
          perform_action: 'button.press',
          target: { entity_id: entityID },
        },
      ],
    });
    return true;
  }

  // Handles zoom via the number entity (number.set_value) when zoom button
  // entities are absent.
  private async _executeAbsoluteZoomAction(
    executor: ActionsExecutor,
    action: 'zoom_in' | 'zoom_out',
    options?: {
      hass?: HomeAssistant;
    },
  ): Promise<boolean> {
    if (!this._ptzEntities?.zoom) {
      return false;
    }

    const state = options?.hass?.states[this._ptzEntities.zoom];
    const min = Number(state?.attributes?.min);
    const max = Number(state?.attributes?.max);
    const current = Number(state?.state);
    if (isNaN(min) || isNaN(max) || isNaN(current)) {
      return false;
    }

    const step = Math.max(1, Math.round((max - min) * ZOOM_POSITION_STEP_FRACTION));
    const target =
      action === 'zoom_in'
        ? Math.min(current + step, max)
        : Math.max(current - step, min);

    await executor.executeActions({
      actions: [
        {
          action: 'perform-action',
          perform_action: 'number.set_value',
          data: { value: target },
          target: { entity_id: this._ptzEntities.zoom },
        },
      ],
    });
    return true;
  }
}
