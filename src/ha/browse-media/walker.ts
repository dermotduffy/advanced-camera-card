import { add } from 'date-fns';
import { cloneDeep } from 'lodash-es';

import { allPromises } from '../../utils/basic';
import type { HomeAssistant } from '../types';
import { homeAssistantWSRequest } from '../ws-request';
import {
  BROWSE_MEDIA_CACHE_SECONDS,
  browseMediaSchema,
  type BrowseMedia,
  type BrowseMediaCache,
  type RichBrowseMedia,
} from './types';

type RichMetadataGenerator<M> = (
  media: BrowseMedia,
  parent?: RichBrowseMedia<M>,
) => M | null;

type ChildrenMetadataUpdater<M> = (children: RichBrowseMedia<M>[]) => void;

export type BrowseMediaTarget<M = undefined> = string | RichBrowseMedia<M>;
type RichBrowseMediaPredicate<M> = (media: RichBrowseMedia<M>) => boolean;

// The rules for opening a target: what the walker does with the target's
// children, in the order below. `walk` opens its targets with the config passed
// to it, and every other target with the config that `next` returned for it.
export interface BrowseMediaTargetConfig<M = undefined> {
  // Generates metadata for each child.
  metadataGenerator?: RichMetadataGenerator<M>;

  // Updates the children's metadata, and can compare the children to one
  // another.
  childrenMetadataUpdater?: ChildrenMetadataUpdater<M>;

  // The walker neither returns nor opens a child that fails the matcher.
  matcher?: RichBrowseMediaPredicate<M>;

  // Unlike `matcher`, this can compare the children to one another.
  childrenFilter?: (children: RichBrowseMedia<M>[]) => RichBrowseMedia<M>[];

  // Returns the config for opening a matching child or null to return the
  // child as a result. Without it, the walker just returns every matching child.
  next?: (child: RichBrowseMedia<M>) => BrowseMediaTargetConfig<M> | null;
}

export type BrowseMediaWalkDirection = 'newest-first' | 'oldest-first';

// True when media starting at this time can count towards stopping, because
// no media in the folders that the walker has yet to open can start later
// (walking newest first) or earlier (walking oldest first). Media without a
// start time never counts.
type CountablePredicate = (startTime: Date | null) => boolean;

// The order in which the walker opens folders, and when it may stop opening
// them. It neither sorts nor limits the results.
export interface BrowseMediaOpeningOrder<M> {
  direction: BrowseMediaWalkDirection;

  // The walker groups a folder's child folders by this start time and opens
  // one group at a time: undated folders first, as they may hold media from
  // any time, then the rest in the walk's direction.
  getStartTime: (folder: RichBrowseMedia<M>) => Date | null;

  // The walker may call this between the groups of a folder's child folders.
  // `results` holds that folder's own results so far, plus those that the
  // folders above it had found when the walker opened it. Returning true
  // stops the walker opening that folder's remaining groups, so an
  // implementation must count only results that `isCountable` accepts: media
  // in those groups may come ahead of the rest.
  canStopOpening: (
    results: readonly RichBrowseMedia<M>[],
    isCountable: CountablePredicate,
  ) => boolean;
}

interface BrowseMediaWalkOptions<M> {
  cache?: BrowseMediaCache<M>;

  // Whether to allow reading from the cache.
  allowCached?: boolean;

  // Without an opening order, the walker opens every folder at once. An opening
  // order makes the walker open folders one group at a time so that it can stop
  // early, which is worth the wait only when the caller *can* stop early.
  openingOrder?: BrowseMediaOpeningOrder<M>;
}

interface ChildFolder<M> {
  // The position of the folder among its matching siblings.
  index: number;

  media: RichBrowseMedia<M>;
  config: BrowseMediaTargetConfig<M>;
}

// Child folders that share the exact same start time, or all the undated ones.
// The walker opens a group's folders in parallel.
interface ChildFolderGroup<M> {
  // Null for the undated folders.
  startTime: Date | null;

  folders: ChildFolder<M>[];
}

// Walks the Home Assistant media browser tree. The walker browses each target,
// returns each child that `next` gives no config, and opens the others as
// targets in turn. With an opening order, the walker opens a folder's child
// folders in groups, one start time at a time, and stops opening that folder's
// groups once `canStopOpening` returns true. A caller that needs only the
// newest or oldest few items then does not open every folder.
export class BrowseMediaWalker {
  // Returns every result of every folder that the walker opens, in listing
  // order. A caller that needs only the newest or oldest few sorts and cuts the
  // results itself.
  public async walk<M = undefined>(
    hass: HomeAssistant,
    targets: BrowseMediaTarget<M>[],
    targetConfig: BrowseMediaTargetConfig<M>,
    options?: BrowseMediaWalkOptions<M>,
  ): Promise<RichBrowseMedia<M>[]> {
    return (
      await allPromises(
        targets,
        async (target) =>
          await this._walkTarget(hass, target, targetConfig, [], options),
      )
    ).flat();
  }

  // Opens one target and returns its results, in listing order. The walker
  // calls this again for each child folder it opens. `accumulatedResults` holds
  // the results that the folders above this target had found when the walker
  // opened it.
  private async _walkTarget<M>(
    hass: HomeAssistant,
    target: BrowseMediaTarget<M>,
    targetConfig: BrowseMediaTargetConfig<M>,
    accumulatedResults: RichBrowseMedia<M>[],
    options?: BrowseMediaWalkOptions<M>,
  ): Promise<RichBrowseMedia<M>[]> {
    const children = await this._getMatchingChildren(
      hass,
      target,
      targetConfig,
      options,
    );

    // Requests finish in any order, so the walker stores results by child
    // position to maintain listing order. Each child starts with an empty
    // array, so a folder that the walker never opens still has one.
    const resultsByChild: RichBrowseMedia<M>[][] = children.map(() => []);
    const folders: ChildFolder<M>[] = [];

    children.forEach((child, index) => {
      const childConfig = targetConfig.next?.(child) ?? null;
      if (childConfig) {
        folders.push({ index, media: child, config: childConfig });
      } else {
        resultsByChild[index] = [child];
      }
    });

    const openFolders = async (
      group: ChildFolder<M>[],
      childAccumulatedResults: RichBrowseMedia<M>[],
    ): Promise<void> => {
      await allPromises(group, async (folder) => {
        resultsByChild[folder.index] = await this._walkTarget(
          hass,
          folder.media,
          folder.config,
          childAccumulatedResults,
          options,
        );
      });
    };

    const openingOrder = options?.openingOrder;
    if (!openingOrder) {
      await openFolders(folders, []);
      return resultsByChild.flat();
    }

    // Known results: those that the folders above this target had found, plus
    // this target's own so far.
    const getKnownResults = (): RichBrowseMedia<M>[] => [
      ...accumulatedResults,
      ...resultsByChild.flat(),
    ];
    const groups = this._groupByStartTime(folders, openingOrder);

    // The walker opens one group at a time, and after each one asks
    // `canStopOpening` whether this target needs any more groups. `isCountable`
    // limits the count to results that no unopened group could come ahead of,
    // and is null when there is nothing to check.
    for (const [index, group] of groups.entries()) {
      await openFolders(group.folders, getKnownResults());

      const isCountable = this._getCountablePredicate(
        groups,
        index,
        openingOrder.direction,
      );
      if (isCountable && openingOrder.canStopOpening(getKnownResults(), isCountable)) {
        break;
      }
    }
    return resultsByChild.flat();
  }

  private _groupByStartTime<M>(
    folders: ChildFolder<M>[],
    openingOrder: BrowseMediaOpeningOrder<M>,
  ): ChildFolderGroup<M>[] {
    const undated: ChildFolder<M>[] = [];
    const dated = new Map<number, ChildFolder<M>[]>();

    for (const folder of folders) {
      const startTime = openingOrder.getStartTime(folder.media);
      if (!startTime) {
        undated.push(folder);
        continue;
      }
      const time = startTime.getTime();
      const group = dated.get(time);
      if (group) {
        group.push(folder);
      } else {
        dated.set(time, [folder]);
      }
    }
    // The undated group, then the dated groups listed in the walk's direction.
    return [
      ...(undated.length ? [{ startTime: null, folders: undated }] : []),
      ...[...dated.entries()]
        .sort(([a], [b]) => (openingOrder.direction === 'newest-first' ? b - a : a - b))
        .map(([time, group]) => ({ startTime: new Date(time), folders: group })),
    ];
  }

  // The returned predicate relies on a dated folder holding only media that
  // starts at or after its own start time and before the next later start time
  // among its siblings.
  private _getCountablePredicate<M>(
    groups: ChildFolderGroup<M>[],
    index: number,
    direction: BrowseMediaWalkDirection,
  ): CountablePredicate | null {
    // With no group left to open, `canStopOpening` has nothing to stop.
    const nextGroupStart = groups[index + 1]?.startTime;
    if (!nextGroupStart) {
      return null;
    }

    // Walking oldest first, media in the unopened groups starts at or after the
    // next group's start time, so results before that time count.
    if (direction === 'oldest-first') {
      return (startTime) => !!startTime && startTime < nextGroupStart;
    }

    // Walking newest first, media in the unopened groups starts before the
    // start time of the group just opened, so results at or after that time
    // count. If the group just opened is the undated one, no result can count
    // yet: the newest dated folder has no later sibling to bound it, so its
    // media may be newer than any result.
    const openedGroupStart = groups[index].startTime;
    return openedGroupStart
      ? (startTime) => !!startTime && startTime >= openedGroupStart
      : null;
  }

  private async _getMatchingChildren<M>(
    hass: HomeAssistant,
    target: BrowseMediaTarget<M>,
    targetConfig: BrowseMediaTargetConfig<M>,
    options?: BrowseMediaWalkOptions<M>,
  ): Promise<RichBrowseMedia<M>[]> {
    const children = (await this._browseMedia(hass, target, options)).children ?? [];
    const parent = typeof target === 'object' ? target : undefined;

    if (targetConfig.metadataGenerator) {
      for (const child of children) {
        child._metadata = targetConfig.metadataGenerator(child, parent) ?? undefined;
      }
    }
    targetConfig.childrenMetadataUpdater?.(children);

    const matched = children.filter(
      (child) => !targetConfig.matcher || targetConfig.matcher(child),
    );
    return targetConfig.childrenFilter?.(matched) ?? matched;
  }

  private async _browseMedia<M>(
    hass: HomeAssistant,
    target: BrowseMediaTarget<M>,
    options?: BrowseMediaWalkOptions<M>,
  ): Promise<RichBrowseMedia<M>> {
    const mediaContentID = typeof target === 'object' ? target.media_content_id : target;
    const cachedResponse =
      options?.cache && options.allowCached !== false
        ? options.cache.get(mediaContentID)
        : null;

    const request = {
      type: 'media_source/browse_media',
      media_content_id: mediaContentID,
    };
    const response =
      cachedResponse ??
      (await homeAssistantWSRequest<RichBrowseMedia<M>>(
        hass,
        browseMediaSchema,
        request,
      ));

    if (!cachedResponse && options?.cache) {
      options.cache.set(
        mediaContentID,
        response,
        add(new Date(), { seconds: BROWSE_MEDIA_CACHE_SECONDS }),
      );
    }

    // Walks share the cached responses, so the walker writes each walk's
    // metadata to a clone.
    return cloneDeep(response);
  }
}
