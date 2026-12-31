import type { FoldersManager } from '../card-controller/folders/manager';
import type { FolderQuery } from '../card-controller/folders/types';
import type { ViewManagerEpoch, ViewModifier } from '../card-controller/view/types';
import { folderNavigationSchema } from '../config/schema/folders';
import { localize } from '../localize/localize';
import { ViewFolder, type ViewMedia } from '../view/item';
import { createLastSpan, type UnifiedQuery } from '../view/unified-query';
import type { UnifiedQueryBuilder } from '../view/unified-query-builder';

export interface FolderLocationParameters {
  viewManagerEpoch: ViewManagerEpoch;
  foldersManager: FoldersManager;
}

export interface FolderNavigationParamaters extends FolderLocationParameters {
  builder: UnifiedQueryBuilder;
}

export interface MediaNavigationParamaters {
  viewManagerEpoch: ViewManagerEpoch;

  modifiers?: ViewModifier[];
}

/**
 * The view's folder query, or null if it does not have exactly one.
 */
const getSingleFolderQuery = (query?: UnifiedQuery | null): FolderQuery | null => {
  const folderQueries = query?.getFolderQueries();
  return folderQueries?.length === 1 ? folderQueries[0] : null;
};

const getUpQuery = (options: FolderLocationParameters): FolderQuery | null => {
  const query = options.viewManagerEpoch.manager.getView()?.query;
  const folderQuery = getSingleFolderQuery(query);
  if (!folderQuery) {
    return null;
  }

  // Going up shows the folder alone. Restricted navigation does not offer that
  // where camera media is listed too, as it would drop that media.
  if (
    folderQuery.folder.navigation !== folderNavigationSchema.enum.unrestricted &&
    query?.getMediaQueries().length
  ) {
    return null;
  }

  return options.foldersManager.getUpQuery(folderQuery);
};

const setFolderView = (
  folderQuery: FolderQuery,
  options: FolderNavigationParamaters,
): void => {
  const manager = options.viewManagerEpoch.manager;
  manager
    .setViewByParametersWithExistingQuery({
      params: {
        query: options.builder.buildFolderQuery(
          folderQuery,
          createLastSpan(manager.getQueryChunkSize()),
        ),
      },
    })
    .catch(() => {});
};

export const navigateUp = (options?: FolderNavigationParamaters | null): void => {
  if (!options) {
    return;
  }

  const upQuery = getUpQuery(options);
  if (!upQuery) {
    return;
  }

  setFolderView(upQuery, options);
};

export const navigateDownIntoFolder = (
  item: ViewFolder,
  options?: FolderNavigationParamaters | null,
): void => {
  if (!options) {
    return;
  }

  const downQuery = options.foldersManager.getDownQuery(item);
  if (!downQuery) {
    return;
  }

  setFolderView(downQuery, options);
};

export const navigateToMedia = (
  media: ViewMedia,
  options?: MediaNavigationParamaters | null,
): void => {
  const manager = options?.viewManagerEpoch.manager;
  const view = manager?.getView();

  if (!manager || !view?.queryResults || !options) {
    return;
  }

  const newResults = view.queryResults
    .clone()
    .selectResultIfFound((result) => media.isSameAs(result));

  const cameraID = media.getCameraID();
  manager.setViewByParameters({
    params: {
      view: 'media',
      queryResults: newResults,
      ...(cameraID && { camera: cameraID }),
    },
    modifiers: options?.modifiers,
  });
};

export const getUpFolderItem = (
  options?: FolderLocationParameters | null,
): ViewFolder | null => {
  if (!options) {
    return null;
  }

  const upQuery = getUpQuery(options);

  return upQuery
    ? new ViewFolder(upQuery.folder, upQuery.path, {
        icon: 'mdi:arrow-up-left',
        title: localize('common.up'),
      })
    : null;
};
