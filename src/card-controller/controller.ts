import type { ReactiveController } from 'lit';

import { CameraManager } from '../camera-manager/manager';
import { ConditionStateManager } from '../condition-trigger/conditions/state-manager';
import { DeviceRegistryManager } from '../ha/registry/device';
import { DeviceCache } from '../ha/registry/device/types';
import { EntityRegistryManagerLive } from '../ha/registry/entity';
import { EntityCache, type EntityRegistryManager } from '../ha/registry/entity/types';
import type { LovelaceCardEditor } from '../ha/types';
import { getDiagnostics, type Diagnostics } from '../utils/diagnostics';
import { UnifiedQueryBuilder } from '../view/unified-query-builder';
import { ActionsManager } from './actions/actions-manager';
import { AutomationsManager } from './automations-manager';
import { CallManager } from './call/manager';
import { CameraTriggersManager } from './camera-triggers-manager';
import { CameraURLManager } from './camera-url-manager';
import {
  CardElementManager,
  type CardHTMLElement,
  type MenuToggleCallback,
  type ScrollCallback,
} from './card-element-manager';
import { ConfigManager } from './config/config-manager';
import { DefaultManager } from './default-manager';
import { EffectsManager } from './effects/effects-manager';
import { ExpandManager } from './expand-manager';
import { FoldersManager } from './folders/manager';
import { FullscreenManager } from './fullscreen/fullscreen-manager';
import { HASSManager } from './hass/hass-manager';
import { InitializationManager } from './initialization/initialization-manager';
import { InteractionManager } from './interaction-manager';
import { createIssueManager } from './issues/factory';
import type { IssueManager } from './issues/issue-manager';
import { KeyboardStateManager } from './keyboard-state-manager';
import { LockManager } from './lock/manager';
import { MediaLoadedInfoManager } from './media-info-manager';
import { MediaPlayerManager } from './media-player-manager';
import { MicrophoneManager } from './microphone-manager';
import { NotificationManager } from './notification-manager';
import { PIPManager } from './pip-manager';
import { PreservedFrameManager } from './preserved-frame-manager';
import { QueryStringManager } from './query-string-manager';
import { StatusBarItemManager } from './status-bar-item-manager';
import { StyleManager } from './style-manager';
import { TemplateManager } from './templates';
import type {
  CardActionsManagerAPI,
  CardAutomationsAPI,
  CardCameraAPI,
  CardCameraTriggersAPI,
  CardCameraURLAPI,
  CardConditionAPI,
  CardConfigAPI,
  CardDefaultManagerAPI,
  CardDownloadAPI,
  CardElementAPI,
  CardExpandAPI,
  CardFullscreenAPI,
  CardHASSAPI,
  CardInitializerAPI,
  CardInteractionAPI,
  CardIssueManagerAPI,
  CardKeyboardStateAPI,
  CardLockAPI,
  CardMediaLoadedAPI,
  CardMediaPlayerAPI,
  CardMicrophoneAPI,
  CardNotificationAPI,
  CardPIPAPI,
  CardPreservedFrameAPI,
  CardQueryBuilderAPI,
  CardQueryStringAPI,
  CardStyleAPI,
  CardViewAPI,
} from './types';
import { ViewItemManager } from './view/item-manager';
import { ViewManager } from './view/view-manager';

export class CardController
  implements
    CardActionsManagerAPI,
    CardAutomationsAPI,
    CardCameraAPI,
    CardCameraURLAPI,
    CardConditionAPI,
    CardConfigAPI,
    CardDefaultManagerAPI,
    CardDownloadAPI,
    CardElementAPI,
    CardExpandAPI,
    CardFullscreenAPI,
    CardHASSAPI,
    CardPIPAPI,
    CardIssueManagerAPI,
    CardInitializerAPI,
    CardInteractionAPI,
    CardKeyboardStateAPI,
    CardLockAPI,
    CardMediaLoadedAPI,
    CardMediaPlayerAPI,
    CardMicrophoneAPI,
    CardNotificationAPI,
    CardPreservedFrameAPI,
    CardQueryBuilderAPI,
    CardQueryStringAPI,
    CardStyleAPI,
    CardCameraTriggersAPI,
    CardViewAPI,
    ReactiveController
{
  private _conditionStateManager = new ConditionStateManager();
  private _effectsManager = new EffectsManager();

  // These properties may be used in the construction of 'managers' (and should
  // be created first).
  private _deviceRegistryManager = new DeviceRegistryManager(new DeviceCache());
  private _entityRegistryManager = new EntityRegistryManagerLive(new EntityCache());
  private _templateManager = new TemplateManager();

  private _actionsManager = new ActionsManager(this);
  private _automationsManager = new AutomationsManager(this);
  private _callManager = new CallManager(this);
  private _cameraManager = new CameraManager(this);
  private _cameraURLManager = new CameraURLManager(this);
  private _cardElementManager: CardElementManager;
  private _configManager = new ConfigManager(this);
  private _defaultManager = new DefaultManager(this);
  private _expandManager = new ExpandManager(this);
  private _foldersManager = new FoldersManager(this);
  private _fullscreenManager = new FullscreenManager(this);
  private _hassManager: HASSManager;
  private _initializationManager = new InitializationManager(this);
  private _interactionManager = new InteractionManager(this);
  private _keyboardStateManager = new KeyboardStateManager(this);
  private _lockManager = new LockManager(this);
  private _mediaLoadedInfoManager = new MediaLoadedInfoManager(this);

  private _mediaPlayerManager = new MediaPlayerManager(this);
  private _microphoneManager = new MicrophoneManager(this);
  private _notificationManager = new NotificationManager(this);
  private _pipManager = new PIPManager(this);
  private _preservedFrameManager = new PreservedFrameManager(this);
  private _issueManager: IssueManager;
  private _queryBuilder = new UnifiedQueryBuilder(this);
  private _queryStringManager = new QueryStringManager(this);
  private _statusBarItemManager = new StatusBarItemManager(this);
  private _styleManager = new StyleManager(this);
  private _cameraTriggersManager = new CameraTriggersManager(this);
  private _viewManager = new ViewManager(this);
  private _viewItemManager = new ViewItemManager(this);

  constructor(
    host: CardHTMLElement,
    scrollCallback: ScrollCallback,
    menuToggleCallback: MenuToggleCallback,
    hassManager?: HASSManager,
  ) {
    this._hassManager = hassManager ?? new HASSManager(this);
    this._issueManager = createIssueManager(
      this,
      this._hassManager.getEventWatcher().getHealth(),
    );

    this._cardElementManager = new CardElementManager(
      this,
      host,
      scrollCallback,
      menuToggleCallback,
    );

    // ConditionStateManager MUST be wired first so its `hass` is current before
    // any later listener fires. Otherwise StateWatcher could fire a
    // camera-trigger handler that writes back to ConditionStateManager, fanning
    // out to automations that still read a stale `hass`.
    this._hassManager.addListener((hass) =>
      this._conditionStateManager.setState({
        hass,
        hassReadiness: this._hassManager.getReadiness(),
      }),
    );

    host.addController(this);
  }

  // *************************************************************************
  //                           Accessors
  // *************************************************************************

  public getActionsManager(): ActionsManager {
    return this._actionsManager;
  }

  public getAutomationsManager(): AutomationsManager {
    return this._automationsManager;
  }

  public getCallManager(): CallManager {
    return this._callManager;
  }

  public getCameraManager(): CameraManager {
    return this._cameraManager;
  }
  public createCameraManager(): void {
    this._cameraManager = new CameraManager(this);
  }

  public getCameraURLManager(): CameraURLManager {
    return this._cameraURLManager;
  }

  public getCardElementManager(): CardElementManager {
    return this._cardElementManager;
  }

  public getConditionStateManager(): ConditionStateManager {
    return this._conditionStateManager;
  }

  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    await import('../editor.js');
    return document.createElement('advanced-camera-card-editor');
  }

  public getConfigManager(): ConfigManager {
    return this._configManager;
  }

  public getDefaultManager(): DefaultManager {
    return this._defaultManager;
  }

  public getDeviceRegistryManager(): DeviceRegistryManager {
    return this._deviceRegistryManager;
  }

  public async getDiagnostics(): Promise<Diagnostics> {
    return await getDiagnostics({
      hass: this._hassManager.getHASS() ?? undefined,
      deviceRegistryManager: this._deviceRegistryManager,
      rawConfig: this._configManager.getRawConfig() ?? undefined,
      issues: this._issueManager.getStateManager().getIssuePresence(),
      microphoneDiagnostics: this._microphoneManager.getDiagnostics() ?? undefined,
    });
  }

  public getEffectsManager(): EffectsManager {
    return this._effectsManager;
  }

  public getEntityRegistryManager(): EntityRegistryManager {
    return this._entityRegistryManager;
  }

  public getExpandManager(): ExpandManager {
    return this._expandManager;
  }

  public getFoldersManager(): FoldersManager {
    return this._foldersManager;
  }

  public getFullscreenManager(): FullscreenManager {
    return this._fullscreenManager;
  }

  public getHASSManager(): HASSManager {
    return this._hassManager;
  }

  public getInitializationManager(): InitializationManager {
    return this._initializationManager;
  }

  public getInteractionManager(): InteractionManager {
    return this._interactionManager;
  }

  public getKeyboardStateManager(): KeyboardStateManager {
    return this._keyboardStateManager;
  }

  public getLockManager(): LockManager {
    return this._lockManager;
  }

  public getMediaLoadedInfoManager(): MediaLoadedInfoManager {
    return this._mediaLoadedInfoManager;
  }

  public getMediaPlayerManager(): MediaPlayerManager {
    return this._mediaPlayerManager;
  }

  public getMicrophoneManager(): MicrophoneManager {
    return this._microphoneManager;
  }
  public createMicrophoneManager(): void {
    this._microphoneManager = new MicrophoneManager(this);
  }

  public getNotificationManager(): NotificationManager {
    return this._notificationManager;
  }

  public getPIPManager(): PIPManager {
    return this._pipManager;
  }

  public getPreservedFrameManager(): PreservedFrameManager {
    return this._preservedFrameManager;
  }

  public getIssueManager(): IssueManager {
    return this._issueManager;
  }

  public getQueryBuilder(): UnifiedQueryBuilder {
    return this._queryBuilder;
  }

  public getQueryStringManager(): QueryStringManager {
    return this._queryStringManager;
  }

  public getStatusBarItemManager(): StatusBarItemManager {
    return this._statusBarItemManager;
  }

  public getStyleManager(): StyleManager {
    return this._styleManager;
  }

  public getTemplateManager(): TemplateManager {
    return this._templateManager;
  }

  public getCameraTriggersManager(): CameraTriggersManager {
    return this._cameraTriggersManager;
  }

  public getViewManager(): ViewManager {
    return this._viewManager;
  }

  public getViewItemManager(): ViewItemManager {
    return this._viewItemManager;
  }

  // *************************************************************************
  //                            Handlers
  // *************************************************************************

  public hostConnected(): void {
    this.getCardElementManager().elementConnected();
  }

  public hostDisconnected(): void {
    this.getCardElementManager().elementDisconnected();
  }
}
