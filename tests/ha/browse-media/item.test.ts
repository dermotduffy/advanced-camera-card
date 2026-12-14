import { format } from 'date-fns';
import { describe, expect, it } from 'vitest';

import {
  BrowseMediaEventViewMedia,
  BrowseMediaViewFolder,
  getBrowseMediaSortKey,
} from '../../../src/ha/browse-media/item';
import { ViewMediaType } from '../../../src/view/item';
import {
  createBrowseMedia,
  createFolder,
  createRichBrowseMedia,
  stubDateTimeLocale,
} from '../../test-utils';

describe('getBrowseMediaSortKey', () => {
  const startTime = new Date('2025-05-05T07:46:00Z');

  it('should use the view media ID for media with a camera and start time', () => {
    const browseMedia = createRichBrowseMedia({
      media_content_id: 'media_content_id',
      _metadata: { startTime, cameraID: 'camera.office' },
    });

    expect(getBrowseMediaSortKey(browseMedia)).toEqual({
      startTime,
      isFolder: false,
      id: new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia).getID(),
    });
    expect(getBrowseMediaSortKey(browseMedia).id).not.toBe('media_content_id');
  });

  it('should use the content ID for media without a camera', () => {
    expect(
      getBrowseMediaSortKey(
        createRichBrowseMedia({
          media_content_id: 'media_content_id',
          _metadata: { startTime },
        }),
      ),
    ).toEqual({ startTime, isFolder: false, id: 'media_content_id' });
  });

  it('should use the content ID for media without a start time', () => {
    expect(
      getBrowseMediaSortKey(
        createRichBrowseMedia({
          media_content_id: 'media_content_id',
          _metadata: { cameraID: 'camera.office' },
        }),
      ),
    ).toEqual({ startTime: null, isFolder: false, id: 'media_content_id' });
  });

  it('should use the content ID for a folder', () => {
    const browseMedia = createRichBrowseMedia({
      media_content_id: 'media_content_id',
      can_expand: true,
      _metadata: { startTime, cameraID: 'camera.office' },
    });

    expect(getBrowseMediaSortKey(browseMedia)).toEqual({
      startTime,
      isFolder: true,
      id: new BrowseMediaViewFolder(createFolder(), [], browseMedia).getID(),
    });
    expect(getBrowseMediaSortKey(browseMedia).id).toBe('media_content_id');
  });
});

describe('BrowseMediaEventViewMedia', () => {
  describe('should set cameraID', () => {
    it('should set cameraID from the metadata', () => {
      const browseMedia = createRichBrowseMedia({
        media_content_id: 'media_content_id',
        _metadata: {
          startTime: new Date('2025-05-05T07:46:00Z'),
          endTime: new Date('2025-05-05T07:48:00Z'),
          cameraID: 'camera.office',
        },
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
      expect(viewMedia.getCameraID()).toBe('camera.office');
    });

    it('should set cameraID from the options', () => {
      const browseMedia = createRichBrowseMedia({
        media_content_id: 'media_content_id',
        _metadata: {
          startTime: new Date('2025-05-05T07:46:00Z'),
          endTime: new Date('2025-05-05T07:48:00Z'),
          cameraID: 'camera.office',
        },
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia, {
        cameraID: 'camera.kitchen',
      });
      expect(viewMedia.getCameraID()).toBe('camera.kitchen');
    });
  });

  describe('should set ID', () => {
    it('should set id from metadata', () => {
      const startTime = new Date('2025-05-05T07:46:00Z');
      const browseMedia = createRichBrowseMedia({
        media_content_id: 'media_content_id',
        _metadata: {
          startTime,
          endTime: new Date('2025-05-05T07:48:00Z'),
          cameraID: 'camera.office',
        },
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);

      // The ID is formatted using local time, so we use format() to generate expected value
      const expectedId = `camera.office/${format(startTime, 'yyyy-MM-dd HH:mm:ss')}`;
      expect(viewMedia.getID()).toBe(expectedId);
    });

    it('should set id from media_content_id from the options', () => {
      const browseMedia = createBrowseMedia({
        media_content_id: 'media_content_id',
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia, {
        cameraID: 'camera.kitchen',
      });
      expect(viewMedia.getID()).toBe('media_content_id');
    });
  });

  describe('should get start and end time', () => {
    it('should get start and end time from metadata', () => {
      const browseMedia = createRichBrowseMedia({
        media_content_id: 'media_content_id',
        _metadata: {
          startTime: new Date('2025-05-05T07:46:00Z'),
          endTime: new Date('2025-05-05T07:48:00Z'),
          cameraID: 'camera.office',
        },
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
      expect(viewMedia.getStartTime()).toEqual(new Date('2025-05-05T07:46:00Z'));
      expect(viewMedia.getEndTime()).toEqual(new Date('2025-05-05T07:48:00Z'));
    });

    it('should return null start and end time without metadata', () => {
      const browseMedia = createBrowseMedia({
        media_content_id: 'media_content_id',
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
      expect(viewMedia.getStartTime()).toBeNull();
      expect(viewMedia.getEndTime()).toBeNull();
    });
  });

  it('should get content ID', () => {
    const browseMedia = createBrowseMedia({
      media_content_id: 'media_content_id',
    });

    const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
    expect(viewMedia.getContentID()).toEqual('media_content_id');
  });

  describe('should get title', () => {
    it('should get title from metadata start time', () => {
      stubDateTimeLocale({ language: 'es', time_format: '24' });
      const browseMedia = createRichBrowseMedia({
        _metadata: {
          // In the browser's time zone.
          startTime: new Date('2025-05-05T07:46:00'),
          endTime: new Date('2025-05-05T07:48:00'),
          cameraID: 'camera.office',
        },
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);

      expect(viewMedia.getTitle()).toBe('5 may 2025, 07:46');
    });

    it('should get title without metadata', () => {
      const browseMedia = createBrowseMedia({
        title: 'Test Title',
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
      expect(viewMedia.getTitle()).toEqual('Test Title');
    });
  });

  it('should get thumbnail', () => {
    const browseMedia = createRichBrowseMedia({
      thumbnail: 'thumbnail.jpg',
    });

    const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
    expect(viewMedia.getThumbnail()).toEqual('thumbnail.jpg');
  });

  it('should prefer the thumbnail from metadata', () => {
    const browseMedia = createRichBrowseMedia({
      thumbnail: 'thumbnail.jpg',
      _metadata: {
        thumbnailOverride: 'media-source://media_source/local/folder/clip.jpg',
      },
    });

    const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
    expect(viewMedia.getThumbnail()).toEqual(
      'media-source://media_source/local/folder/clip.jpg',
    );
  });

  describe('should get what', () => {
    it('should get what from metadata', () => {
      const browseMedia = createRichBrowseMedia({
        _metadata: {
          startTime: new Date('2025-05-05T07:46:00Z'),
          endTime: new Date('2025-05-05T07:48:00Z'),
          cameraID: 'camera.office',
          what: ['car'],
        },
      });

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
      expect(viewMedia.getWhat()).toEqual(['car']);
    });

    it('should return null without metadata', () => {
      const browseMedia = createBrowseMedia();

      const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
      expect(viewMedia.getWhat()).toBeNull();
    });
  });

  it('should return null for score', () => {
    const browseMedia = createBrowseMedia();
    const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
    expect(viewMedia.getScore()).toBeNull();
  });

  it('should return null for tags', () => {
    const browseMedia = createBrowseMedia();
    const viewMedia = new BrowseMediaEventViewMedia(ViewMediaType.Clip, browseMedia);
    expect(viewMedia.getTags()).toBeNull();
  });

  describe('should set icon', () => {
    it('should set icon from known  media class', () => {
      const browseMedia = createBrowseMedia({
        media_class: 'channel',
      });

      const media = new BrowseMediaEventViewMedia(ViewMediaType.Snapshot, browseMedia);

      expect(media.getIcon()).toBe('mdi:television-classic');
    });

    it('should set null icon from unknown media class', () => {
      const browseMedia = createBrowseMedia({
        media_class: 'unknown',
      });

      const viewMedia = new BrowseMediaEventViewMedia(
        ViewMediaType.Snapshot,
        browseMedia,
      );
      expect(viewMedia.getIcon()).toBeNull();
    });

    it('should set null icon from null media class', () => {
      const browseMedia = createBrowseMedia({
        media_class: undefined,
      });

      const viewMedia = new BrowseMediaEventViewMedia(
        ViewMediaType.Snapshot,
        browseMedia,
      );
      expect(viewMedia.getIcon()).toBeNull();
    });
  });

  describe('should set thumbnail', () => {
    it('should set thumbnail reported by Home Assistant', () => {
      const browseMedia = createRichBrowseMedia({
        thumbnail: 'thumbnail.jpg',
      });

      const viewFolder = new BrowseMediaViewFolder(createFolder(), [], browseMedia);
      expect(viewFolder.getThumbnail()).toBe('thumbnail.jpg');
      expect(viewFolder.isThumbnailConfigured()).toBe(false);
    });

    it('should prefer the thumbnail from metadata', () => {
      const browseMedia = createRichBrowseMedia({
        thumbnail: 'thumbnail.jpg',
        _metadata: {
          thumbnailOverride: 'media-source://folder/2026-08-28.jpg',
        },
      });

      const viewFolder = new BrowseMediaViewFolder(createFolder(), [], browseMedia);
      expect(viewFolder.getThumbnail()).toBe('media-source://folder/2026-08-28.jpg');
      expect(viewFolder.isThumbnailConfigured()).toBe(true);
    });
  });
});

describe('BrowseMediaViewFolder', () => {
  it('should set folder', () => {
    const folder = createFolder();
    const browseMedia = createBrowseMedia();

    const viewMedia = new BrowseMediaViewFolder(folder, [], browseMedia);
    expect(viewMedia.getFolder()).toEqual(folder);
  });

  it('should start when its metadata says its contents start', () => {
    const startTime = new Date('2026-11-24T00:00:00');
    const browseMedia = createRichBrowseMedia({ _metadata: { startTime } });

    const viewFolder = new BrowseMediaViewFolder(createFolder(), [], browseMedia);
    expect(viewFolder.getStartTime()).toEqual(startTime);
  });

  it('should have no start without a date in its metadata', () => {
    const viewFolder = new BrowseMediaViewFolder(
      createFolder(),
      [],
      createBrowseMedia(),
    );
    expect(viewFolder.getStartTime()).toBeNull();
  });

  describe('should set icon', () => {
    it('should set icon from known children media class', () => {
      const browseMedia = createBrowseMedia({
        children_media_class: 'album',
      });

      const viewMedia = new BrowseMediaViewFolder(createFolder(), [], browseMedia);
      expect(viewMedia.getIcon()).toBe('mdi:album');
    });

    it('should set null icon from unknown children media class', () => {
      const browseMedia = createBrowseMedia({
        children_media_class: 'unknown',
      });

      const viewMedia = new BrowseMediaViewFolder(createFolder(), [], browseMedia);
      expect(viewMedia.getIcon()).toBeNull();
    });
  });
});
