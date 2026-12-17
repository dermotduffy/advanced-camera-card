import {
  css,
  html,
  LitElement,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import type {
  PartialZoomSettings,
  ZoomSettingsObserved,
} from '../components-lib/zoom/types.js';
import { ZoomController } from '../components-lib/zoom/zoom-controller.js';
import type { CameraDimensionsConfig } from '../config/schema/cameras.js';

@customElement('advanced-camera-card-zoomer')
export class AdvancedCameraCardZoomer extends LitElement {
  @property({ attribute: false })
  public defaultSettings?: PartialZoomSettings;

  @property({ attribute: false })
  public settings?: PartialZoomSettings | null;

  // The zoom and pan last reported for this zoomer's target (or preserved with
  // its frame). The zoomer reads them only when it activates, to start where an
  // earlier zoomer for the same target was.
  @property({ attribute: false })
  public startSettings?: ZoomSettingsObserved | null;

  // Whether the user's gestures can zoom and pan (requests in `settings` always
  // apply).
  @property({ attribute: false })
  public zoomEnabled = true;

  // The dimensions the media inside is laid out with.
  @property({ attribute: false })
  public dimensionsConfig?: CameraDimensionsConfig;

  @state()
  private _zoomed = false;

  private _zoomController = new ZoomController(this);

  private _zoomHandler = () => (this._zoomed = true);
  private _unzoomHandler = () => (this._zoomed = false);

  connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener('advanced-camera-card:zoom:zoomed', this._zoomHandler);
    this.addEventListener('advanced-camera-card:zoom:unzoomed', this._unzoomHandler);

    // Call for an update to activate.
    this.requestUpdate();
  }

  disconnectedCallback(): void {
    this._zoomController.deactivate();
    this.removeEventListener('advanced-camera-card:zoom:zoomed', this._zoomHandler);
    this.removeEventListener('advanced-camera-card:zoom:unzoomed', this._unzoomHandler);
    super.disconnectedCallback();
  }

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('_zoomed')) {
      this.toggleAttribute('zoomed', this._zoomed);
    }

    if (changedProps.has('zoomEnabled')) {
      this._zoomController.setZoomEnabled(this.zoomEnabled);
    }
    if (changedProps.has('dimensionsConfig')) {
      this._zoomController.setDimensionsConfig(this.dimensionsConfig ?? null);
    }
    if (changedProps.has('defaultSettings')) {
      this._zoomController.setDefaultSettings(this.defaultSettings ?? null);
    }
    // If config is null, make no change to the zoom.
    if (changedProps.has('settings') && this.settings) {
      this._zoomController.setSettings(this.settings);
    }

    if (!this._zoomController.isActivated()) {
      // A request in `settings` has not been applied yet, so the zoomer starts
      // from it and not from the start settings. An empty request (`{}`) counts
      // too as it is a request for the default settings.
      this._zoomController.setStartSettings(
        this.settings ? null : this.startSettings ?? null,
      );
      this._zoomController.activate();
    }
  }

  protected render(): TemplateResult | void {
    return html` <slot></slot> `;
  }

  static get styles(): CSSResultGroup {
    return css`
      :host {
        width: 100%;
        height: 100%;
        display: block;
      }
      :host([zoomed]) {
        cursor: move;
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-zoomer': AdvancedCameraCardZoomer;
  }
}
