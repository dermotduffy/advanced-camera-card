import { format } from 'date-fns';

import type { FolderPathLevel } from '../../card-controller/folders/types';
import type { FolderConfig } from '../../config/schema/folders';
import type { SortKey } from '../../query-source';
import { formatDateTime } from '../../utils/date/localized';
import {
  ViewFolder,
  ViewMedia,
  type EventViewMedia,
  type ViewMediaSourceOptions,
  type ViewMediaType,
} from '../../view/item';
import type { BrowseMediaMetadata, RichBrowseMedia } from './types';

interface MediaClassBrowserSetting {
  icon: string;
}

const mediaClassBrowserSettings: Record<string, MediaClassBrowserSetting> = {
  album: { icon: 'mdi:album' },
  app: { icon: 'mdi:application' },
  artist: { icon: 'mdi:account-music' },
  channel: { icon: 'mdi:television-classic' },
  composer: { icon: 'mdi:account-music-outline' },
  contributing_artist: { icon: 'mdi:account-music' },
  directory: { icon: 'mdi:folder' },
  episode: { icon: 'mdi:television-classic' },
  game: { icon: 'mdi:gamepad-variant' },
  genre: { icon: 'mdi:drama-masks' },
  image: { icon: 'mdi:image' },
  movie: { icon: 'mdi:movie' },
  music: { icon: 'mdi:music' },
  playlist: { icon: 'mdi:playlist-music' },
  podcast: { icon: 'mdi:podcast' },
  season: { icon: 'mdi:television-classic' },
  track: { icon: 'mdi:file-music' },
  tv_show: { icon: 'mdi:television-classic' },
  url: { icon: 'mdi:web' },
  video: { icon: 'mdi:video' },
};

const getIcon = (mediaClass: string): string | null => {
  return mediaClassBrowserSettings[mediaClass]?.icon ?? null;
};

/**
 * Files from one camera that start in the same second get the same ID, so that
 * they show as one event (e.g. the movie and image of one motionEye event).
 */
const getViewMediaID = (
  browseMedia: RichBrowseMedia<BrowseMediaMetadata | undefined>,
  cameraID: string | null,
): string =>
  browseMedia._metadata?.startTime && cameraID
    ? `${cameraID}/${format(browseMedia._metadata.startTime, 'yyyy-MM-dd HH:mm:ss')}`
    : browseMedia.media_content_id;

/**
 * Media takes its view media's ID, so that engines drop the same duplicates as
 * the view.
 */
export const getBrowseMediaSortKey = (
  browseMedia: RichBrowseMedia<BrowseMediaMetadata>,
): SortKey & { id: string } => ({
  startTime: browseMedia._metadata?.startTime ?? null,
  isFolder: browseMedia.can_expand,
  id: browseMedia.can_expand
    ? browseMedia.media_content_id
    : getViewMediaID(browseMedia, browseMedia._metadata?.cameraID ?? null),
});

export class BrowseMediaEventViewMedia extends ViewMedia implements EventViewMedia {
  private _browseMedia: RichBrowseMedia<BrowseMediaMetadata | undefined>;
  private _id: string;
  private _icon: string | null;

  constructor(
    mediaType: ViewMediaType,
    browseMedia: RichBrowseMedia<BrowseMediaMetadata | undefined>,
    options?: ViewMediaSourceOptions,
  ) {
    super(mediaType, {
      cameraID: options?.cameraID ?? browseMedia._metadata?.cameraID,
      ...options,
    });
    this._browseMedia = browseMedia;
    this._icon = getIcon(browseMedia.media_class);

    this._id = getViewMediaID(browseMedia, this._cameraID);
  }

  public getStartTime(): Date | null {
    return this._browseMedia._metadata?.startTime ?? null;
  }
  public getEndTime(): Date | null {
    return this._browseMedia._metadata?.endTime ?? null;
  }
  public getID(): string {
    return this._id;
  }
  public getContentID(): string {
    return this._browseMedia.media_content_id;
  }
  public getTitle(): string | null {
    const startTime = this.getStartTime();
    return startTime ? formatDateTime(startTime) : this._browseMedia.title;
  }
  public getThumbnail(): string | null {
    return this._browseMedia._metadata?.thumbnailOverride ?? this._browseMedia.thumbnail;
  }
  public getIcon(): string | null {
    return this._icon;
  }
  public getWhat(): string[] | null {
    return this._browseMedia._metadata?.what ?? null;
  }
  public getScore(): number | null {
    return null;
  }
  public getTags(): string[] | null {
    return null;
  }
}

export class BrowseMediaViewFolder extends ViewFolder {
  private _browseMedia: RichBrowseMedia<BrowseMediaMetadata>;

  constructor(
    folder: FolderConfig,
    path: readonly FolderPathLevel[],
    browseMedia: RichBrowseMedia<BrowseMediaMetadata>,
  ) {
    super(folder, path, {
      id: browseMedia.media_content_id,
      icon: getIcon(browseMedia.children_media_class ?? browseMedia.media_class),
      title: browseMedia.title,
      thumbnail: browseMedia._metadata?.thumbnailOverride ?? browseMedia.thumbnail,
      isThumbnailConfigured: !!browseMedia._metadata?.thumbnailOverride,
      startTime: browseMedia._metadata?.startTime,
    });
    this._browseMedia = browseMedia;
  }

  public getBrowseMedia(): RichBrowseMedia<BrowseMediaMetadata> {
    return this._browseMedia;
  }
}
