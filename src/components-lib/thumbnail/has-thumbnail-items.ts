import type { FoldersManager } from '../../card-controller/folders/manager';
import type { ViewManagerEpoch } from '../../card-controller/view/types';
import { getUpFolderItem } from '../navigation';

export const hasThumbnailItems = (
  viewManagerEpoch: ViewManagerEpoch,
  foldersManager?: FoldersManager | null,
): boolean =>
  !!viewManagerEpoch.manager.getView()?.queryResults?.getResultsCount() ||
  (!!foldersManager && !!getUpFolderItem({ viewManagerEpoch, foldersManager }));
