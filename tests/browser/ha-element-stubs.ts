import {
  css,
  html,
  LitElement,
  type nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { property } from 'lit/decorators.js';
import { assert } from 'vitest';

import { SIDE_LOADED_ELEMENTS } from '../../src/ha/side-load-ha-elements';
import type { CameraEntity, HaStream } from '../../src/patches/types';

/**
 * A stand-in for Home Assistant's `ha-hls-player` and `ha-web-rtc-player`,
 * which the player patches in `src/patches`. Home Assistant's real players own
 * a `<video>` and a transport; this carries only the members the patches touch,
 * so the subclasses can be defined and constructed. It plays nothing.
 */
class HAPlayerStandIn extends LitElement {
  static styles = css`
    :host {
      display: block;
    }
  `;

  @property({ attribute: false })
  public entityid?: string;

  public posterUrl?: string;
  public autoPlay = false;

  @property({ attribute: false })
  public muted = true;

  public playsInline = true;
  public controls = false;

  protected _error?: string;
  protected _errorIsFatal = false;

  // Home Assistant's players query their rendered <video> (`#remote-stream`).
  protected get _videoEl(): HTMLVideoElement | null {
    return this.renderRoot?.querySelector('video') ?? null;
  }

  // Home Assistant's players react to the page being hidden or shown through
  // this handler, listening from connect to disconnect.
  protected _handleVisibilityChange?: () => void;

  public setVisibilityHandler(handleVisibilityChange: () => void): void {
    this._handleVisibilityChange = handleVisibilityChange;
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (this._handleVisibilityChange) {
      document.addEventListener('visibilitychange', this._handleVisibilityChange);
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this._handleVisibilityChange);
    }
  }

  protected _loadedData(): void {
    // The patches call through to this on the <video>'s `loadeddata`.
  }

  protected async _startWebRtc(): Promise<void> {
    // WebRTC negotiation, which this stand-in does not perform.
  }

  // Detach the media from the <video>, as Home Assistant's players do. This
  // stand-in has no transport to close.
  protected _cleanUp(): void {
    const video = this._videoEl;
    if (video) {
      video.srcObject = null;
    }
  }

  // Home Assistant restarts a player's stream for a new entity.
  protected updated(changedProps: PropertyValues): void {
    super.updated(changedProps);
    if (changedProps.has('entityid')) {
      this._cleanUp();
    }
  }

  // Home Assistant stops a player's stream to start a new one on the same
  // <video>, e.g. when the page is hidden and shown again.
  public stopStream(): void {
    this._cleanUp();
  }
}

/**
 * A stand-in for Home Assistant's `ha-camera-stream`, which the camera stream
 * patches in `src/patches`. Home Assistant's real camera stream asks the
 * backend which streams a camera has and renders a player for each. This
 * stand-in renders a player only for the streams a test names with
 * `setHACameraStreamTypes`.
 */
class HACameraStreamStandIn extends LitElement {
  static styles = css`
    :host {
      display: block;
    }
  `;

  @property({ attribute: false })
  public stateObj?: CameraEntity;

  public controls = false;
  public muted = true;
  public allowExoPlayer = false;

  private _streamTypes: HaStream['type'][] = [];

  public setStreamTypes(streamTypes: HaStream['type'][]): void {
    this._streamTypes = streamTypes;
    this.requestUpdate();
  }

  // The first stream is the visible one.
  protected _streams(): HaStream[] {
    return this._streamTypes.map((type, index) => ({ type, visible: index === 0 }));
  }

  // The patch renders each stream.
  protected declare _renderStream: (stream: HaStream) => TemplateResult | typeof nothing;

  protected render(): TemplateResult {
    return html`${this._streams().map((stream) => this._renderStream(stream))}`;
  }
}

/**
 * A stand-in that renders its children and nothing else. Behavior is added only
 * for elements the card is observed to depend on.
 */
class HAElementStub extends LitElement {
  static styles = css`
    :host {
      display: block;
    }
  `;

  protected render(): TemplateResult {
    return html`<slot></slot>`;
  }
}

/**
 * The surface a card is drawn on. Home Assistant's own `:host` styles to ensure
 * the card has background, border and corners for screenshots.
 */
class HACardStub extends HAElementStub {
  static styles = css`
    :host {
      background: var(--ha-card-background, var(--card-background-color, white));
      box-shadow: var(--ha-card-box-shadow, none);
      box-sizing: border-box;
      border-radius: var(--ha-card-border-radius, var(--ha-border-radius-lg));
      border-width: var(--ha-card-border-width, 1px);
      border-style: solid;
      border-color: var(--ha-card-border-color, var(--divider-color, #e0e0e0));
      color: var(--primary-text-color);
      display: block;
      position: relative;
    }
  `;
}

/**
 * A round tap target sized by `--ha-icon-button-size`, which is how Home
 * Assistant's own icon button sizes itself and what the card sets to lay its
 * menu out. Without it a button is only as big as whatever it contains.
 *
 * Home Assistant draws a real `<button>` within, so a menu button takes focus
 * when it is pressed, can be tabbed to, and ignores a press while disabled.
 */
class HAIconButtonStub extends LitElement {
  static styles = css`
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: var(--ha-icon-button-size, 48px);
      height: var(--ha-icon-button-size, 48px);
      border-radius: 50%;
      box-sizing: border-box;
      outline: none;
    }
    button {
      align-items: center;
      background: none;
      border: none;
      color: inherit;
      cursor: pointer;
      display: flex;
      height: 100%;
      justify-content: center;
      padding: 0;
      width: 100%;
    }
  `;

  @property({ type: Boolean })
  public disabled = false;

  protected render(): TemplateResult {
    return html`<button ?disabled=${this.disabled}><slot></slot></button>`;
  }
}

/**
 * Home Assistant fetches `mdi:` icons from Home Assistant, so there is nothing
 * to draw here. It still occupies an icon's space, so that the layout around it
 * is the layout a user would see.
 */
class HAIconStub extends LitElement {
  static styles = css`
    :host {
      display: inline-block;
      width: var(--mdc-icon-size, 24px);
      height: var(--mdc-icon-size, 24px);
    }
  `;
}

/**
 * Home Assistant's dropdown shows the element that opens it, and shows its
 * items in a popup only once opened. Nothing here opens it, so only the
 * trigger is rendered.
 */
class HADropdownStub extends LitElement {
  protected render(): TemplateResult {
    return html`<slot name="trigger"></slot>`;
  }
}

interface PictureElementConfig {
  type: string;
}

interface ConditionalElementConfig {
  elements?: PictureElementConfig[];
}

// Every Home Assistant element takes its own shape of configuration through the
// same call, and nothing here reads what is passed.
interface ConfigurableElement extends HTMLElement {
  setConfig(config: unknown): void;
}

const isConfigurable = (element: HTMLElement): element is ConfigurableElement =>
  'setConfig' in element;

const CUSTOM_ELEMENT_PREFIX = 'custom:';
const CARD_ELEMENT_PREFIX = `${CUSTOM_ELEMENT_PREFIX}advanced-camera-card-`;

// The element types Home Assistant marks as not listening for taps themselves.
const ACTION_DELEGATING_TYPES = ['icon', 'state-badge', 'state-icon', 'state-label'];

/**
 * Create one of Home Assistant's own picture elements, which it names after the
 * configured type and marks with the class it positions elements by.
 */
const createHAElement = (type: string): HTMLElement => {
  const element = Object.assign(document.createElement(`hui-${type}-element`), {
    delegatedActions: ACTION_DELEGATING_TYPES.includes(type),
    requestUpdate: () => {},
  });
  element.classList.add('element');
  return element;
};

/**
 * Home Assistant's conditional picture element, which the card builds one of on
 * every mount to host whatever picture elements are configured.
 *
 * Home Assistant creates one element per entry. The card's own menu and status
 * bar items are elements that ask to be added when they are connected, so
 * without that a configured menu button never reaches the menu.
 *
 * Home Assistant's own elements are created as empty stand-ins: they carry what
 * Home Assistant puts on them, but render nothing.
 */
class HuiConditionalElementStub extends HTMLElement {
  public hass?: unknown;

  public setConfig(config: ConditionalElementConfig): void {
    this.replaceChildren();

    for (const element of config.elements ?? []) {
      const child = element.type.startsWith(CARD_ELEMENT_PREFIX)
        ? document.createElement(
            // Example: custom:advanced-camera-card-menu-icon -> advanced-camera-card-menu-icon
            element.type.slice(CUSTOM_ELEMENT_PREFIX.length),
          )
        : createHAElement(element.type);

      if (isConfigurable(child)) {
        child.setConfig(element);
      }
      this.append(child);
    }
  }
}

// A fresh anonymous subclass every call: `customElements.define` rejects a
// constructor that is already registered under another name.
const createStub = (element: string): CustomElementConstructor => {
  switch (element) {
    case 'ha-camera-stream':
      return class extends HACameraStreamStandIn {};

    case 'ha-hls-player':
    case 'ha-web-rtc-player':
      return class extends HAPlayerStandIn {};

    case 'ha-card':
      return class extends HACardStub {};

    case 'ha-icon-button':
    case 'ha-icon-button-prev':
      return class extends HAIconButtonStub {};

    case 'ha-icon':
    case 'ha-state-icon':
    case 'state-badge':
      return class extends HAIconStub {};
    case 'ha-dropdown':
      return class extends HADropdownStub {};

    case 'hui-conditional-element':
      return class extends HuiConditionalElementStub {};

    default:
      return class extends HAElementStub {};
  }
};

const defineElement = (name: string, constructor: CustomElementConstructor): void => {
  if (!customElements.get(name)) {
    customElements.define(name, constructor);
  }
};

/**
 * Stop a player's stream (as Home Assistant does), leaving its `<video>` in
 * place for the next stream.
 */
export const stopHAPlayerStream = (player: Element): void => {
  assert(player instanceof HAPlayerStandIn);
  player.stopStream();
};

/**
 * Set the handler that a player calls when the page is hidden or shown. A
 * player starts to listen when it is connected, so set the handler before then.
 */
export const setHAPlayerVisibilityHandler = (
  player: Element,
  handler: () => void,
): void => {
  assert(player instanceof HAPlayerStandIn);
  player.setVisibilityHandler(handler);
};

/**
 * Render one player per stream type in the camera stream. The first is visible;
 * the rest are hidden.
 */
export const setHACameraStreamTypes = (
  cameraStream: Element,
  streamTypes: HaStream['type'][],
): void => {
  assert(cameraStream instanceof HACameraStreamStandIn);
  cameraStream.setStreamTypes(streamTypes);
};

/**
 * Define every Home Assistant element the card expects to already exist, so
 * that sideLoadHomeAssistantElements() returns at its first check and never
 * reaches its `picture-glance` side-load trick.
 */
export const defineHAElementStubs = (): void => {
  for (const element of SIDE_LOADED_ELEMENTS) {
    defineElement(element, createStub(element));
  }
};
