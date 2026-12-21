import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { CameraManager } from '../../../src/camera-manager/manager';
import type { FoldersManager } from '../../../src/card-controller/folders/manager';
import {
  getMediaTargetTitle,
  getQuerySourceTitle,
} from '../../../src/components-lib/notification/source-title';
import { QuerySource } from '../../../src/query-source';
import { UnifiedQuery } from '../../../src/view/unified-query';
import { createCameraManager, createStore } from '../../camera-manager/test-utils';
import { createFolder } from '../../test-utils';
import {
  createEventQuery,
  createFolderQuery,
  createReviewQuery,
} from '../../view/test-utils';

const CAMERA_TITLES: Record<string, string> = { office: 'Office', hall: 'Hall' };

const createTitledCameraManager = (cameraIDs: string[] = []): CameraManager => {
  const cameraManager = createCameraManager(
    createStore(cameraIDs.map((cameraID) => ({ cameraID }))),
  );
  vi.mocked(cameraManager.getCameraMetadata).mockImplementation((cameraID) =>
    CAMERA_TITLES[cameraID]
      ? { title: CAMERA_TITLES[cameraID], icon: { icon: 'mdi:cctv' } }
      : null,
  );
  return cameraManager;
};

const createTitledFoldersManager = (): FoldersManager => {
  const foldersManager = mock<FoldersManager>();
  foldersManager.getFolder.mockImplementation((id) =>
    id === 'clips' ? createFolder({ id, title: 'Clips' }) : null,
  );
  return foldersManager;
};

describe('getQuerySourceTitle', () => {
  it('should name a camera by its title', () => {
    expect(
      getQuerySourceTitle(QuerySource.Camera, 'office', createTitledCameraManager()),
    ).toBe('Office');
  });

  it('should name a folder by its title', () => {
    expect(
      getQuerySourceTitle(
        QuerySource.Folder,
        'clips',
        createTitledCameraManager(),
        createTitledFoldersManager(),
      ),
    ).toBe('Clips');
  });

  it.each([
    ['camera', QuerySource.Camera, 'garage'],
    ['folder', QuerySource.Folder, 'archive'],
  ])('should name a %s without a title by its ID', (_name, source, id) => {
    expect(
      getQuerySourceTitle(
        source,
        id,
        createTitledCameraManager(),
        createTitledFoldersManager(),
      ),
    ).toBe(id);
  });

  it('should name a source by its ID without its manager', () => {
    expect(getQuerySourceTitle(QuerySource.Camera, 'office')).toBe('office');
  });
});

describe('getMediaTargetTitle', () => {
  it('should name every camera and folder that the query covers, cameras first', () => {
    const query = new UnifiedQuery({
      nodes: [
        createFolderQuery('clips'),
        createEventQuery('office'),
        createEventQuery('hall'),
        createReviewQuery('office'),
        createFolderQuery('clips'),
      ],
    });

    expect(
      getMediaTargetTitle(
        { query, cameraID: 'office' },
        createTitledCameraManager(),
        createTitledFoldersManager(),
      ),
    ).toBe('Office, Hall, Clips');
  });

  it('should name the camera when there is no query', () => {
    expect(
      getMediaTargetTitle({ cameraID: 'hall' }, createTitledCameraManager(['office'])),
    ).toBe('Hall');
  });

  it('should name the camera when the query covers no cameras or folders', () => {
    expect(
      getMediaTargetTitle(
        { query: new UnifiedQuery(), cameraID: 'hall' },
        createTitledCameraManager(),
      ),
    ).toBe('Hall');
  });

  it('should name the default camera when there is neither a query nor a camera', () => {
    expect(getMediaTargetTitle({}, createTitledCameraManager(['office']))).toBe(
      'Office',
    );
  });

  it('should return null when there is nothing to name', () => {
    expect(getMediaTargetTitle({}, createTitledCameraManager())).toBeNull();
  });
});
