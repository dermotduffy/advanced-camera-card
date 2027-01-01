import { ScopedRegistryHost } from '@lit-labs/scoped-registry-mixin';
import {
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { createRef, ref, type Ref } from 'lit/directives/ref.js';

import type { CameraManagerEpoch } from '../camera-manager/lifecycle';
import type { FoldersManager } from '../card-controller/folders/manager';
import type { ViewManagerEpoch } from '../card-controller/view/types';
import {
  MediaFilterController,
  MediaFilterCoreWhen,
} from '../components-lib/media-filter-controller';
import type { HomeAssistant } from '../ha/types';
import { localize } from '../localize/localize';
import mediaFilterStyle from '../scss/media-filter.scss?inline';
import { AdvancedCameraCardDatePicker } from './date-picker';

import './date-picker.js';

import { AdvancedCameraCardSelect, type SelectValues } from './select';

import './select.js';

@customElement('advanced-camera-card-media-filter')
class AdvancedCameraCardMediaFilter extends ScopedRegistryHost(LitElement) {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public cameraManagerEpoch?: CameraManagerEpoch;

  @property({ attribute: false })
  public viewManagerEpoch?: ViewManagerEpoch;

  @property({ attribute: false })
  public foldersManager?: FoldersManager;

  static elementDefinitions = {
    'advanced-camera-card-select': AdvancedCameraCardSelect,
    'advanced-camera-card-date-picker': AdvancedCameraCardDatePicker,
  };

  private _mediaFilterController = new MediaFilterController(this);

  private _refMediaType: Ref<AdvancedCameraCardSelect> = createRef();
  private _refCamera: Ref<AdvancedCameraCardSelect> = createRef();
  private _refWhen: Ref<AdvancedCameraCardSelect> = createRef();
  private _refWhenFrom: Ref<AdvancedCameraCardDatePicker> = createRef();
  private _refWhenTo: Ref<AdvancedCameraCardDatePicker> = createRef();
  private _refWhat: Ref<AdvancedCameraCardSelect> = createRef();
  private _refWhere: Ref<AdvancedCameraCardSelect> = createRef();
  private _refFavorite: Ref<AdvancedCameraCardSelect> = createRef();
  private _refReviewed: Ref<AdvancedCameraCardSelect> = createRef();
  private _refSeverity: Ref<AdvancedCameraCardSelect> = createRef();
  private _refTags: Ref<AdvancedCameraCardSelect> = createRef();

  protected willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('viewManagerEpoch')) {
      this._mediaFilterController.setViewManager(this.viewManagerEpoch?.manager ?? null);
    }

    const cameraManager = this.cameraManagerEpoch?.manager;
    if (
      (changedProps.has('cameraManagerEpoch') || changedProps.has('foldersManager')) &&
      cameraManager &&
      this.foldersManager
    ) {
      this._mediaFilterController.computeCameraOptions(
        cameraManager,
        this.foldersManager,
      );
      void this._mediaFilterController.computeMetadataOptions(cameraManager);
    }

    // Compute the default selections from the view's query whenever the view
    // or the managers it depends on change.
    if (
      (changedProps.has('viewManagerEpoch') ||
        changedProps.has('cameraManagerEpoch') ||
        changedProps.has('foldersManager')) &&
      this.viewManagerEpoch &&
      cameraManager &&
      this.foldersManager
    ) {
      this._mediaFilterController.computeInitialDefaultsFromView(
        cameraManager,
        this.foldersManager,
      );

      // The gallery keeps this filter across its views, and each field keeps its
      // value once set, so without a reset the fields would go on describing a
      // query the gallery no longer shows. When the view's query becomes a
      // different default query (e.g. the user opened another gallery, clicked
      // the same gallery button again, or the card rebuilt the query as cameras
      // became ready), set every field from that query. A query the filter
      // built keeps the user's choices, as not every choice can be read back
      // from a query (e.g. "Today", or an empty Camera field meaning all).
      if (this._mediaFilterController.shouldResetFields(this.viewManagerEpoch)) {
        this._resetFieldsToDefaults();
      }
    }
  }

  private _resetFieldsToDefaults(): void {
    const defaults = this._mediaFilterController.getDefaults();
    const fields: [Ref<AdvancedCameraCardSelect>, SelectValues | undefined][] = [
      [this._refMediaType, defaults?.mediaTypes],
      [this._refWhen, defaults?.when],
      [this._refCamera, defaults?.cameraIDs],
      [this._refWhat, defaults?.what],
      [this._refTags, defaults?.tags],
      [this._refWhere, defaults?.where],
      [this._refFavorite, defaults?.favorite],
      [this._refReviewed, defaults?.reviewed],
      [this._refSeverity, defaults?.severity],
    ];
    for (const [field, value] of fields) {
      if (field.value) {
        field.value.value = value ?? null;
      }
    }
    this._refWhenFrom.value?.reset();
    this._refWhenTo.value?.reset();
  }

  protected render(): TemplateResult | void {
    const cameraManager = this.cameraManagerEpoch?.manager;
    const valueChange = async () => {
      if (!cameraManager || !this.foldersManager || !this.viewManagerEpoch) {
        return;
      }
      await this._mediaFilterController.valueChangeHandler(
        cameraManager,
        this.foldersManager,
        {
          camera: this._refCamera.value?.value ?? undefined,
          mediaTypes: this._refMediaType.value?.value ?? undefined,
          when: {
            selected: this._refWhen.value?.value ?? undefined,
            from: this._refWhenFrom.value?.value,
            to: this._refWhenTo.value?.value,
          },
          favorite: this._refFavorite.value?.value ?? undefined,
          reviewed: this._refReviewed.value?.value ?? undefined,
          where: this._refWhere.value?.value ?? undefined,
          what: this._refWhat.value?.value ?? undefined,
          tags: this._refTags.value?.value ?? undefined,
          severity: this._refSeverity.value?.value ?? undefined,
        },
      );
    };

    // Ensure that the "When" selector and the custom calendar to/from selectors
    // are ~mutually exclusive.
    const whenChange = async (whenPriority?: 'custom' | 'selected'): Promise<void> => {
      if (whenPriority === 'custom' && this._refWhen.value) {
        if (!this._refWhenFrom.value?.value && !this._refWhenTo.value?.value) {
          this._refWhen.value.reset();
        } else {
          this._refWhen.value.value = MediaFilterCoreWhen.Custom;
        }
      } else if (this._refWhen.value?.value !== MediaFilterCoreWhen.Custom) {
        this._refWhenFrom.value?.reset();
        this._refWhenTo.value?.reset();
      }
      await valueChange();
    };

    if (!cameraManager || !this.viewManagerEpoch) {
      return;
    }

    const defaults = this._mediaFilterController.getDefaults();
    const whatOptions = this._mediaFilterController.getWhatOptions();
    const tagsOptions = this._mediaFilterController.getTagsOptions();
    const whereOptions = this._mediaFilterController.getWhereOptions();

    return html` <advanced-camera-card-select
        ${ref(this._refMediaType)}
        label=${localize('media_filter.media_type')}
        placeholder=${localize('media_filter.select_media_type')}
        .options=${this._mediaFilterController.getMediaTypeOptions()}
        .initialValue=${defaults?.mediaTypes}
        multiple
        clearable
        @advanced-camera-card:select:change=${() => valueChange()}
      >
      </advanced-camera-card-select>
      <div class="when">
        <advanced-camera-card-select
          ${ref(this._refWhen)}
          .label=${localize('media_filter.when')}
          placeholder=${localize('media_filter.select_when')}
          .options=${this._mediaFilterController.getWhenOptions()}
          .initialValue=${defaults?.when}
          clearable
          @advanced-camera-card:select:change=${() => whenChange('selected')}
        >
        </advanced-camera-card-select>
        <advanced-camera-card-date-picker
          class="${classMap({
            selected: !!this._refWhenFrom.value?.value,
            hidden: this._refWhen.value?.value !== MediaFilterCoreWhen.Custom,
          })}"
          ${ref(this._refWhenFrom)}
          .icon=${'mdi:calendar-arrow-right'}
          @advanced-camera-card:date-picker:change=${() => whenChange('custom')}
        >
        </advanced-camera-card-date-picker>
        <advanced-camera-card-date-picker
          class="${classMap({
            selected: !!this._refWhenTo.value?.value,
            hidden: this._refWhen.value?.value !== MediaFilterCoreWhen.Custom,
          })}"
          ${ref(this._refWhenTo)}
          .icon=${'mdi:calendar-arrow-left'}
          @advanced-camera-card:date-picker:change=${() => whenChange('custom')}
        >
        </advanced-camera-card-date-picker>
      </div>
      <advanced-camera-card-select
        ${ref(this._refCamera)}
        .label=${localize('media_filter.camera')}
        placeholder=${localize('media_filter.select_camera')}
        .options=${this._mediaFilterController.getCameraOptions()}
        .initialValue=${defaults?.cameraIDs}
        clearable
        multiple
        @advanced-camera-card:select:change=${() => valueChange()}
      >
      </advanced-camera-card-select>
      ${whatOptions.length
        ? html` <advanced-camera-card-select
            ${ref(this._refWhat)}
            label=${localize('media_filter.what')}
            placeholder=${localize('media_filter.select_what')}
            clearable
            multiple
            .options=${whatOptions}
            .initialValue=${defaults?.what}
            @advanced-camera-card:select:change=${() => valueChange()}
          >
          </advanced-camera-card-select>`
        : ''}
      ${tagsOptions.length
        ? html` <advanced-camera-card-select
            ${ref(this._refTags)}
            label=${localize('media_filter.tag')}
            placeholder=${localize('media_filter.select_tag')}
            clearable
            multiple
            .options=${tagsOptions}
            .initialValue=${defaults?.tags}
            @advanced-camera-card:select:change=${() => valueChange()}
          >
          </advanced-camera-card-select>`
        : ''}
      ${whereOptions.length
        ? html` <advanced-camera-card-select
            ${ref(this._refWhere)}
            label=${localize('media_filter.where')}
            placeholder=${localize('media_filter.select_where')}
            clearable
            multiple
            .options=${whereOptions}
            .initialValue=${defaults?.where}
            @advanced-camera-card:select:change=${() => valueChange()}
          >
          </advanced-camera-card-select>`
        : ''}
      <advanced-camera-card-select
        ${ref(this._refFavorite)}
        label=${localize('media_filter.favorite')}
        placeholder=${localize('media_filter.select_favorite')}
        .options=${this._mediaFilterController.getFavoriteOptions()}
        .initialValue=${defaults?.favorite}
        clearable
        @advanced-camera-card:select:change=${() => valueChange()}
      >
      </advanced-camera-card-select>
      <advanced-camera-card-select
        ${ref(this._refReviewed)}
        label=${localize('media_filter.reviewed')}
        placeholder=${localize('media_filter.select_reviewed')}
        .options=${this._mediaFilterController.getReviewedOptions()}
        .initialValue=${defaults?.reviewed}
        clearable
        @advanced-camera-card:select:change=${() => valueChange()}
      >
      </advanced-camera-card-select>
      ${this._mediaFilterController.getSeverityOptions().length
        ? html`
            <advanced-camera-card-select
              ${ref(this._refSeverity)}
              label=${localize('common.severity')}
              placeholder=${localize('media_filter.select_severity')}
              .options=${this._mediaFilterController.getSeverityOptions()}
              .initialValue=${defaults?.severity}
              clearable
              multiple
              @advanced-camera-card:select:change=${() => valueChange()}
            >
            </advanced-camera-card-select>
          `
        : ''}`;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(mediaFilterStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-media-filter': AdvancedCameraCardMediaFilter;
  }
}
