import {
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';

import type { CameraManagerEpoch } from '../../camera-manager/lifecycle.js';
import type { FoldersManager } from '../../card-controller/folders/manager.js';
import type { ViewItemManager } from '../../card-controller/view/item-manager.js';
import type { ViewManagerEpoch } from '../../card-controller/view/types.js';
import type { CardWideConfig } from '../../config/schema/types.js';
import type { ViewerConfig } from '../../config/schema/viewer.js';
import type { HomeAssistant } from '../../ha/types.js';

import '../../patches/ha-hls-player.js';

import viewerStyle from '../../scss/viewer.scss?inline';
import { ViewItemClassifier } from '../../view/item-classifier.js';
import { renderNoMediaNotification } from '../notification/media.js';

import './grid';

export interface MediaViewerViewContext {
  seek?: Date;
}

declare module 'view' {
  interface ViewContext {
    mediaViewer?: MediaViewerViewContext;
  }
}

@customElement('advanced-camera-card-viewer')
export class AdvancedCameraCardViewer extends LitElement {
  @property({ attribute: false })
  public hass?: HomeAssistant;

  @property({ attribute: false })
  public viewManagerEpoch?: ViewManagerEpoch;

  @property({ attribute: false })
  public viewerConfig?: ViewerConfig;

  @property({ attribute: false })
  public cameraManagerEpoch?: CameraManagerEpoch;

  @property({ attribute: false })
  public foldersManager?: FoldersManager;

  @property({ attribute: false })
  public cardWideConfig?: CardWideConfig;

  @property({ attribute: false })
  public viewItemManager?: ViewItemManager;

  @property({ attribute: 'empty', reflect: true, type: Boolean })
  public isEmpty = false;

  protected willUpdate(changedProperties: PropertyValues): void {
    if (changedProperties.has('viewManagerEpoch')) {
      const view = this.viewManagerEpoch?.manager.getView();
      this.isEmpty = !view?.queryResults
        ?.getResults()
        ?.filter((result) => ViewItemClassifier.isMedia(result)).length;
    }
  }

  protected render(): TemplateResult | void {
    if (
      !this.hass ||
      !this.viewManagerEpoch ||
      !this.viewerConfig ||
      !this.cameraManagerEpoch ||
      !this.cardWideConfig
    ) {
      return;
    }

    if (this.isEmpty) {
      // Directly render an error message (instead of dispatching it upwards)
      // to preserve the mini-timeline if the user pans into an area with no
      // media.
      const view = this.viewManagerEpoch.manager.getView();
      return renderNoMediaNotification(
        {
          query: view?.query,
          cameraID: view?.camera,
          inProgress: !!view?.context?.loading?.query,
          inFolderView: view?.isAnyFolderView(),
        },
        this.cameraManagerEpoch.manager,
        this.foldersManager,
      );
    }

    return html` <advanced-camera-card-viewer-grid
      .hass=${this.hass}
      .viewManagerEpoch=${this.viewManagerEpoch}
      .viewerConfig=${this.viewerConfig}
      .cameraManagerEpoch=${this.cameraManagerEpoch}
      .foldersManager=${this.foldersManager}
      .cardWideConfig=${this.cardWideConfig}
      .viewItemManager=${this.viewItemManager}
    >
    </advanced-camera-card-viewer-grid>`;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(viewerStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-viewer': AdvancedCameraCardViewer;
  }
}
