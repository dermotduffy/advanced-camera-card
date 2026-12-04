import { assert, describe, expect, it } from 'vitest';

import { QueryType, type EventQuery } from '../../../src/camera-manager/types';
import { createOpeningOrder } from '../../../src/ha/browse-media/opening-order';
import { QuerySource, type Limited } from '../../../src/query-source';
import { createRichBrowseMedia } from '../../test-utils';

const createQuery = (query?: Partial<Limited<EventQuery>>): Limited<EventQuery> => ({
  source: QuerySource.Camera,
  type: QueryType.Event,
  cameraIDs: new Set(['camera-1']),
  ...query,
});

const createMedia = (startTime?: Date, id?: string) =>
  createRichBrowseMedia({
    ...(id && { media_content_id: id }),
    _metadata: { cameraID: 'camera-1', ...(startTime && { startTime }) },
  });

describe('createOpeningOrder', () => {
  it('should return null without a limit', () => {
    expect(createOpeningOrder(createQuery())).toBeNull();
  });

  it('should open folders newest first by their start time', () => {
    const openingOrder = createOpeningOrder(createQuery({ limit: 10 }));
    assert(openingOrder);

    expect(openingOrder.order).toBe('newest-first');
    expect(openingOrder.getStartTime(createMedia(new Date('2026-11-28')))).toEqual(
      new Date('2026-11-28'),
    );
    expect(openingOrder.getStartTime(createMedia())).toBeNull();
  });

  it('should date folders with the given start time getter', () => {
    const openingOrder = createOpeningOrder(
      createQuery({ limit: 10 }),
      () => new Date('2026-11-01'),
    );
    assert(openingOrder);

    expect(openingOrder.getStartTime(createMedia(new Date('2026-11-28')))).toEqual(
      new Date('2026-11-01'),
    );
  });

  it('should open folders oldest first for a query ordered oldest first', () => {
    const openingOrder = createOpeningOrder(
      createQuery({ limit: 10, order: 'oldest-first' }),
    );
    assert(openingOrder);

    expect(openingOrder.order).toBe('oldest-first');
  });

  it('should stop opening only once `limit` results are countable', () => {
    const openingOrder = createOpeningOrder(createQuery({ limit: 2 }));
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

  it('should count an image and a movie from the same second as one', () => {
    const openingOrder = createOpeningOrder(createQuery({ limit: 2 }));
    assert(openingOrder);

    const startTime = new Date('2026-11-28T13:00:00');
    expect(
      openingOrder.canStopOpening(
        [createMedia(startTime, 'image'), createMedia(startTime, 'movie')],
        () => true,
      ),
    ).toBe(false);
  });

  it('should count unique media', () => {
    const openingOrder = createOpeningOrder(createQuery({ limit: 2 }));
    assert(openingOrder);

    const media = createMedia(new Date('2026-11-28T13:00:00'), 'media');
    expect(openingOrder.canStopOpening([media, media], () => true)).toBe(false);
  });
});
