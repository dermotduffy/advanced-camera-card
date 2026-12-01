import { CameraQueryClassifier } from '../camera-manager/manager';
import { QuerySource } from '../query-source';
import type { UnifiedQuery } from './unified-query';

interface RebuildOptions {
  start?: Date;
  end?: Date;
}

/**
 * Static utility methods for cloning and transforming existing UnifiedQuery
 * objects. Unlike UnifiedQueryBuilder, these don't require state (e.g. a
 * CameraManager).
 */
export class UnifiedQueryTransformer {
  static stripTimeRangeAndLimit(query: UnifiedQuery): UnifiedQuery {
    return query
      .mapNodes((node) => {
        const stripped = { ...node };
        delete stripped.start;
        delete stripped.end;
        return stripped;
      })
      .cloneWithLimit(null);
  }

  static rebuildQuery(query: UnifiedQuery, options: RebuildOptions): UnifiedQuery {
    const timeRange = {
      ...(options.start && { start: options.start }),
      ...(options.end && { end: options.end }),
    };
    return query.mapNodes((node) => ({ ...node, ...timeRange }));
  }

  static convertToClips(query: UnifiedQuery): UnifiedQuery {
    return query.mapNodes((node) =>
      node.source === QuerySource.Camera && CameraQueryClassifier.isEventQuery(node)
        ? { ...node, hasClip: true, hasSnapshot: undefined }
        : node,
    );
  }
}
