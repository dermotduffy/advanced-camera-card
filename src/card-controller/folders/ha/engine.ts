import { sub } from 'date-fns';
import { findLastIndex, omit } from 'lodash-es';

import type { ConditionState } from '../../../condition-trigger/conditions/types';
import {
  folderNavigationSchema,
  folderTypeSchema,
  type FolderConfig,
  type HAFolderConfig,
  type HAFolderPathComponent,
  type Matcher,
  type Parser,
} from '../../../config/schema/folders';
import { getViewItemsFromBrowseMediaArray } from '../../../ha/browse-media/browse-media-to-view-media';
import { filterFoldersByCursor } from '../../../ha/browse-media/cursor-filter';
import {
  BrowseMediaViewFolder,
  getBrowseMediaSortKey,
} from '../../../ha/browse-media/item';
import { createOpeningOrder } from '../../../ha/browse-media/opening-order';
import {
  BROWSE_MEDIA_CACHE_SECONDS,
  BrowseMediaCache,
  type BrowseMediaMetadata,
  type RichBrowseMedia,
} from '../../../ha/browse-media/types';
import {
  BrowseMediaWalker,
  type BrowseMediaTarget,
  type BrowseMediaTargetConfig,
} from '../../../ha/browse-media/walker';
import { isMediaWithinDates } from '../../../ha/browse-media/within-dates';
import { getMediaDownloadPath } from '../../../ha/download';
import { HA_MEDIA_SOURCE_ROOT } from '../../../ha/media-source';
import type { HomeAssistant } from '../../../ha/types';
import {
  getItemsBeyondCursor,
  QuerySource,
  sortByKeyWithLimit,
  type Limited,
} from '../../../query-source.js';
import type { Endpoint } from '../../../types';
import type { ViewFolder, ViewItem, ViewMedia } from '../../../view/item';
import { ViewItemClassifier } from '../../../view/item-classifier';
import type { ViewItemCapabilities } from '../../../view/types';
import type { TemplateRenderer } from '../../templates';
import type {
  EngineOptions,
  FolderPathLevel,
  FolderQuery,
  FoldersEngine,
} from '../types';
import { getFolderEndTimes } from './folder-end-time';
import { MediaMatcher } from './media-matcher';
import { MetadataGenerator } from './metadata-generator.js';
import { ThumbnailMetadataGenerator } from './thumbnail-metadata-generator';
import { filterFoldersByTimeRange } from './time-range-filter';

// A folder hierarchy level combining the folder configuration and the user's
// navigation.
interface WalkLevel {
  target?: BrowseMediaTarget<BrowseMediaMetadata>;
  matchers?: Matcher[];
  parsers?: Parser[];
}

interface WalkPlan {
  // Where the walk starts browsing.
  start: BrowseMediaTarget<BrowseMediaMetadata>;

  // What to match and parse at each level below the start, one entry per level.
  levels: WalkLevel[];
}

// Find the deepest level that identifies media to browse.
const getWalkPlan = (levels: readonly WalkLevel[]): WalkPlan | null => {
  for (let index = levels.length - 1; index >= 0; index--) {
    const target = levels[index].target;

    if (target) {
      return { start: target, levels: levels.slice(index + 1) };
    }
  }

  return null;
};

export class HAFoldersEngine implements FoldersEngine {
  private _browseMediaManager: BrowseMediaWalker;
  private _cache = new BrowseMediaCache<BrowseMediaMetadata>();

  private _metadataGenerator: MetadataGenerator;
  private _thumbnailMetadataGenerator: ThumbnailMetadataGenerator;
  private _mediaMatcher: MediaMatcher;

  public constructor(
    templateRenderer: TemplateRenderer,
    options?: {
      browseMediaManager?: BrowseMediaWalker;
      metadataGenerator?: MetadataGenerator;
      thumbnailMetadataGenerator?: ThumbnailMetadataGenerator;
      mediaMatcher?: MediaMatcher;
    },
  ) {
    this._browseMediaManager = options?.browseMediaManager ?? new BrowseMediaWalker();
    this._metadataGenerator = options?.metadataGenerator ?? new MetadataGenerator();
    this._thumbnailMetadataGenerator =
      options?.thumbnailMetadataGenerator ??
      new ThumbnailMetadataGenerator(templateRenderer);
    this._mediaMatcher = options?.mediaMatcher ?? new MediaMatcher(templateRenderer);
  }

  public getItemCapabilities(item: ViewItem): ViewItemCapabilities | null {
    return {
      canFavorite: false,
      canDownload: !ViewItemClassifier.isFolder(item),
    };
  }

  public async getDownloadPath(
    hass: HomeAssistant,
    item: ViewItem,
  ): Promise<Endpoint | null> {
    if (!ViewItemClassifier.isMedia(item)) {
      return null;
    }

    return getMediaDownloadPath(hass, item.getContentID());
  }

  public async favorite(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _hass: HomeAssistant,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _item: ViewItem,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _favorite: boolean,
  ): Promise<void> {
    return;
  }

  public getMediaSeekTime(media: ViewMedia, target: Date): number | null {
    // Playback of Home Assistant media is assumed to begin at its start time,
    // so a position is the time elapsed since then.
    const startTime = media.getPlaybackStartTime();
    const endTime = media.getEndTime();
    return startTime && endTime && target >= startTime && target <= endTime
      ? (target.getTime() - startTime.getTime()) / 1000
      : null;
  }

  public getDefaultQueryParameters(folder: FolderConfig): FolderQuery | null {
    if (folder.type !== folderTypeSchema.enum.ha) {
      return null;
    }

    // The default path is just '{}' for each configured level. As the user
    // navigates around, its components become pinned to particular folders.
    // Each is merged with the configured level to preserve its matchers and
    // parsers.
    return {
      source: QuerySource.Folder,
      folder,
      path: this._getConfiguredPathComponents(folder.ha).map(
        (): FolderPathLevel => ({}),
      ),
    };
  }

  public getUpQuery(query: FolderQuery): FolderQuery | null {
    // Going up removes the level being viewed.
    const resultingLevels = query.path.length - 1;

    // The shallowest possible path has 2 levels: level 0 (which names where the
    // configuration starts browsing and is never itself displayed), and level 1
    // (the contents of level 0), which is what the user sees.
    let minimumLevels = 2;

    // In restricted navigation the user may move within the configured
    // hierarchy but not above it. Its root is the innermost folder named by an
    // `id` (or `url`), so the highest view is the contents of that folder.
    if (query.folder.navigation !== folderNavigationSchema.enum.unrestricted) {
      const rootLevel = findLastIndex(
        this._getConfiguredPathComponents(query.folder.ha),
        (component) => !!component.id,
      );
      // Without a named folder nothing can be browsed, so there is no way up.
      if (rootLevel < 0) {
        return null;
      }
      minimumLevels = rootLevel + 2;
    }

    if (resultingLevels < minimumLevels) {
      return null;
    }

    // To navigate upwards:
    // - Cut the last element off the path.
    // - Replace the one before that with an empty element to avoid "pinning" /
    //   only-showing the parent folder, and rather showing its siblings too.
    //   That empty element is later merged with level-appropriate
    //   matchers/parsers from the config.
    // - Remove any time range, so that every folder is available to navigate.
    return {
      ...omit(query, ['start', 'end']),
      path: [...query.path.slice(0, -2), {}],
    };
  }

  public getDownQuery(item: ViewFolder): FolderQuery {
    // To navigate downwards into a folder:
    // - Replace the level the folder was shown at (it and its siblings) with
    //   the folder item itself.
    // - Append an empty element for the level below that folder (the level to
    //   be displayed). This will be merged with the matching configured level
    //   (if it exists), to include relevant parsers/matchers for that level.
    return {
      source: QuerySource.Folder,
      folder: item.getFolder(),
      path: [...item.getPath().slice(0, -1), { folder: item }, {}],
    };
  }

  private _getConfiguredPathComponents(
    haFolderConfig?: HAFolderConfig,
  ): HAFolderPathComponent[] {
    const shouldAddDefaultRoot =
      !haFolderConfig?.url && haFolderConfig?.path?.[0]?.id !== HA_MEDIA_SOURCE_ROOT;

    const components: HAFolderPathComponent[] = [
      ...(shouldAddDefaultRoot ? [{ id: HA_MEDIA_SOURCE_ROOT }] : []),
      ...(haFolderConfig?.url ?? []),
      ...(haFolderConfig?.path ?? []),
    ];

    const innermost: HAFolderPathComponent | undefined =
      components[components.length - 1];

    /* v8 ignore if: a default root is added when nothing else is configured, so
       there is always at least one component and this cannot be reached --
       @preserve */
    if (!innermost) {
      return components;
    }

    // The last component is the level on display. Where that component names a
    // single media item by id, a component is added after it so the card shows
    // that item's contents rather than its siblings.
    if (innermost.id) {
      components.push({});
    }

    return components;
  }

  private _getWalkLevels(
    folder: FolderConfig,
    path: readonly FolderPathLevel[],
  ): WalkLevel[] {
    const configuredComponents = this._getConfiguredPathComponents(folder.ha);
    const displayedIndex = path.length - 1;

    return path.map((component, index): WalkLevel => {
      const configured: HAFolderPathComponent | undefined = configuredComponents[index];

      if (component.folder instanceof BrowseMediaViewFolder) {
        return {
          target: component.folder.getBrowseMedia(),
        };
      }

      return {
        // Browse the named folder. For the last level, there is no target as
        // it's the children of the level above.
        target: index === displayedIndex ? undefined : configured?.id,
        matchers: configured?.matchers,
        parsers: configured?.parsers,
      };
    });
  }

  public async expandFolder(
    hass: HomeAssistant,
    query: Limited<FolderQuery>,
    conditionState?: ConditionState,
    engineOptions?: EngineOptions,
  ): Promise<ViewItem[] | null> {
    if (query.folder.type !== folderTypeSchema.enum.ha) {
      return null;
    }

    const plan = getWalkPlan(this._getWalkLevels(query.folder, query.path));
    if (!plan) {
      return null;
    }
    const { start, levels } = plan;

    await this._metadataGenerator.prepare(
      levels.flatMap((level) => level.parsers ?? []),
    );

    // A folder with no date in its own title still has its parent's date in its
    // metadata. Ordered by that date, the walk could stop before opening the
    // undated folder and miss media newer than others it returns. So folders
    // are ordered by the start time in their *own* title, kept in this map.
    const folderStartTimes = new Map<
      RichBrowseMedia<BrowseMediaMetadata>,
      Date | null
    >();

    const getFolderStartTime = (
      folder: RichBrowseMedia<BrowseMediaMetadata>,
    ): Date | null => folderStartTimes.get(folder) ?? null;
    const getFolderEndTime = (
      folder: RichBrowseMedia<BrowseMediaMetadata>,
    ): Date | null => folder._metadata?.endTime ?? null;

    const order = query.order ?? 'newest-first';
    const cursor = query.cursor;

    // The config for opening a folder whose children are at `levels[index]`. A
    // query path that ends with a folder has no level below that folder, so
    // the walker returns all of its children. `parentEnd` is the end time of
    // the folder being opened.
    const createConfig = (
      index: number,
      parentEnd?: Date,
    ): BrowseMediaTargetConfig<BrowseMediaMetadata> => {
      const level: WalkLevel | null = levels[index] ?? null;
      const isLastLevel = index >= levels.length - 1;

      return {
        metadataGenerator: (media, parent) =>
          this._metadataGenerator.generate(media, level?.parsers, parent),
        childrenMetadataUpdater: (children) => {
          this._thumbnailMetadataGenerator.generate(hass, children, level?.parsers);

          const folders = children.filter((child) => child.can_expand);
          for (const folder of folders) {
            folderStartTimes.set(
              folder,
              this._getUninheritedStartTime(folder, level?.parsers),
            );
          }

          // A folder ends when the next folder beside it starts.
          getFolderEndTimes(folders, getFolderStartTime, parentEnd).forEach(
            (endTime, folder) => {
              folder._metadata = { ...folder._metadata, endTime: endTime ?? undefined };
            },
          );
        },

        ...(level && {
          matcher: (media) =>
            this._mediaMatcher.match(hass, media, {
              matchers: level.matchers,
              // Only folders can be opened, so where the walker opens these
              // children, the matcher accepts only folders.
              foldersOnly: !isLastLevel,
              conditionState,
            }),
        }),
        ...(level &&
          !isLastLevel && {
            // Open only the folders that may hold media in the desired time range
            // and after the cursor. A folder without a date in its own title is
            // always opened to fetch its contents and directly check their
            // dates.
            childrenFilter: (folders) => {
              const inRange = filterFoldersByTimeRange(
                folders,
                query,
                getFolderStartTime,
                getFolderEndTime,
              );
              return cursor
                ? filterFoldersByCursor(
                    inRange,
                    cursor,
                    order,
                    getFolderStartTime,
                    getFolderEndTime,
                  )
                : inRange;
            },
            next: (folder) => createConfig(index + 1, folder._metadata?.endTime),
          }),
        // The children of the last level are filtered here, so that the walker
        // counts only what is returned.
        ...(isLastLevel && {
          childrenFilter: (children) => {
            // Remove images that are thumbnails of media in this folder. Media
            // in other folders is not considered, as the walker may never open
            // the folder that holds it.
            const validResults = this._thumbnailMetadataGenerator
              .removeThumbnailsOfOtherMedia(children)
              // Folders and undated media cannot be placed within a time range,
              // so are not returned when one is specified.
              .filter(
                (media) =>
                  (!query.start && !query.end) ||
                  (!media.can_expand &&
                    isMediaWithinDates(media, query.start, query.end)),
              );
            return cursor
              ? getItemsBeyondCursor(validResults, getBrowseMediaSortKey, cursor, order)
              : validResults;
          },
        }),
      };
    };

    const openingOrder = createOpeningOrder(query, getFolderStartTime);
    const browseMedia = await this._browseMediaManager.walk<BrowseMediaMetadata>(
      hass,
      [start],
      // The children of `start` are at the first level, begin the walk there.
      createConfig(0),
      {
        cache: this._cache,
        allowCached: engineOptions?.allowCached,
        ...(openingOrder && { openingOrder }),
      },
    );

    return getViewItemsFromBrowseMediaArray(
      sortByKeyWithLimit(browseMedia, getBrowseMediaSortKey, query),
      {
        folder: query.folder,
        path: query.path,
      },
    );
  }

  // Get the start time the parsers find in the folder, without inheriting
  // anything from the parent. A title may hold only part of a date (e.g. a day
  // folder titled `31`), so the rest of the date comes from the start time
  // already in the folder's metadata, which the walk built using the parent. A
  // title with no date at all still inherits nothing.
  private _getUninheritedStartTime(
    folder: RichBrowseMedia<BrowseMediaMetadata>,
    parsers?: Parser[],
  ): Date | null {
    return (
      this._metadataGenerator.generateUninherited(
        folder,
        parsers,
        folder._metadata?.startTime,
      )?.startTime ?? null
    );
  }

  public areResultsFresh(resultsTimestamp: Date, query: FolderQuery): boolean {
    return (
      !!query &&
      resultsTimestamp >= sub(new Date(), { seconds: BROWSE_MEDIA_CACHE_SECONDS })
    );
  }
}
