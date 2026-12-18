import { assert, describe, expect, it, onTestFinished } from 'vitest';

import type { AdvancedCameraCardDrawer } from '../../src/components/drawer';
import { deepQuery } from '../browser/dom';
import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../browser/fake-frigate';
import { MountedCardFactory } from '../browser/mounted-card';
import {
  CARD_INITIALIZED_MESSAGE,
  clickThumbnail,
  createGenericCameraHASS,
  createInitializedAutomation,
  createStillImageCardConfig,
  waitForThumbnails,
} from '../browser/test-utils';

describe('drawer', () => {
  it('should hide the thumbnail drawer when there are no thumbnails', async () => {
    const hass = createGenericCameraHASS();
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        live: {
          controls: {
            thumbnails: {
              mode: 'right',
            },
          },
        },
        automations: [createInitializedAutomation()],
      }),
      hass,
    );

    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    const drawer = await card.waitForSelector<AdvancedCameraCardDrawer>(
      'advanced-camera-card-drawer[location="right"]',
    );

    await card.waitForRender(
      () => (drawer.hasAttribute('empty') ? drawer : null),
      'the drawer to mark itself empty',
    );
    expect(drawer.empty).toBe(true);
  });

  it('should show the thumbnail drawer, with its thumbnails inset, when there are thumbnails', async () => {
    const { card } = await mountCardWithFrigate(
      [createTestFrigateEvent('event', EVENT_TIME_NEWER)],
      {
        view: { default: 'clips' },
        media_viewer: { controls: { thumbnails: { mode: 'right' } } },
      },
    );

    await waitForThumbnails(card, 1);
    await clickThumbnail(card.card, 0);

    const drawer = await card.waitForSelector<AdvancedCameraCardDrawer>(
      'advanced-camera-card-drawer[location="right"]',
    );
    await card.waitForRender(
      () => (drawer.hasAttribute('empty') ? null : drawer),
      'the drawer to hold a thumbnail',
    );

    const carousel = deepQuery<HTMLElement>(
      card.card,
      'advanced-camera-card-thumbnail-carousel[slot="right"]',
    );
    assert(carousel);
    const thumbnail = deepQuery<HTMLElement>(carousel, 'advanced-camera-card-thumbnail');
    assert(thumbnail);

    expect(
      thumbnail.getBoundingClientRect().left - carousel.getBoundingClientRect().left,
    ).toBe(5);
  });

  it('should not close the drawer on mouseleave when pinned', async () => {
    const hass = createGenericCameraHASS();
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        live: {
          controls: {
            thumbnails: {
              mode: 'left',
            },
          },
        },
        automations: [createInitializedAutomation()],
      }),
      hass,
    );

    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    const drawer = await card.waitForSelector<AdvancedCameraCardDrawer>(
      'advanced-camera-card-drawer[location="left"]',
    );

    drawer.open = true;
    drawer.pinned = true;
    await drawer.updateComplete;

    const sideDrawer = drawer.shadowRoot?.querySelector('side-drawer');
    assert(sideDrawer);

    sideDrawer.dispatchEvent(
      new MouseEvent('mouseleave', { clientX: -100, clientY: -100 }),
    );
    await drawer.updateComplete;

    expect(drawer.open).toBe(true);
  });

  it('should close the drawer on mouseleave when not pinned', async () => {
    const hass = createGenericCameraHASS();
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        live: {
          controls: {
            thumbnails: {
              mode: 'left',
            },
          },
        },
        automations: [createInitializedAutomation()],
      }),
      hass,
    );

    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    const drawer = await card.waitForSelector<AdvancedCameraCardDrawer>(
      'advanced-camera-card-drawer[location="left"]',
    );

    drawer.open = true;
    await drawer.updateComplete;

    const sideDrawer = drawer.shadowRoot?.querySelector('side-drawer');
    assert(sideDrawer);

    sideDrawer.dispatchEvent(
      new MouseEvent('mouseleave', { clientX: -100, clientY: -100 }),
    );
    await drawer.updateComplete;

    expect(drawer.open).toBe(false);
  });

  it('should close the drawer when unpinned and not hovered', async () => {
    const hass = createGenericCameraHASS();
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        live: {
          controls: {
            thumbnails: {
              mode: 'left',
            },
          },
        },
        automations: [createInitializedAutomation()],
      }),
      hass,
    );

    await card.console.waitForMessage(CARD_INITIALIZED_MESSAGE);

    const drawer = await card.waitForSelector<AdvancedCameraCardDrawer>(
      'advanced-camera-card-drawer[location="left"]',
    );

    drawer.open = true;
    drawer.pinned = true;
    await drawer.updateComplete;

    drawer.pinned = false;
    await drawer.updateComplete;

    expect(drawer.open).toBe(false);
  });

  it('should hide its control as soon as it is empty', async () => {
    const drawer = document.createElement('advanced-camera-card-drawer');
    const content = document.createElement('div');
    content.style.width = '10px';
    content.style.height = '10px';
    drawer.append(content);
    document.body.append(drawer);
    onTestFinished(() => drawer.remove());

    const getControlVisibility = (): string | null => {
      const control = drawer.shadowRoot?.querySelector('.control');
      return control ? getComputedStyle(control).visibility : null;
    };
    await expect.poll(getControlVisibility).toBe('visible');

    content.remove();
    await expect.poll(() => drawer.empty).toBe(true);
    await drawer.updateComplete;

    expect(getControlVisibility()).toBe('hidden');
  });
});
