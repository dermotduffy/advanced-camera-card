import { assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AdvancedCameraCardDrawer } from '../../src/components/drawer';
import { MountedCardFactory } from '../browser/mounted-card';
import {
  CARD_INITIALIZED_MESSAGE,
  createGenericCameraHASS,
  createInitializedAutomation,
  createStillImageCardConfig,
} from '../browser/test-utils';

describe('drawer', () => {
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

  it('should close on a tap outside on a device without hover', async () => {
    const matchMedia = vi
      .spyOn(window, 'matchMedia')
      .mockReturnValue({ matches: false } as MediaQueryList);
    onTestFinished(() => matchMedia.mockRestore());

    const drawer = document.createElement('advanced-camera-card-drawer');
    document.body.append(drawer);
    onTestFinished(() => drawer.remove());

    drawer.open = true;
    await drawer.updateComplete;

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    expect(drawer.open).toBe(false);
  });
});
