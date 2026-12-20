import { afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { dispatchLiveErrorEvent } from '../../../src/components-lib/live/utils/dispatch-live-error';
import { MEDIA_LOADING_TIMEOUT_SECONDS } from '../../../src/components-lib/media-load-watchdog-controller';
import type { AdvancedCameraCardLiveProvider } from '../../../src/components/live/provider';
import type { VideoRTC } from '../../../src/components/live/providers/go2rtc/video-rtc';
import type { RawAdvancedCameraCardConfig } from '../../../src/config/types';
import { localize } from '../../../src/localize/localize';
import { Timer } from '../../../src/utils/timer';
import { deepQuery, deepQueryAll, waitForFrame } from '../../browser/dom';
import { createFakeGo2RTCCameraConfig, useFakeGo2RTC } from '../../browser/fake-go2rtc';
import { createFixtureURL, SNAPSHOT_FIXTURE_FILENAME } from '../../browser/fixtures';
import { setHACameraStreamTypes } from '../../browser/ha-element-stubs';
import { MountedCardFactory, type MountedCard } from '../../browser/mounted-card';
import {
  CAMERA_ENTITY,
  createGenericCameraHASS,
  getStatusBarItem,
} from '../../browser/test-utils';

useFakeGo2RTC();

const PLAYER_SELECTOR = 'advanced-camera-card-live-go2rtc-player';

/**
 * Create a portrait (taller than wide) video stream of a solid color that
 * changes every 50 ms until the test ends.
 */
const createVideoStream = (): MediaStream => {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const context = canvas.getContext('2d');
  assert(context);

  let frame = 0;
  const timer = new Timer();
  timer.startRepeated(0.05, () => {
    context.fillStyle = `hsl(${(frame++ * 11) % 360} 80% 50%)`;
    context.fillRect(0, 0, canvas.width, canvas.height);
  });
  const stream = canvas.captureStream();
  onTestFinished(() => {
    timer.stop();
    stream.getTracks().forEach((track) => track.stop());
  });
  return stream;
};

const getPlayers = (provider: HTMLElement): VideoRTC[] =>
  deepQueryAll<VideoRTC>(provider, PLAYER_SELECTOR);

const isVisible = (player: VideoRTC): boolean =>
  player.isConnected && !!player.video?.offsetHeight;

const getLoadingIndicator = (provider: HTMLElement): Element | null =>
  deepQuery(provider, `[title="${localize('error.awaiting_live')}"]`) ?? null;

const getMediaIssue = (card: MountedCard): Element | null =>
  getStatusBarItem(card.card, localize('issues.media_unavailable.heading'));

const play = (player: VideoRTC): void => {
  assert(player.video);
  player.video.srcObject = createVideoStream();
};

interface PlayingCard {
  card: MountedCard;
  provider: AdvancedCameraCardLiveProvider;
  player: VideoRTC;
}

// Mount a card that plays a portrait stream on a camera with a substream.
const mountPlayingCard = async (): Promise<PlayingCard> => {
  const camera = {
    live_provider: 'go2rtc' as const,
    proxy: { live: false },
  };

  // Avoid stream transitions MSE->WebRTC by only allowing WebRTC.
  const go2rtc = { url: 'http://localhost:1984', modes: ['webrtc' as const] };
  const card = await MountedCardFactory.createFromSource(
    {
      type: 'custom:advanced-camera-card',
      cameras: [
        {
          ...camera,
          id: 'sd',
          go2rtc: { ...go2rtc, stream: 'sd' },
          dependencies: { cameras: ['hd'] },
        },
        {
          ...camera,
          id: 'hd',
          go2rtc: { ...go2rtc, stream: 'hd' },
          capabilities: { disable_except: ['substream'] },
        },
      ],
      menu: { style: 'overlay' },
      performance: { features: { card_loading_indicator: false } },
    },
    createGenericCameraHASS(),
  );

  const provider = await card.waitForSelector<AdvancedCameraCardLiveProvider>(
    'advanced-camera-card-live-provider',
  );
  const player = await card.waitForSelector<VideoRTC>(PLAYER_SELECTOR);
  play(player);

  // The provider keeps a 16:9 frame until media sizes it, so a frame taller
  // than it is wide shows that the stream has sized the provider.
  await card.waitForRender(
    () => provider.offsetHeight > provider.offsetWidth || null,
    'the stream sizing the provider',
  );
  return { card, provider, player };
};

// Switch to the substream, and return the player that loads it.
const switchToSubstream = async ({
  card,
  provider,
  player,
}: PlayingCard): Promise<VideoRTC> => {
  await card.clickControlWithoutPointer('Substream(s)');
  return await card.waitForRender(
    () => getPlayers(provider).find((other) => other !== player) ?? null,
    'the player of the next stream',
  );
};

describe('should keep playing the current stream during a substream transition', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should show a loading indicator over the current stream while the next stream loads', async () => {
    const playing = await mountPlayingCard();
    const { provider, player } = playing;
    assert(player.video);
    const height = provider.offsetHeight;
    const nextPlayer = await switchToSubstream(playing);
    const startTime = player.video.currentTime;

    for (let i = 0; i < 20; i++) {
      expect(isVisible(player)).toBe(true);
      expect(isVisible(nextPlayer)).toBe(false);
      expect(getLoadingIndicator(provider)).not.toBeNull();
      expect(provider.offsetHeight).toBe(height);
      await waitForFrame();
    }
    await expect.poll(() => player.video?.currentTime).toBeGreaterThan(startTime);
  });

  it('should replace the current stream once the next stream loads', async () => {
    const playing = await mountPlayingCard();
    const { card, provider, player } = playing;
    const height = provider.offsetHeight;
    const nextPlayer = await switchToSubstream(playing);

    play(nextPlayer);

    await card.waitForRender(
      () => !player.isConnected || null,
      'the current player being removed',
    );
    expect(isVisible(nextPlayer)).toBe(true);
    expect(getLoadingIndicator(provider)).toBeNull();
    expect(provider.offsetHeight).toBe(height);
  });

  it('should pause the visible player', async () => {
    const playing = await mountPlayingCard();
    const { card, provider, player } = playing;
    const nextPlayer = await switchToSubstream(playing);
    assert(player.video && nextPlayer.video);

    await (await provider.getMediaPlayerController())?.playback?.pause();
    expect(player.video.paused).toBe(true);

    play(nextPlayer);
    await card.waitForRender(
      () => !player.isConnected || null,
      'the current player being removed',
    );
    await expect.poll(() => nextPlayer.video?.paused).toBe(false);

    await (await provider.getMediaPlayerController())?.playback?.pause();
    expect(nextPlayer.video.paused).toBe(true);
  });

  it('should unmute the next stream once it loads when the current stream is unmuted', async () => {
    const playing = await mountPlayingCard();
    const { card, provider, player } = playing;
    const nextPlayer = await switchToSubstream(playing);
    assert(player.video && nextPlayer.video);

    await (await provider.getMediaPlayerController())?.unmute();
    expect(player.video.muted).toBe(false);
    expect(nextPlayer.video.muted).toBe(true);

    play(nextPlayer);
    await card.waitForRender(
      () => !player.isConnected || null,
      'the current player being removed',
    );
    await expect.poll(() => nextPlayer.video?.muted).toBe(false);
  });

  it('should keep the current player when switching back before the next stream loads', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const playing = await mountPlayingCard();
    const { card, provider, player } = playing;
    const nextPlayer = await switchToSubstream(playing);

    await card.clickControlWithoutPointer('Substream(s)');

    await card.waitForRender(
      () => !nextPlayer.isConnected || null,
      'the next player being removed',
    );
    expect(getPlayers(provider)).toEqual([player]);
    expect(isVisible(player)).toBe(true);
    expect(getLoadingIndicator(provider)).toBeNull();

    await card.advanceSeconds(MEDIA_LOADING_TIMEOUT_SECONDS);
    expect(getMediaIssue(card)).toBeNull();
    expect(isVisible(player)).toBe(true);
  });

  it('should remove the current stream when the next stream reports an error', async () => {
    const playing = await mountPlayingCard();
    const { card, player } = playing;
    const nextPlayer = await switchToSubstream(playing);

    dispatchLiveErrorEvent(nextPlayer);

    await card.waitForRender(
      () => !player.isConnected || null,
      'the current player being removed',
    );
    expect(isVisible(nextPlayer)).toBe(true);
  });

  it('should avoid masking failure by removing the current stream when the next stream does not load', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const playing = await mountPlayingCard();
    const { card, player } = playing;
    await switchToSubstream(playing);
    expect(isVisible(player)).toBe(true);

    await card.advanceSeconds(MEDIA_LOADING_TIMEOUT_SECONDS);

    await card.waitForRender(
      () => !player.isConnected || null,
      'the current player being removed',
    );
    expect(getMediaIssue(card)).not.toBeNull();
  });

  it('should ignore an error from the current player', async () => {
    const playing = await mountPlayingCard();
    const { provider, player } = playing;
    const nextPlayer = await switchToSubstream(playing);

    dispatchLiveErrorEvent(player);
    await Promise.all([provider, playing.card].map((element) => element.updateComplete));

    expect(isVisible(player)).toBe(true);
    expect(isVisible(nextPlayer)).toBe(false);
    expect(getLoadingIndicator(provider)).not.toBeNull();
  });

  it('should ignore a load from the current player', async () => {
    const playing = await mountPlayingCard();
    const { provider, player } = playing;
    assert(player.video);
    await switchToSubstream(playing);

    // The current player reports a load whenever its video loads (e.g. after a
    // reconnect). To force a report for testing purposes, give it a new stream
    // and wait for it to load.
    const loaded = new Promise((resolve) =>
      player.video?.addEventListener('loadeddata', resolve, { once: true }),
    );
    play(player);
    await loaded;
    await Promise.all([provider, playing.card].map((element) => element.updateComplete));

    expect(getPlayers(provider)).toHaveLength(2);
    expect(getLoadingIndicator(provider)).not.toBeNull();
  });
});

// An image or video can have a size before it has a picture to show.
const isMediaShown = (provider: HTMLElement): boolean =>
  deepQueryAll<HTMLImageElement | HTMLVideoElement>(provider, 'img, video').some(
    (media) =>
      !!media.offsetHeight &&
      (media instanceof HTMLImageElement
        ? media.complete && !!media.naturalWidth
        : media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA),
  );

describe('should never go blank during a substream transition', () => {
  const mountStreams = async (
    sd: RawAdvancedCameraCardConfig,
    hd: RawAdvancedCameraCardConfig,
  ): Promise<{ card: MountedCard; provider: AdvancedCameraCardLiveProvider }> => {
    const card = await MountedCardFactory.createFromSource(
      {
        type: 'custom:advanced-camera-card',
        cameras: [
          { ...sd, id: 'sd', dependencies: { cameras: ['hd'] } },
          { ...hd, id: 'hd', capabilities: { disable_except: ['substream'] } },
        ],
        menu: { style: 'overlay' },
        performance: { features: { card_loading_indicator: false } },
      },
      createGenericCameraHASS({ cameras: ['camera.office_hd'] }),
    );
    const provider = await card.waitForSelector<AdvancedCameraCardLiveProvider>(
      'advanced-camera-card-live-provider',
    );
    return { card, provider };
  };

  // Switch streams, and count the frames without a visible stream until the next
  // stream loads.
  const countBlankFrames = async (
    card: MountedCard,
    provider: AdvancedCameraCardLiveProvider,
    loadNext?: () => Promise<void>,
  ): Promise<number> => {
    const loaded = card.events.waitForNext('advanced-camera-card:media:loaded');
    let blankFrames = 0;
    let isDone = false;
    const count = async (): Promise<void> => {
      while (!isDone) {
        await waitForFrame();
        blankFrames += isMediaShown(provider) ? 0 : 1;
      }
    };
    const counting = count();
    await card.clickControlWithoutPointer('Substream(s)');
    await loadNext?.();
    await loaded;
    await waitForFrame();
    isDone = true;
    await counting;
    return blankFrames;
  };

  it('should keep a stream visible when switching between go2rtc-experimental streams', async () => {
    const { card, provider } = await mountStreams(
      {
        live_provider: 'go2rtc-experimental',
        ...createFakeGo2RTCCameraConfig('sd'),
      },
      {
        live_provider: 'go2rtc-experimental',
        ...createFakeGo2RTCCameraConfig('hd'),
      },
    );
    await card.events.waitForFirst('advanced-camera-card:media:loaded');
    await card.waitForRender(() => isMediaShown(provider) || null, 'the first stream');

    expect(await countBlankFrames(card, provider)).toBe(0);
  });

  it('should keep a stream visible when switching between ha streams', async () => {
    const { card, provider } = await mountStreams(
      { live_provider: 'ha', camera_entity: CAMERA_ENTITY },
      { live_provider: 'ha', camera_entity: 'camera.office_hd' },
    );

    const playStream = async (count: number): Promise<void> => {
      const cameraStream = await card.waitForRender(
        () =>
          deepQueryAll(provider, 'advanced-camera-card-ha-camera-stream')[count - 1] ??
          null,
        `camera stream ${count}`,
      );
      setHACameraStreamTypes(cameraStream, ['hls']);
      const video = await card.waitForRender(
        () => deepQuery<HTMLVideoElement>(cameraStream, 'video') ?? null,
        'the video of the stream',
      );
      video.srcObject = createVideoStream();
    };
    await playStream(1);
    await card.events.waitForFirst('advanced-camera-card:media:loaded');

    expect(await countBlankFrames(card, provider, () => playStream(2))).toBe(0);
  });

  it('should keep a stream visible when switching between streams of different providers', async () => {
    const { card, provider } = await mountStreams(
      {
        live_provider: 'go2rtc-experimental',
        ...createFakeGo2RTCCameraConfig('sd'),
      },
      {
        live_provider: 'image',
        camera_entity: CAMERA_ENTITY,
        image: {
          mode: 'url',
          url: createFixtureURL(SNAPSHOT_FIXTURE_FILENAME),
          refresh_seconds: 0,
        },
      },
    );
    await card.events.waitForFirst('advanced-camera-card:media:loaded');
    await card.waitForRender(() => isMediaShown(provider) || null, 'the first stream');

    expect(await countBlankFrames(card, provider)).toBe(0);
    expect(await countBlankFrames(card, provider)).toBe(0);
  });
});
