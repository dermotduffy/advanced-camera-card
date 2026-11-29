import { assert, describe, expect, it } from 'vitest';

import { createNewestFirstOpeningOrder } from '../../../src/camera-manager/browse-media/opening-order';
import { createRichBrowseMedia } from '../../test-utils';

const createMedia = (startTime?: Date, id?: string) =>
  createRichBrowseMedia({
    ...(id && { media_content_id: id }),
    _metadata: { cameraID: 'camera-1', ...(startTime && { startTime }) },
  });

describe('createNewestFirstOpeningOrder', () => {
  it('should return null without a limit', () => {
    expect(createNewestFirstOpeningOrder()).toBeNull();
  });

  it('should open folders newest first by their start time', () => {
    const openingOrder = createNewestFirstOpeningOrder(10);
    assert(openingOrder);

    expect(openingOrder.direction).toBe('newest-first');
    expect(openingOrder.getStartTime(createMedia(new Date('2026-11-28')))).toEqual(
      new Date('2026-11-28'),
    );
    expect(openingOrder.getStartTime(createMedia())).toBeNull();
  });

  it('should stop opening only once `limit` results are countable', () => {
    const openingOrder = createNewestFirstOpeningOrder(2);
    assert(openingOrder);

    const boundary = new Date('2026-11-28T12:00:00');
    const isCountable = (startTime: Date | null) => !!startTime && startTime >= boundary;

    const newer = createMedia(new Date('2026-11-28T13:00:00'), 'newer');
    const newest = createMedia(new Date('2026-11-28T14:00:00'), 'newest');
    const older = createMedia(new Date('2026-11-28T11:00:00'), 'older');
    const undated = createMedia(undefined, 'undated');

    expect(openingOrder.canStopOpening([newer, older, undated], isCountable)).toBe(
      false,
    );
    expect(openingOrder.canStopOpening([newer, newest, older], isCountable)).toBe(true);
  });

  it('should count unique media', () => {
    const openingOrder = createNewestFirstOpeningOrder(2);
    assert(openingOrder);

    const media = createMedia(new Date('2026-11-28T13:00:00'), 'media');
    expect(openingOrder.canStopOpening([media, media], () => true)).toBe(false);
  });
});
