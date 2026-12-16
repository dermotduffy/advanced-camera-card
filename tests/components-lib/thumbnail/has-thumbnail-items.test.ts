import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { FoldersManager } from '../../../src/card-controller/folders/manager';
import type { ViewManagerEpoch } from '../../../src/card-controller/view/types';
import { hasThumbnailItems } from '../../../src/components-lib/thumbnail/has-thumbnail-items';
import { QuerySource } from '../../../src/query-source';
import { UnifiedQuery } from '../../../src/view/unified-query';
import type { View } from '../../../src/view/view';
import { createCardAPI, createFolder } from '../../test-utils';
import { createView, createViewWithMedia } from '../../view/test-utils';

const createEpoch = (view: View): ViewManagerEpoch => {
  const api = createCardAPI();
  vi.mocked(api.getViewManager().getView).mockReturnValue(view);
  return { manager: api.getViewManager() };
};

const createSubfolderView = (): View => {
  const query = new UnifiedQuery({
    nodes: [{ source: QuerySource.Folder, folder: createFolder(), path: [{}, {}] }],
  });
  return createView({ query });
};

const createFoldersManagerWithParent = (): FoldersManager => {
  const foldersManager = mock<FoldersManager>();
  foldersManager.getUpQuery.mockReturnValue({
    source: QuerySource.Folder,
    folder: createFolder(),
    path: [{}],
  });
  return foldersManager;
};

describe('hasThumbnailItems', () => {
  it('should have items when the view has results', () => {
    expect(hasThumbnailItems(createEpoch(createViewWithMedia()))).toBe(true);
  });

  it('should have no items without results', () => {
    expect(hasThumbnailItems(createEpoch(createView()), mock<FoldersManager>())).toBe(
      false,
    );
  });

  it('should have no items for a subfolder without a folders manager', () => {
    expect(hasThumbnailItems(createEpoch(createSubfolderView()))).toBe(false);
  });

  it('should have an item for an empty subfolder that can go up', () => {
    expect(
      hasThumbnailItems(
        createEpoch(createSubfolderView()),
        createFoldersManagerWithParent(),
      ),
    ).toBe(true);
  });
});
