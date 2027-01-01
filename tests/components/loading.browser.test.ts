import { assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { AdvancedCameraCardLoading } from '../../src/components/loading';
import { deepQuery } from '../browser/dom';
import { MountedCardFactory, type MountedCard } from '../browser/mounted-card';
import {
  createGenericCameraHASS,
  createStillImageCardConfig,
} from '../browser/test-utils';

const mountCardWithLoadingScreen = async (): Promise<MountedCard> =>
  await MountedCardFactory.createFromSource(
    createStillImageCardConfig({
      performance: { features: { card_loading_indicator: true } },
    }),
    createGenericCameraHASS(),
  );

const getLoadingScreen = (
  card: MountedCard,
): { loading: Element; logo: Element; version: Element } => {
  const loading = deepQuery(card.card, 'advanced-camera-card-loading');
  assert(loading);
  const logo = deepQuery(loading, 'advanced-camera-card-icon');
  const version = deepQuery(loading, 'span');
  assert(logo && version);
  return { loading, logo, version };
};

describe('AdvancedCameraCardLoading', () => {
  it('should show the version below the logo on the loading screen', async () => {
    const card = await mountCardWithLoadingScreen();
    const { logo, version } = getLoadingScreen(card);

    const cardBox = card.card.getBoundingClientRect();
    const logoBox = logo.getBoundingClientRect();
    const versionBox = version.getBoundingClientRect();

    expect(logoBox.top).toBeGreaterThanOrEqual(cardBox.top);
    expect(logoBox.height).toBeGreaterThan(0);
    expect(versionBox.top).toBeGreaterThanOrEqual(logoBox.bottom);
    expect(versionBox.bottom).toBeLessThanOrEqual(cardBox.bottom);
  });

  it('should fade out the loading screen when the card loads immediately', async () => {
    // This tests the Safari workaround in `loading.ts`, and should be removed
    // with it.
    const loading = new AdvancedCameraCardLoading();
    document.body.append(loading);
    onTestFinished(() => loading.remove());
    await loading.updateComplete;

    // Playwright's WebKit does not have the Safari bug, so cause the same
    // problem in every browser instead: no browser fades out an element that
    // was only just added to the page, unless something reads the element's
    // style first (i.e. the workaround).
    loading.loaded = true;
    await loading.updateComplete;

    expect(loading.getAnimations()).toHaveLength(1);
  });

  it('should not show the loading screen again when Home Assistant reconnects', async () => {
    const card = await mountCardWithLoadingScreen();
    await card.waitForSelector('advanced-camera-card-loading[loaded]');
    card.setConnected(false);
    await card.waitForRender(
      () => !deepQuery(card.card, 'advanced-camera-card-loading') || null,
      'the card without its loading screen',
    );

    card.setConnected(true);

    const loading = await card.waitForSelector('advanced-camera-card-loading[loaded]');
    expect(loading.getAnimations()).toHaveLength(0);
    expect(getComputedStyle(loading).opacity).toBe('0');
  });

  it('should show the logo until the loading screen has faded out', async () => {
    const card = await mountCardWithLoadingScreen();
    const { loading, logo } = getLoadingScreen(card);
    await card.waitForSelector('advanced-camera-card-loading[loaded]');

    expect(logo.checkVisibility({ opacityProperty: true })).toBe(true);

    await vi.waitFor(() => expect(getComputedStyle(loading).opacity).toBe('0'), {
      timeout: 5000,
    });
    expect(logo.checkVisibility({ opacityProperty: true })).toBe(false);
  });

  it('should rotate the logo until the loading screen has faded out and then stop', async () => {
    const card = await mountCardWithLoadingScreen();
    const { loading, logo } = getLoadingScreen(card);
    await card.waitForSelector('advanced-camera-card-loading[loaded]');
    const [fade] = loading.getAnimations();
    const [rotation] = logo.getAnimations();
    assert(fade && rotation?.effect);

    await fade.finished;

    expect(rotation.playState).toBe('running');
    expect(rotation.effect.getComputedTiming().endTime).toBeLessThan(Infinity);
  });
});
