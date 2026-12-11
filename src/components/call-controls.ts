import {
  html,
  LitElement,
  nothing,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { styleMap } from 'lit/directives/style-map.js';

import { actionHandler } from '../action-handler-directive.js';
import { dispatchActionExecutionRequest } from '../card-controller/actions/utils/execution-request.js';
import type { MicrophoneState } from '../card-controller/types.js';
import type { HalfDuplexStatus } from '../components-lib/live/half-duplex-controller.js';
import type { ActionConfig, Actions } from '../config/schema/actions/types.js';
import type {
  CallButtonsConfig,
  MicrophoneHalfDuplexConfig,
} from '../config/schema/live.js';
import { localize } from '../localize/localize.js';
import callControlsStyle from '../scss/call-controls.scss?inline';
import {
  createCallAnswerAction,
  createCallEndAction,
  createGeneralAction,
  getActionConfigGivenAction,
  stopEventFromActivatingCardWideActions,
} from '../utils/action.js';
import { hasPopOutAnimationEnded } from '../utils/animation.js';
import { fireAdvancedCameraCardEvent } from '../utils/fire-advanced-camera-card-event.js';
import { getStyleWithStateIconColor } from '../utils/style.js';

import './icon.js';

// Only in half-duplex microphone mode.
export interface HalfDuplexCallControls {
  type: MicrophoneHalfDuplexConfig['type'];
  status: HalfDuplexStatus;

  // Whether a call is open on this camera. Before that, the overlay already
  // offers the talk button, as the first press opens the call.
  callActive: boolean;
}

/**
 * The on-screen overlay shown during a two-way audio call: a centered pill
 * whose contents depend on call state. Pre-answer (inbound ringing) shows
 * reject + answer; post-answer (or outbound) shows end-call + microphone
 * toggle + mute toggle. In half-duplex microphone mode, post-answer shows
 * end-call + talk button + talk status + mute toggle instead.
 *
 * This is a purely presentational control showing state and emitting intents.
 * Button taps dispatch actions; the mute button fires an
 * `advanced-camera-card:call:mute-toggle` event for the host to act on.
 */
@customElement('advanced-camera-card-call-controls')
export class AdvancedCameraCardCallControls extends LitElement {
  // Whether a call exists on this carousel's camera, in either the unanswered
  // or answered state. Drives whether the overlay renders at all.
  @property({ attribute: false })
  public active = false;

  // Whether that call has been answered. Selects between the pre-answer (reject
  // + answer) and post-answer (end + mic + mute) button sets.
  @property({ attribute: false })
  public answered = true;

  @property({ attribute: false })
  public connecting = false;

  @property({ attribute: false })
  public microphoneState?: MicrophoneState;

  @property({ attribute: false })
  public muted?: boolean;

  // The size, in pixels, of the control buttons.
  @property({ attribute: false })
  public buttonSize?: number;

  @property({ attribute: false })
  public buttonsConfig?: CallButtonsConfig;

  @property({ attribute: false })
  public halfDuplex?: HalfDuplexCallControls;

  // True while the exit animation plays after `active` turns false.
  @state()
  private _exiting = false;

  // Tracks which controls are rendered. Synced from `answered` only while
  // the controls are actually showing (`active`), so it keeps its last value
  // through the exit animation (as the parent's `answered` prop may otherwise
  // change mid-exit when the call session disappears).
  @state()
  private _type: 'answered' | 'unanswered' = 'answered';

  public connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('keydown', this._handleKeyDown);
  }

  public disconnectedCallback(): void {
    window.removeEventListener('keydown', this._handleKeyDown);
    super.disconnectedCallback();
  }

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('buttonSize') && this.buttonSize) {
      this.style.setProperty(
        '--advanced-camera-card-call-controls-button-size',
        `${this.buttonSize}px`,
      );
    }

    if (changedProps.has('active')) {
      // Keep the pill visible through its exit animation when a call ends; a
      // call (re)starting cancels any in-progress exit.
      this._exiting = !this.active && !!changedProps.get('active');
    }

    // Only mirror `answered` while the pill is actually showing: this leaves
    // `_type` frozen through the exit animation, so the outgoing pill keeps the
    // same button set it had pre-exit even if the parent's `answered` prop
    // changes after the call session disappears.
    if (this.active) {
      this._type = this.answered ? 'answered' : 'unanswered';
    }
  }

  protected render(): TemplateResult | void {
    if (!this.active && !this._exiting) {
      return;
    }

    return html`<div class="overlay">
      <div
        class=${classMap({ panel: true, exiting: this._exiting })}
        @click=${(ev: Event) => stopEventFromActivatingCardWideActions(ev)}
        @animationend=${this._handleAnimationEnd}
      >
        ${this._type === 'unanswered'
          ? this._renderPreAnswerButtons()
          : this.halfDuplex
            ? this._renderHalfDuplexButtons(this.halfDuplex)
            : this._renderPostAnswerButtons()}
      </div>
    </div>`;
  }

  private _renderPreAnswerButtons(): TemplateResult {
    return html`
      <div class="buttons">
        ${this._renderButton(
          'reject',
          'mdi:phone-hangup',
          localize('config.live.controls.call.reject'),
          {
            emphasis: 'negative',
            action: createCallEndAction(),
          },
        )}
        ${this._renderButton(
          'answer',
          'mdi:phone',
          localize('config.live.controls.call.answer'),
          {
            emphasis: 'positive',
            action: createCallAnswerAction(),
            inProgress: this.connecting,
          },
        )}
      </div>
    `;
  }

  private _renderPostAnswerButtons(): TemplateResult {
    const microphoneMuted = this.microphoneState?.muted ?? true;

    return html`
      <div class="buttons">
        ${this._renderButton(
          'end',
          'mdi:phone-hangup',
          localize('config.live.controls.call.end'),
          {
            emphasis: 'negative',
            action: createCallEndAction(),
          },
        )}
        ${this._renderButton(
          'microphone',
          microphoneMuted ? 'mdi:microphone-off' : 'mdi:microphone',
          microphoneMuted
            ? localize('config.live.controls.call.unmute_microphone')
            : localize('config.live.controls.call.mute_microphone'),
          {
            emphasis: microphoneMuted ? undefined : 'negative',
            action: createGeneralAction(
              microphoneMuted ? 'microphone_unmute' : 'microphone_mute',
            ),
          },
        )}
        ${this._renderMuteButton()}
      </div>
    `;
  }

  private _renderHalfDuplexButtons(halfDuplex: HalfDuplexCallControls): TemplateResult {
    const microphoneMuted = this.microphoneState?.muted ?? true;
    const unmute = createGeneralAction('microphone_unmute');
    const mute = createGeneralAction('microphone_mute');
    const talkLabel = microphoneMuted
      ? localize(`config.live.controls.call.half_duplex.${halfDuplex.type}`)
      : localize('config.live.controls.call.mute_microphone');
    const phase = halfDuplex.status.phase;

    return html`
      <div class="buttons">
        ${halfDuplex.callActive
          ? this._renderButton(
              'end',
              'mdi:phone-hangup',
              localize('config.live.controls.call.end'),
              { emphasis: 'negative', action: createCallEndAction() },
            )
          : nothing}
        ${this._renderButton(
          'microphone',
          microphoneMuted ? 'mdi:microphone-off' : 'mdi:microphone',
          talkLabel,
          {
            emphasis: microphoneMuted ? undefined : 'negative',
            actions:
              halfDuplex.type === 'momentary'
                ? { start_tap_action: unmute, end_tap_action: mute }
                : { tap_action: microphoneMuted ? unmute : mute },
          },
        )}
        <span class=${classMap({ [phase]: true })} role="status"
          >${this._getHalfDuplexStatusText(halfDuplex, talkLabel)}</span
        >
        ${halfDuplex.callActive ? this._renderMuteButton() : nothing}
      </div>
    `;
  }

  private _getHalfDuplexStatusText(
    halfDuplex: HalfDuplexCallControls,
    talkLabel: string,
  ): string {
    const { phase, remainingSeconds } = halfDuplex.status;
    if (this.connecting) {
      return localize('config.live.controls.call.half_duplex.connecting');
    }
    if (remainingSeconds !== null) {
      return localize(
        'config.live.controls.call.half_duplex.talking_remaining',
        '{seconds}',
        String(remainingSeconds),
      );
    }
    // Before the call is open there is no one to listen to yet.
    if (!halfDuplex.callActive && phase === 'listening') {
      return talkLabel;
    }
    return localize(`config.live.controls.call.half_duplex.${phase}`);
  }

  private _renderMuteButton(): TemplateResult {
    const audioMuted = this.muted ?? true;
    return this._renderButton(
      'mute',
      audioMuted ? 'mdi:volume-off' : 'mdi:volume-high',
      audioMuted
        ? localize('config.live.controls.call.unmute_audio')
        : localize('config.live.controls.call.mute_audio'),
      {
        disabled: this.muted === undefined,
        handler: () => fireAdvancedCameraCardEvent(this, 'call:mute-toggle'),
      },
    );
  }

  private _handleKeyDown = (ev: KeyboardEvent): void => {
    if (this.active && this.halfDuplex?.callActive !== false && ev.key === 'Escape') {
      dispatchActionExecutionRequest(this, { actions: createCallEndAction() });
      ev.stopPropagation();
      ev.preventDefault();
    }
  };

  private _handleAnimationEnd = (ev: AnimationEvent): void => {
    if (hasPopOutAnimationEnded(ev)) {
      this._exiting = false;
    }
  };

  private _renderButton(
    name: keyof CallButtonsConfig,
    icon: string,
    label: string,
    options?: {
      disabled?: boolean;
      emphasis?: 'negative' | 'positive';
      inProgress?: boolean;
      action?: ActionConfig;
      handler?: () => void;

      // Unlike `action`, also supports `start_tap_action` and `end_tap_action`.
      actions?: Actions;
    },
  ): TemplateResult {
    // As for a menu button: a configured icon replaces the button's own, a
    // configured style is merged over it (and colors the icon too).
    const config = this.buttonsConfig?.[name];
    const inProgress = !!config?.in_progress || !!options?.inProgress;
    return html`
      <ha-icon-button
        .label=${label}
        title=${label}
        ?disabled=${!!options?.disabled}
        aria-busy=${inProgress ? 'true' : nothing}
        class=${classMap({
          ...(options?.emphasis && { [options.emphasis]: true }),
          'in-progress': inProgress,
        })}
        style=${styleMap(getStyleWithStateIconColor(config?.style))}
        .actionHandler=${options?.actions ? actionHandler() : nothing}
        @action=${(ev: CustomEvent<{ action: string }>) => {
          const action = getActionConfigGivenAction(ev.detail.action, options?.actions);
          if (action) {
            dispatchActionExecutionRequest(this, { actions: action });
          }
        }}
        @click=${() => {
          if (options?.handler) {
            options.handler();
          } else if (options?.action) {
            dispatchActionExecutionRequest(this, { actions: options.action });
          }
        }}
      >
        <advanced-camera-card-icon
          .icon=${{ icon: config?.icon ?? icon }}
        ></advanced-camera-card-icon>
      </ha-icon-button>
    `;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(callControlsStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-call-controls': AdvancedCameraCardCallControls;
  }
}
