import {
  html,
  LitElement,
  unsafeCSS,
  type CSSResultGroup,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';

import loadingStyle from '../scss/loading.scss?inline';
import type { EffectName, EffectsManagerInterface } from '../types';
import { getReleaseVersion, getUnreleasedBuildDate } from '../utils/build-info.js';
import { formatDateTime } from '../utils/date/localized.js';

import './icon';

// Map of "MM-DD" to effect name for special dates.
const DATE_EFFECTS: Record<string, EffectName> = {
  // New Year's Day
  '01-01': 'fireworks',

  // Valentine's Day
  '02-14': 'hearts',

  // St. Patrick's Day
  '03-17': 'shamrocks',

  // Halloween
  '10-31': 'ghost',

  // Christmas
  '12-25': 'snow',
};

const getDateEffect = (): EffectName | null => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return DATE_EFFECTS[`${month}-${day}`] ?? null;
};

@customElement('advanced-camera-card-loading')
export class AdvancedCameraCardLoading extends LitElement {
  @property({ attribute: false })
  public effectsManager?: EffectsManagerInterface;

  @property({ type: Boolean, reflect: true })
  public loaded = false;

  private _effectName: EffectName | null = null;

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._stopEffect();
  }

  protected willUpdate(changedProperties: PropertyValues): void {
    if (changedProperties.get('loaded') === false) {
      // Workaround for a Safari bug: Safari skips the fade when the card adds
      // or removes elements beside the loading screen in the same update,
      // resulting in the loading screen disappearing too quickly. To avoid
      // that, read the opacity before Lit sets the `loaded` attribute, so that
      // Safari knows what to fade from.
      //
      // Remove when Safari < 27.2 is no longer supported.
      getComputedStyle(this).getPropertyValue('opacity');
    }
  }

  protected updated(): void {
    const effect = getDateEffect();
    if (!effect) {
      this._stopEffect();
      return;
    }

    if (!this.loaded) {
      this._startEffect(effect);
    } else {
      this._stopEffect();
    }
  }

  private _startEffect(effect: EffectName): void {
    void this.effectsManager?.startEffect(effect, { fadeIn: false });
    this._effectName = effect;
  }

  private _stopEffect(): void {
    if (this._effectName) {
      this.effectsManager?.stopEffect(this._effectName);
    }
    this._effectName = null;
  }

  protected render(): TemplateResult {
    const buildDate = getUnreleasedBuildDate();

    return html`<advanced-camera-card-icon
        .icon=${{ icon: 'advanced-camera-card:iris' }}
      ></advanced-camera-card-icon
      ><span>${getReleaseVersion()}</span> ${buildDate
        ? html`<span class="build-date"
            >${formatDateTime(buildDate, { seconds: true })}</span
          >`
        : ''}`;
  }

  static get styles(): CSSResultGroup {
    return unsafeCSS(loadingStyle);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'advanced-camera-card-loading': AdvancedCameraCardLoading;
  }
}
