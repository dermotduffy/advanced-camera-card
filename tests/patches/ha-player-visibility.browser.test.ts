import { afterEach, describe, expect, it, vi } from 'vitest';

import '../../src/patches/ha-hls-player';
import '../../src/patches/ha-web-rtc-player';

import { sharedDocumentVisibility } from '../../src/utils/document-visibility';
import { setHAPlayerVisibilityHandler } from '../browser/ha-element-stubs';
import { waitThenMountElement } from '../browser/test-utils';
import { setVisibilityStateAndDispatch } from '../test-utils';
import {
  createPromiseWithResolvers,
  type PromiseWithResolvers,
} from '../utils/test-utils';

type PlayerTag =
  | 'advanced-camera-card-ha-hls-player'
  | 'advanced-camera-card-ha-web-rtc-player';

const PLAYERS: [string, PlayerTag][] = [
  ['WebRTC', 'advanced-camera-card-ha-web-rtc-player'],
  ['HLS', 'advanced-camera-card-ha-hls-player'],
];

const mount = async (
  tag: PlayerTag,
): Promise<{ player: HTMLElement; handler: () => void }> => {
  const handler = vi.fn();
  const player = await waitThenMountElement(tag, (element) =>
    setHAPlayerVisibilityHandler(element, handler),
  );
  return { player, handler };
};

const fullscreenRequests: PromiseWithResolvers[] = [];

const startFullscreenRequest = (): PromiseWithResolvers => {
  const request = createPromiseWithResolvers();
  sharedDocumentVisibility.trackFullscreenRequest(request.promise);
  fullscreenRequests.push(request);
  return request;
};

describe.each(PLAYERS)('%s player visibility', (_, tag) => {
  afterEach(async () => {
    document.body.replaceChildren();
    vi.restoreAllMocks();

    // Every test uses `sharedDocumentVisibility`, which counts the page as
    // visible until each fullscreen request settles.
    const requests = fullscreenRequests.splice(0);
    requests.forEach((request) => request.resolve());
    await Promise.all(requests.map((request) => request.promise));
  });

  it('should keep streaming while the page is hidden on its way into fullscreen', async () => {
    const { handler } = await mount(tag);

    const request = startFullscreenRequest();
    setVisibilityStateAndDispatch('hidden');
    setVisibilityStateAndDispatch('visible');
    request.resolve();
    await request.promise;

    expect(handler).not.toHaveBeenCalled();
  });

  it('should stop and start the stream when the page is hidden and shown', async () => {
    const { handler } = await mount(tag);

    setVisibilityStateAndDispatch('hidden');
    expect(handler).toHaveBeenCalledTimes(1);

    setVisibilityStateAndDispatch('visible');
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('should not follow the page once disconnected', async () => {
    const { player, handler } = await mount(tag);
    player.remove();

    setVisibilityStateAndDispatch('hidden');
    setVisibilityStateAndDispatch('visible');

    expect(handler).not.toHaveBeenCalled();
  });

  it('should stop the stream once a fullscreen request ends with the page still hidden', async () => {
    const { handler } = await mount(tag);

    const request = startFullscreenRequest();
    setVisibilityStateAndDispatch('hidden');
    expect(handler).not.toHaveBeenCalled();

    // E.g. the request was refused, or timed out, while the page stayed hidden.
    request.resolve();
    await request.promise;
    expect(handler).toHaveBeenCalledTimes(1);

    setVisibilityStateAndDispatch('visible');
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('should follow the page once per change after a reconnect', async () => {
    const { player, handler } = await mount(tag);
    player.remove();
    document.body.append(player);

    setVisibilityStateAndDispatch('hidden');
    expect(handler).toHaveBeenCalledTimes(1);
    setVisibilityStateAndDispatch('visible');
    expect(handler).toHaveBeenCalledTimes(2);
  });
});
