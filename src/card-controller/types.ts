import type { CameraManager } from '../camera-manager/manager';
import type { ConditionStateManager } from '../condition-trigger/conditions/state-manager';
import type { Automation } from '../config/schema/automations';
import type { DeviceRegistryManager } from '../ha/registry/device';
import type { EntityRegistryManager } from '../ha/registry/entity/types';
import type { EffectsManagerInterface } from '../types';
import type { UnifiedQueryBuilder } from '../view/unified-query-builder';
import type { ActionsManager } from './actions/actions-manager';
import type { AutomationsManager } from './automations-manager';
import type { CallManager } from './call/manager';
import type { CameraTriggersManager } from './camera-triggers-manager';
import type { CameraURLManager } from './camera-url-manager';
import type { CardElementManager } from './card-element-manager';
import type { ConfigManager } from './config/config-manager';
import type { DefaultManager } from './default-manager';
import type { ExpandManager } from './expand-manager';
import type { FoldersManager } from './folders/manager';
import type { FullscreenManager } from './fullscreen/fullscreen-manager';
import type { HASSManager } from './hass/hass-manager';
import type { InitializationManager } from './initialization/initialization-manager';
import type { InteractionManager } from './interaction-manager';
import type { IssueManager } from './issues/issue-manager';
import type { KeyboardStateManager } from './keyboard-state-manager';
import type { LockManager } from './lock/manager';
import type { MediaLoadedInfoManager } from './media-info-manager';
import type { MediaPlayerManager } from './media-player-manager';
import type {
  MicrophoneDeviceIdentifier,
  MicrophoneManager,
} from './microphone-manager';
import type { NotificationManager } from './notification-manager';
import type { PIPManager } from './pip-manager';
import type { QueryStringManager } from './query-string-manager';
import type { StatusBarItemManager } from './status-bar-item-manager';
import type { StyleManager } from './style-manager';
import type { TemplateManager } from './templates';
import type { ViewItemManager } from './view/item-manager';
import type { ViewManager } from './view/view-manager';

// *************************************************************************
//                             Manager APIs
// This defines a series of limited APIs that various managers use to control
// the card. Explicitly specifying them helps make coupling intentional and
// reduce cyclic dependencies.
// *************************************************************************

export interface CardActionsAPI {
  getActionsManager(): ActionsManager;
  getCallManager(): CallManager;
  getCameraManager(): CameraManager;
  getCameraURLManager(): CameraURLManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getEffectsManager(): EffectsManagerInterface;
  getExpandManager(): ExpandManager;
  getFoldersManager(): FoldersManager;
  getFullscreenManager(): FullscreenManager;
  getHASSManager(): HASSManager;
  getLockManager(): LockManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getMediaPlayerManager(): MediaPlayerManager;
  getMicrophoneManager(): MicrophoneManager;
  getNotificationManager(): NotificationManager;
  getPIPManager(): PIPManager;
  getIssueManager(): IssueManager;
  getStatusBarItemManager(): StatusBarItemManager;
  getCameraTriggersManager(): CameraTriggersManager;
  getTemplateManager(): TemplateManager;
  getViewItemManager(): ViewItemManager;
  getViewManager(): ViewManager;
}
export type CardActionsManagerAPI = CardActionsAPI;

export interface CardAutomationsAPI {
  getActionsManager(): ActionsManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getHASSManager(): HASSManager;
  getInitializationManager(): InitializationManager;
  getNotificationManager(): NotificationManager;
  getIssueManager(): IssueManager;
  getTemplateManager(): TemplateManager;
}

export interface CardCallAPI {
  getCameraManager(): CameraManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getHASSManager(): HASSManager;
  getMicrophoneManager(): MicrophoneManager;
  getNotificationManager(): NotificationManager;
  getViewManager(): ViewManager;
}

export interface CardCameraAPI {
  getActionsManager(): ActionsManager;
  getConfigManager(): ConfigManager;
  getDeviceRegistryManager(): DeviceRegistryManager;
  getEntityRegistryManager(): EntityRegistryManager;
  getHASSManager(): HASSManager;
  getIssueManager(): IssueManager;
}

export interface CardCameraLoaderAPI {
  getCameraManager(): CameraManager;
  getCameraTriggersManager(): CameraTriggersManager;
  getCardElementManager(): CardElementManager;
  getConfigManager(): ConfigManager;
  getDeviceRegistryManager(): DeviceRegistryManager;
  getEntityRegistryManager(): EntityRegistryManager;
  getHASSManager(): HASSManager;
  getViewManager(): ViewManager;
}

export interface CardCameraURLAPI {
  getCameraManager(): CameraManager;
  getViewManager(): ViewManager;
}

export interface CardConditionAPI {
  getAutomationsManager(): AutomationsManager;
  getConfigManager(): ConfigManager;
}

export interface CardConfigAPI {
  getAutomationsManager(): AutomationsManager;
  getCameraManager(): CameraManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getDefaultManager(): DefaultManager;
  getFoldersManager(): FoldersManager;
  getHASSManager(): HASSManager;
  getInitializationManager(): InitializationManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getMediaPlayerManager(): MediaPlayerManager;
  getMicrophoneManager(): MicrophoneManager;
  getIssueManager(): IssueManager;
  getStatusBarItemManager(): StatusBarItemManager;
  getStyleManager(): StyleManager;
  getTemplateManager(): TemplateManager;
  getViewManager(): ViewManager;
}

export interface CardConfigLoaderAPI {
  getAutomationsManager(): AutomationsManager;
  getConfigManager(): ConfigManager;
  getFoldersManager(): FoldersManager;
  getHASSManager(): HASSManager;
  getIssueManager(): IssueManager;
}

export interface CardDefaultManagerAPI {
  getAutomationsManager(): AutomationsManager;
  getConfigManager(): ConfigManager;
  getHASSManager(): HASSManager;
  getInteractionManager(): InteractionManager;
  getCameraTriggersManager(): CameraTriggersManager;
  getViewManager(): ViewManager;
}

export interface CardDownloadAPI {
  getCameraManager(): CameraManager;
  getHASSManager(): HASSManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getNotificationManager(): NotificationManager;
  getViewManager(): ViewManager;
}

export interface CardElementAPI {
  getActionsManager(): ActionsManager;
  getAutomationsManager(): AutomationsManager;
  getCallManager(): CallManager;
  getCameraManager(): CameraManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getDefaultManager(): DefaultManager;
  getEffectsManager(): EffectsManagerInterface;
  getExpandManager(): ExpandManager;
  getFullscreenManager(): FullscreenManager;
  getInitializationManager(): InitializationManager;
  getInteractionManager(): InteractionManager;
  getHASSManager(): HASSManager;
  getKeyboardStateManager(): KeyboardStateManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getMediaPlayerManager(): MediaPlayerManager;
  getMicrophoneManager(): MicrophoneManager;
  getPIPManager(): PIPManager;
  getIssueManager(): IssueManager;
  getQueryStringManager(): QueryStringManager;
  getCameraTriggersManager(): CameraTriggersManager;
  getViewManager(): ViewManager;
}

export interface CardExpandAPI {
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getFullscreenManager(): FullscreenManager;
}

export interface CardFoldersAPI {
  getConfigManager(): ConfigManager;
  getHASSManager(): HASSManager;
  getTemplateManager(): TemplateManager;
}

export interface CardFullscreenAPI {
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getExpandManager(): ExpandManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getMediaPlayerManager(): MediaPlayerManager;
}

export interface CardPIPAPI {
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
}

export interface CardHASSAPI {
  getCameraManager(): CameraManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getDefaultManager(): DefaultManager;
  getInitializationManager(): InitializationManager;
  getInteractionManager(): InteractionManager;
  getMediaPlayerManager(): MediaPlayerManager;
  getStyleManager(): StyleManager;
  getCameraTriggersManager(): CameraTriggersManager;
  getViewManager(): ViewManager;
}

export interface CardInitializerAPI {
  createCameraManager(): void;
  getCameraManager(): CameraManager;

  createMicrophoneManager(): void;
  getMicrophoneManager(): MicrophoneManager;

  getAutomationsManager(): AutomationsManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getDefaultManager(): DefaultManager;
  getDeviceRegistryManager(): DeviceRegistryManager;
  getEntityRegistryManager(): EntityRegistryManager;
  getHASSManager(): HASSManager;
  getMediaPlayerManager(): MediaPlayerManager;
  getIssueManager(): IssueManager;
  getQueryStringManager(): QueryStringManager;
  getCameraTriggersManager(): CameraTriggersManager;
  getTemplateManager(): TemplateManager;
  getViewManager(): ViewManager;
}

export interface CardInteractionAPI {
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getStyleManager(): StyleManager;
  getCameraTriggersManager(): CameraTriggersManager;
  getViewManager(): ViewManager;
}

export interface CardKeyboardStateAPI {
  getAutomationsManager(): AutomationsManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
}

export interface CardLockAPI {
  getCallManager(): CallManager;
  getConfigManager(): ConfigManager;
  getViewManager(): ViewManager;
}

export interface CardMediaLoadedAPI {
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getFullscreenManager(): FullscreenManager;
  getStyleManager(): StyleManager;
}

export interface CardMediaPlayerAPI {
  getCameraManager(): CameraManager;
  getConfigManager(): ConfigManager;
  getHASSManager(): HASSManager;
  getQueryStringManager(): QueryStringManager;
}

export interface CardNotificationAPI {
  getCardElementManager(): CardElementManager;
}

export interface CardIssueManagerAPI {
  getCameraManager(): CameraManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getFoldersManager(): FoldersManager;
  getInitializationManager(): InitializationManager;
  getInteractionManager(): InteractionManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getNotificationManager(): NotificationManager;
  getViewManager(): ViewManager;
}

export interface CardMicrophoneAPI {
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
}

export interface CardPreservedFrameAPI {
  getCameraManager(): CameraManager;
  getCardElementManager(): CardElementManager;
  getConfigManager(): ConfigManager;
}

export interface CardQueryStringAPI {
  getActionsManager(): ActionsManager;
  getCardElementManager(): CardElementManager;
  getConfigManager(): ConfigManager;
  getViewManager(): ViewManager;
}

export interface CardSessionAPI {
  getConditionStateManager(): ConditionStateManager;
}

export interface CardStatusBarAPI {
  getCardElementManager(): CardElementManager;
}

export interface CardQueryBuilderAPI {
  getCameraManager(): CameraManager;
  getConfigManager(): ConfigManager;
  getFoldersManager(): FoldersManager;
}

export interface CardStyleAPI {
  getCardElementManager(): CardElementManager;
  getConfigManager(): ConfigManager;
  getExpandManager(): ExpandManager;
  getFullscreenManager(): FullscreenManager;
  getHASSManager(): HASSManager;
  getInteractionManager(): InteractionManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getViewManager(): ViewManager;
}

export interface CardCameraTriggersAPI {
  getCallManager(): CallManager;
  getCameraManager(): CameraManager;
  getConditionStateManager(): ConditionStateManager;
  getCardElementManager(): CardElementManager;
  getConfigManager(): ConfigManager;
  getHASSManager(): HASSManager;
  getInteractionManager(): InteractionManager;
  getViewManager(): ViewManager;
}

export interface CardViewAPI {
  getCameraManager(): CameraManager;
  getCardElementManager(): CardElementManager;
  getConditionStateManager(): ConditionStateManager;
  getConfigManager(): ConfigManager;
  getFoldersManager(): FoldersManager;
  getHASSManager(): HASSManager;
  getInitializationManager(): InitializationManager;
  getLockManager(): LockManager;
  getMediaLoadedInfoManager(): MediaLoadedInfoManager;
  getNotificationManager(): NotificationManager;
  getIssueManager(): IssueManager;
  getQueryBuilder(): UnifiedQueryBuilder;
  getQueryStringManager(): QueryStringManager;
  getStyleManager(): StyleManager;
  getCameraTriggersManager(): CameraTriggersManager;
}

// *************************************************************************
//                             Common Types
// *************************************************************************

export interface KeysState {
  [key: string]: {
    state: 'down' | 'up';
    ctrl: boolean;
    shift: boolean;
    alt: boolean;
    meta: boolean;
  };
}

export interface MicrophoneState {
  stream?: MediaStream | null;
  connected: boolean;
  muted: boolean;
  forbidden: boolean;
}

export interface MicrophoneDiagnostics {
  // What the microphone is able to do.
  capabilities?: Omit<MediaTrackCapabilities, MicrophoneDeviceIdentifier>;

  // What the browser actually applied.
  settings?: Omit<MediaTrackSettings, MicrophoneDeviceIdentifier>;
}

export interface TaggedAutomation extends Automation {
  tag?: unknown;
}
