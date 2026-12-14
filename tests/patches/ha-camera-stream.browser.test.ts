import { afterEach, assert, describe, expect, it } from 'vitest';

import '../../src/patches/ha-camera-stream';

import type { AdvancedCameraCardHaCameraStreamElement } from '../../src/patches/types';
import { setHACameraStreamTypes, stopHAPlayerStream } from '../browser/ha-element-stubs';
import { EventLedger } from '../browser/mounted-card';
import { getMediaLoadedDetails, waitThenMountElement } from '../browser/test-utils';
import { createStateEntity } from '../test-utils';

type PlayerTag =
  | 'advanced-camera-card-ha-hls-player'
  | 'advanced-camera-card-ha-web-rtc-player';

interface InnerPlayer<K extends PlayerTag> {
  player: HTMLElementTagNameMap[K];
  video: HTMLVideoElement;
}

// A camera stream with a visible WebRTC player and a hidden HLS one.
const mountCameraStream = (): Promise<AdvancedCameraCardHaCameraStreamElement> =>
  waitThenMountElement('advanced-camera-card-ha-camera-stream', (cameraStream) => {
    cameraStream.targetID = 'camera';
    cameraStream.stateObj = createStateEntity({ entity_id: 'camera.office' });
    setHACameraStreamTypes(cameraStream, ['web_rtc', 'hls']);
  });

const getInnerPlayer = async <K extends PlayerTag>(
  cameraStream: AdvancedCameraCardHaCameraStreamElement,
  tag: K,
): Promise<InnerPlayer<K>> => {
  const player = cameraStream.shadowRoot?.querySelector(tag);
  assert(player);
  await player.updateComplete;

  const video = player.shadowRoot?.querySelector('video');
  assert(video);
  return { player, video };
};

describe('advanced-camera-card-ha-camera-stream', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('should report loaded media again after Home Assistant restarts the visible stream in place', async () => {
    const cameraStream = await mountCameraStream();
    const events = new EventLedger(cameraStream, ['advanced-camera-card:media:loaded']);
    const visible = await getInnerPlayer(
      cameraStream,
      'advanced-camera-card-ha-web-rtc-player',
    );

    visible.video.dispatchEvent(new Event('loadeddata'));
    await cameraStream.updateComplete;
    const [first] = getMediaLoadedDetails(events);
    assert(first);

    stopHAPlayerStream(visible.player);
    expect(first.signal.aborted).toBe(true);

    visible.video.dispatchEvent(new Event('loadeddata'));
    await cameraStream.updateComplete;
    const loads = getMediaLoadedDetails(events);
    expect(loads).toHaveLength(2);
    expect(loads[1].signal.aborted).toBe(false);
  });

  it('should not report lost media when another stream stops', async () => {
    const cameraStream = await mountCameraStream();
    const events = new EventLedger(cameraStream, ['advanced-camera-card:media:loaded']);
    const visible = await getInnerPlayer(
      cameraStream,
      'advanced-camera-card-ha-web-rtc-player',
    );
    const hidden = await getInnerPlayer(
      cameraStream,
      'advanced-camera-card-ha-hls-player',
    );
    const hiddenEvents = new EventLedger(hidden.player, [
      'advanced-camera-card:media:loaded',
    ]);

    visible.video.dispatchEvent(new Event('loadeddata'));
    hidden.video.dispatchEvent(new Event('loadeddata'));
    await cameraStream.updateComplete;
    const [visibleLoad] = getMediaLoadedDetails(events);
    const [hiddenLoad] = getMediaLoadedDetails(hiddenEvents);
    assert(visibleLoad);
    assert(hiddenLoad);

    stopHAPlayerStream(hidden.player);
    await cameraStream.updateComplete;

    expect(hiddenLoad.signal.aborted).toBe(true);
    expect(visibleLoad.signal.aborted).toBe(false);
    expect(getMediaLoadedDetails(events)).toHaveLength(1);
  });
});
