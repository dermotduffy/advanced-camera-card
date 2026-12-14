import { afterEach, assert, describe, expect, it } from 'vitest';

import '../../src/patches/ha-web-rtc-player';

import { stopHAPlayerStream } from '../browser/ha-element-stubs';
import { EventLedger } from '../browser/mounted-card';
import { getMediaLoadedDetails, waitThenMountElement } from '../browser/test-utils';

describe('advanced-camera-card-ha-web-rtc-player', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('should report loaded media again after Home Assistant restarts the stream in place', async () => {
    const player = await waitThenMountElement(
      'advanced-camera-card-ha-web-rtc-player',
      (element) => {
        element.targetID = 'camera';
      },
    );
    const events = new EventLedger(player, ['advanced-camera-card:media:loaded']);
    const video = player.shadowRoot?.querySelector('video');
    assert(video);

    const media = new MediaStream();
    video.srcObject = media;
    video.dispatchEvent(new Event('loadeddata'));
    const [first] = getMediaLoadedDetails(events);
    assert(first);

    // A listener on the signal (e.g. a preserved frame) reads the media as it
    // is retired.
    let mediaWhenRetired: MediaProvider | null = null;
    first.signal.addEventListener('abort', () => {
      mediaWhenRetired = video.srcObject;
    });

    stopHAPlayerStream(player);
    expect(first.signal.aborted).toBe(true);
    expect(mediaWhenRetired).toBe(media);
    expect(video.srcObject).toBeNull();

    video.dispatchEvent(new Event('loadeddata'));
    const loads = getMediaLoadedDetails(events);
    expect(loads).toHaveLength(2);
    expect(loads[1].signal.aborted).toBe(false);
  });
});
