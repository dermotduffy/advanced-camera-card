import { assert, describe, expect, it } from 'vitest';

import {
  createTestFrigateEvent,
  EVENT_TIME_NEWER,
  mountCardWithFrigate,
} from '../browser/fake-frigate';
import { clickThumbnail, getThumbnails, waitForThumbnails } from '../browser/test-utils';

const getTitle = (statusBar: HTMLElement): string | null =>
  statusBar.shadowRoot?.querySelector('.item.expand')?.textContent?.trim() ?? null;

describe('AdvancedCameraCardStatusBar', () => {
  it('should pop up when the media changes to another with the same title', async () => {
    // An event's title names its time and label, so two events of the same
    // moment share a title yet are different media.
    const { card } = await mountCardWithFrigate(
      [
        createTestFrigateEvent('first', EVENT_TIME_NEWER),
        createTestFrigateEvent('second', EVENT_TIME_NEWER),
      ],
      {
        view: { default: 'snapshot' },
        media_viewer: { controls: { thumbnails: { mode: 'below' } } },
        status_bar: { popup_seconds: 1 },
      },
    );
    await waitForThumbnails(card, 2);

    const statusBar = await card.waitForSelector<HTMLElement>(
      'advanced-camera-card-status-bar',
    );
    await card.waitForRender(
      () => (statusBar.hasAttribute('hide') ? true : null),
      'the status bar to hide',
    );
    const title = getTitle(statusBar);
    assert(title);

    await clickThumbnail(
      card,
      getThumbnails(card.card).findIndex(
        (thumbnail) => !thumbnail.classList.contains('slide-selected'),
      ),
    );

    await card.waitForRender(
      () => (statusBar.hasAttribute('hide') ? null : true),
      'the status bar to pop up',
    );
    expect(getTitle(statusBar)).toBe(title);
  });
});
