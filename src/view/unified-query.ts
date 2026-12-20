import cloneDeep from 'lodash-es/cloneDeep.js';
import isEqual from 'lodash-es/isEqual.js';
import omit from 'lodash-es/omit.js';

import { QueryType, type MediaQuery } from '../camera-manager/types.js';
import type { FolderQuery } from '../card-controller/folders/types.js';
import type { AdvancedCameraCardView } from '../config/schema/common/const.js';
import { QuerySource, type SortKey } from '../query-source.js';
import type { ViewMediaType } from '../types.js';
import type { QueryExtendDirection } from './types.js';

export type QueryNode = MediaQuery | FolderQuery;

/**
 * The part of its results a query returns, counted from a reference point in
 * the sort order of `SortKey` (oldest to newest, undated results first).
 * `UnifiedQueryRunner` turns `before` and `after` into the `limit` of requests
 * on each side of the reference: code below the runner layer sees only limits,
 * and code above it only spans.
 */
export type QuerySpan = LastQuerySpan | SortKeyQuerySpan;

interface BaseQuerySpan {
  // The number of results before the reference.
  before: number;
}

interface LastQuerySpan extends BaseQuerySpan {
  // The reference is just after the query's last result: `before: 50` returns
  // the last 50 results the query matches.
  reference: 'last';
}

interface SortKeyQuerySpan extends BaseQuerySpan {
  // A result with the same ID as the reference is the first result of `after`,
  // since `UnifiedQueryRunner.execute` fetches `after` with an inclusive
  // cursor.
  reference: SortKey;

  // The number of results after the reference (in addition to `before`).
  after: number;
}

export const createLastSpan = (count: number): QuerySpan => ({
  reference: 'last',
  before: count,
});

// Returns the span widened by `count` to take in new results in `direction`.
export const createExtendedSpan = (
  span: QuerySpan,
  count: number,
  direction: QueryExtendDirection,
): QuerySpan =>
  direction === 'after' && span.reference !== 'last'
    ? { ...span, after: span.after + count }
    : // A 'last' span grows `before` regardless of which side results are added on:
      // e.g. the newest 50 results plus 20 newer ones are the newest 70.
      { ...span, before: span.before + count };

// The view and camera that a query is the default for, with a null camera when
// the query covers no single camera (e.g. in a grid, or with only a folder).
export interface DefaultQueryTarget {
  view: AdvancedCameraCardView;
  camera: string | null;
}

interface UnifiedQueryOptions {
  nodes?: readonly QueryNode[];
  defaultFor?: DefaultQueryTarget | null;
  span?: QuerySpan | null;
}

export class UnifiedQuery {
  private readonly _nodes: readonly QueryNode[];

  // The view and camera whose default media this query asks for, regardless of
  // its time range or number of results. Null for any other query (e.g. one that
  // the user filtered).
  private readonly _defaultFor: DefaultQueryTarget | null;

  // The results the query returns, or null for all of them.
  private readonly _span: QuerySpan | null;

  constructor(options?: UnifiedQueryOptions) {
    this._nodes = options?.nodes ? [...options.nodes] : [];
    this._defaultFor = options?.defaultFor ?? null;
    this._span = options?.span ?? null;
  }

  public getDefaultFor(): DefaultQueryTarget | null {
    return this._defaultFor;
  }

  public isDefaultFor(target: DefaultQueryTarget): boolean {
    return isEqual(this._defaultFor, target);
  }

  public getSpan(): QuerySpan | null {
    return this._span;
  }

  public mapNodes(transform: (node: QueryNode) => QueryNode): UnifiedQuery {
    return new UnifiedQuery({ nodes: this._nodes.map(transform), span: this._span });
  }

  public getNodes(): readonly QueryNode[] {
    return this._nodes;
  }

  public hasNodes(): boolean {
    return this._nodes.length > 0;
  }

  public getMediaQueries<T extends MediaQuery = MediaQuery>(options?: {
    cameraID?: string;
    type?: QueryType;
  }): T[] {
    return this._nodes.filter((node): node is T => {
      if (!this._isMediaQuery(node)) {
        return false;
      }
      if (options?.cameraID && !node.cameraIDs.has(options.cameraID)) {
        return false;
      }
      if (options?.type && node.type !== options.type) {
        return false;
      }
      return true;
    });
  }

  public getFolderQueries(folderID?: string): FolderQuery[] {
    return this._nodes.filter(
      (node): node is FolderQuery =>
        this._isFolderQuery(node) && (!folderID || node.folder.id === folderID),
    );
  }

  public hasFolderQueries(folderID?: string): boolean {
    return this.getFolderQueries(folderID).length > 0;
  }

  public hasMediaQueriesOfType(type: QueryType): boolean {
    return this._nodes.some((node) => this._isMediaQuery(node) && node.type === type);
  }

  public getAllCameraIDs(): Set<string> {
    const cameraIDs = new Set<string>();
    for (const node of this._nodes) {
      if (this._isMediaQuery(node)) {
        for (const id of node.cameraIDs) {
          cameraIDs.add(id);
        }
      }
    }
    return cameraIDs;
  }

  public getAllMediaTypes(): Set<ViewMediaType> {
    const types = new Set<ViewMediaType>();
    for (const node of this._nodes) {
      if (this._isMediaQuery(node)) {
        switch (node.type) {
          case QueryType.Event:
            if (node.hasClip) {
              types.add('clips');
            }
            if (node.hasSnapshot) {
              types.add('snapshots');
            }
            break;
          case QueryType.Recording:
            types.add('recordings');
            break;
          case QueryType.Review:
            types.add('reviews');
            break;
        }
      }
    }
    return types;
  }

  /**
   * Clone the query, replacing any of the options given.
   */
  public clone(options?: Omit<UnifiedQueryOptions, 'nodes'>): UnifiedQuery {
    return new UnifiedQuery({
      nodes: cloneDeep(this._nodes),
      defaultFor: this._defaultFor,
      span: this._span,
      ...options,
    });
  }

  public isEqual(that: UnifiedQuery): boolean {
    return isEqual(this._span, that._span) && isEqual(this._nodes, that._nodes);
  }

  /**
   * Check if this query is a superset of another query: either the two are
   * equal, or this query has no span and each node of the other is covered by
   * one of its own (a node that is identical except for its cameras and its
   * time range, which include at least the other node's cameras and time
   * range). A query with a span over a wider time range can return other
   * results, so it covers nothing else.
   */
  public isSupersetOf(that: UnifiedQuery): boolean {
    const nodeCovers = (thisNode: QueryNode, thatNode: QueryNode): boolean => {
      const stripCamerasAndTimeRange = (query: QueryNode) =>
        omit(query, ['cameraIDs', 'start', 'end']);
      return (
        isEqual(
          stripCamerasAndTimeRange(thisNode),
          stripCamerasAndTimeRange(thatNode),
        ) &&
        camerasCover(thisNode, thatNode) &&
        timeRangeCovers(thisNode, thatNode)
      );
    };

    const camerasCover = (source: QueryNode, target: QueryNode): boolean => {
      const getCameraIDs = (node: QueryNode): Set<string> =>
        this._isMediaQuery(node) ? node.cameraIDs : new Set();
      const sourceCameraIDs = getCameraIDs(source);
      return [...getCameraIDs(target)].every((cameraID) =>
        sourceCameraIDs.has(cameraID),
      );
    };

    const timeRangeCovers = (
      source: { start?: Date; end?: Date },
      target: { start?: Date; end?: Date },
    ): boolean => {
      const boundaryCovers = (
        compare: (s: Date, t: Date) => boolean,
        sourceBound?: Date,
        targetBound?: Date,
      ): boolean => {
        if (!targetBound) {
          // Unbounded target requires unbounded source
          return !sourceBound;
        }
        // Bounded target: source must be unbounded or extend at least as far
        return !sourceBound || compare(sourceBound, targetBound);
      };

      return (
        boundaryCovers((s, t) => s <= t, source.start, target.start) &&
        boundaryCovers((s, t) => s >= t, source.end, target.end)
      );
    };

    return (
      this.isEqual(that) ||
      (!this._span &&
        that._nodes.every((thatNode) =>
          this._nodes.some((thisNode) => nodeCovers(thisNode, thatNode)),
        ))
    );
  }

  private _isMediaQuery(node: QueryNode): node is MediaQuery {
    return node.source === QuerySource.Camera;
  }

  private _isFolderQuery(node: QueryNode): node is FolderQuery {
    return node.source === QuerySource.Folder;
  }
}
