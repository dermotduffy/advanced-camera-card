import {
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { createRef, ref, type Ref } from 'lit/directives/ref.js';

import {
  GalleryCoreController,
  type GalleryColumnCountRoundMethod,
} from '../../components-lib/gallery/gallery-core-controller.js';
import { THUMBNAIL_SIZE_DEFAULT } from '../../config/schema/common/controls/thumbnails.js';
import type { CardWideConfig } from '../../config/schema/types.js';
import type { HomeAssistant } from '../../ha/types.js';
import galleryCoreStyle from '../../scss/gallery-core.scss?inline';

import '../progress-indicator.js';

import { renderProgressIndicator } from '../progress-indicator.js';

@customElement('advanced-camera-card-gallery-core')
export class AdvancedCameraCardGalleryCore extends LitElement {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public columnWidth: number = THUMBNAIL_SIZE_DEFAULT;

  @property({ attribute: false })
  public columnCountRoundMethod?: GalleryColumnCountRoundMethod;

  @property({ attribute: false })
  public cardWideConfig?: CardWideConfig;

  @property({ attribute: false })
  public extendUp = false;

  @property({ attribute: false })
  public extendDown = false;

  private _refSentinelBottom: Ref<HTMLElement> = createRef();
  private _refSlot: Ref<HTMLSlotElement> = createRef();

  // A spacer before the first item, which the controller shows when the number
  // of newer items loaded does not divide evenly by the number of columns, so
  // the thumbnails don't re-flow jarringly on gallery extension.
  private _refSpacer: Ref<HTMLElement> = createRef();

  private _controller = new GalleryCoreController(
    this,
    () => this._refSlot.value ?? null,
    () => this._refSentinelBottom.value ?? null,
    () => this._refSpacer.value ?? null,
    (show) => {
      this._showLoaderTop = show;
    },
    (show) => {
      this._showLoaderBottom = show;
    },
  );

  // Top loader: A progress indicator is shown across the top of the gallery if
  // the user is _already_ at the top of the gallery and scrolls upwards. This
  // attempts to fetch content "after" the current query. This is hidden by
  // default.
  @state()
  private _showLoaderTop = false;

  // Bottom loader: A progress indicator shown across the bottom of the gallery
  // while content "before" the current query is fetched. It is
  // shown inside the bottom sentinel, the element after the grid whose coming
  // into view starts the fetch.
  @state()
  private _showLoaderBottom = false;

  protected willUpdate(changedProps: PropertyValues): void {
    if (
      ['columnCountRoundMethod', 'columnWidth', 'extendUp', 'extendDown'].some((prop) =>
        changedProps.has(prop),
      )
    ) {
      this._controller.setOptions({
        extendUp: this.extendUp,
        extendDown: this.extendDown,
        columnWidth: this.columnWidth,
        columnCountRoundMethod: this.columnCountRoundMethod,
      });
    }
  }

  protected render(): TemplateResult | void {
    return html`${this.extendUp && this._showLoaderTop ? this._renderLoader() : ''}
      <div class="grid">
        <slot name="up"></slot>
        <div ${ref(this._refSpacer)} hidden></div>
        <slot
          ${ref(this._refSlot)}
          @slotchange=${() => this._controller.updateContents()}
        >
        </slot>
      </div>
      ${this.extendDown
        ? html`<div ${ref(this._refSentinelBottom)}>
            ${this._showLoaderBottom ? this._renderLoader() : ''}
          </div>`
        : ''}`;
  }

  private _renderLoader(): TemplateResult {
    return renderProgressIndicator({
      cardWideConfig: this.cardWideConfig,
      size: 'small',
    });
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(galleryCoreStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-gallery-core': AdvancedCameraCardGalleryCore;
  }
}
