import { assert, describe, expect, it } from 'vitest';

import { deepQuery } from '../../browser/dom';
import { MountedCardFactory } from '../../browser/mounted-card';
import {
  CAMERA_ENTITY,
  createGenericCameraHASS,
  createInitializedAutomation,
  createPictureCameraConfigs,
  createStillImageCardConfig,
  reconnectCard,
  RESIZE_LOOP_CONSOLE_ERROR,
  waitForCameraPicture,
} from '../../browser/test-utils';

const OTHER_CAMERA_ENTITY = 'camera.garden';

describe('AdvancedCameraCardLiveCarousel', () => {
  it('should cap its own height to fit the media it shows', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig(),
      createGenericCameraHASS(),
    );
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    const carousel = deepQuery<HTMLElement>(
      card.card,
      'advanced-camera-card-live-carousel',
    );
    assert(carousel);

    await card.waitForRender(
      () => carousel.style.maxHeight || null,
      'the carousel capping its own height',
    );

    // Outside a grid the carousel fills the card, so the cap is what gives the
    // card the height of its media rather than of whatever contains it.
    // Computed: the inline cap is a var() with the pixel height as fallback.
    expect(parseFloat(getComputedStyle(carousel).maxHeight)).toBe(
      carousel.getBoundingClientRect().height,
    );
  });

  it('should persist camera and allow change when the user returns to the dashboard tab', async () => {
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: createPictureCameraConfigs([CAMERA_ENTITY, OTHER_CAMERA_ENTITY]),
        automations: [createInitializedAutomation()],
      }),
      createGenericCameraHASS({ cameras: [OTHER_CAMERA_ENTITY] }),
      { toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR] },
    );
    await waitForCameraPicture(card, CAMERA_ENTITY);
    await card.clickNextPreviousControl('right');
    await waitForCameraPicture(card, OTHER_CAMERA_ENTITY);

    await reconnectCard(card);

    await waitForCameraPicture(card, OTHER_CAMERA_ENTITY);
    await card.clickNextPreviousControl('left');
    await waitForCameraPicture(card, CAMERA_ENTITY);
  });

  it('should persist substream and allow turning it off when the user returns to the dashboard tab', async () => {
    const [camera, substream] = createPictureCameraConfigs([
      CAMERA_ENTITY,
      OTHER_CAMERA_ENTITY,
    ]);
    const card = await MountedCardFactory.createFromSource(
      createStillImageCardConfig({
        cameras: [
          { ...camera, dependencies: { cameras: [OTHER_CAMERA_ENTITY] } },
          { ...substream, capabilities: { disable_except: ['substream'] } },
        ],
        menu: { style: 'outside' },
        automations: [createInitializedAutomation()],
      }),
      createGenericCameraHASS({ cameras: [OTHER_CAMERA_ENTITY] }),
      { toleratedConsoleErrors: [RESIZE_LOOP_CONSOLE_ERROR] },
    );
    await waitForCameraPicture(card, CAMERA_ENTITY);
    await card.clickControlWithoutPointer('Substream(s)');
    await waitForCameraPicture(card, OTHER_CAMERA_ENTITY);

    await reconnectCard(card);

    await waitForCameraPicture(card, OTHER_CAMERA_ENTITY);
    await card.clickControlWithoutPointer('Substream(s)');
    await waitForCameraPicture(card, CAMERA_ENTITY);
  });
});
