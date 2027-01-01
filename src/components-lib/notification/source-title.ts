import { uniq } from 'lodash-es';

import type { CameraManager } from '../../camera-manager/manager.js';
import type { FoldersManager } from '../../card-controller/folders/manager.js';
import { QuerySource } from '../../query-source.js';
import type { UnifiedQuery } from '../../view/unified-query.js';

/**
 * Get the title of a camera or folder that media comes from, or its ID when it
 * has no title.
 */
export const getQuerySourceTitle = (
  source: QuerySource,
  id: string,
  cameraManager?: CameraManager,
  foldersManager?: FoldersManager,
): string =>
  (source === QuerySource.Camera
    ? cameraManager?.getCameraMetadata(id)?.title
    : foldersManager?.getFolder(id)?.title) ?? id;

interface MediaTargetOptions {
  // The query whose media a notification is about.
  query?: UnifiedQuery | null;

  // The camera to name when there is no query, or it covers no cameras or folders.
  cameraID?: string | null;
}

/**
 * Get the names of the cameras and folders that a media notification is about
 * (e.g. `Office, Hall`), or null when there are none.
 */
export const getMediaTargetTitle = (
  options: MediaTargetOptions,
  cameraManager?: CameraManager,
  foldersManager?: FoldersManager,
): string | null => {
  const titles = options.query
    ? [
        ...[...options.query.getAllCameraIDs()].map((id) =>
          getQuerySourceTitle(QuerySource.Camera, id, cameraManager, foldersManager),
        ),
        ...uniq(options.query.getFolderQueries().map((query) => query.folder.id)).map(
          (id) =>
            getQuerySourceTitle(QuerySource.Folder, id, cameraManager, foldersManager),
        ),
      ]
    : [];
  if (titles.length) {
    return titles.join(', ');
  }

  const cameraID =
    options.cameraID ?? cameraManager?.getStore().getDefaultCameraID() ?? null;
  return cameraID
    ? getQuerySourceTitle(QuerySource.Camera, cameraID, cameraManager, foldersManager)
    : null;
};
