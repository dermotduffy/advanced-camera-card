import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import type { FoldersManager } from '../../../src/card-controller/folders/manager';
import {
  createMediaNotification,
  createNoMediaNotification,
} from '../../../src/components-lib/notification/media';
import { createCameraManager, createStore } from '../../camera-manager/test-utils';

describe('createMediaNotification', () => {
  it('should put the title in the body when there is no detail', () => {
    const notification = createMediaNotification({
      icon: 'mdi:alert-circle',
      title: 'Streaming server error',
    });
    expect(notification.body).toEqual({
      icon: 'mdi:alert-circle',
      text: 'Streaming server error',
    });
    expect(notification.heading).toBeUndefined();
  });

  it('should default the icon to a generic alert icon', () => {
    const notification = createMediaNotification({
      title: 'Streaming server error',
    });
    expect(notification.body?.icon).toBe('mdi:alert-circle');
  });

  it('should omit the icon when it is null', () => {
    const notification = createMediaNotification({
      icon: null,
      title: 'Awaiting live view',
    });
    expect(notification.body?.icon).toBeUndefined();
  });

  it('should append the target title to the text', () => {
    const notification = createMediaNotification({
      icon: 'mdi:alert-circle',
      title: 'Streaming server error',
      targetTitle: 'Front Door',
    });
    expect(notification.body?.text).toBe('Streaming server error: Front Door');
  });

  it('should use a heading when detail is present', () => {
    const notification = createMediaNotification({
      icon: 'mdi:alert-circle',
      title: 'Configuration error',
      detail: 'No endpoint',
    });
    expect(notification.heading).toEqual({
      icon: 'mdi:alert-circle',
      text: 'Configuration error',
    });
    expect(notification.body?.text).toBe('No endpoint');
  });

  it('should use a heading with target title when detail is present', () => {
    const notification = createMediaNotification({
      icon: 'mdi:camera',
      title: 'Configuration error',
      targetTitle: 'Front Door',
      detail: 'No endpoint',
    });
    expect(notification.heading?.text).toBe('Configuration error: Front Door');
    expect(notification.body?.text).toBe('No endpoint');
  });

  it('should include the troubleshooting link', () => {
    const notification = createMediaNotification({
      icon: 'mdi:alert-circle',
      title: 'X',
    });
    expect(notification.link?.title).toBe('Check troubleshooting');
    expect(notification.link?.url).toBeTruthy();
  });

  it('should omit the troubleshooting link when troubleshooting is false', () => {
    const notification = createMediaNotification({
      icon: 'mdi:alert-circle',
      title: 'X',
      troubleshooting: false,
    });
    expect(notification.link).toBeUndefined();
  });

  it('should show a spinner by default', () => {
    const notification = createMediaNotification({
      icon: 'mdi:alert-circle',
      title: 'X',
    });
    expect(notification.in_progress).toBe(true);
  });

  it('should omit the spinner when not retrying', () => {
    const notification = createMediaNotification({
      icon: 'mdi:alert-circle',
      title: 'X',
      inProgress: false,
    });
    expect(notification.in_progress).toBeUndefined();
  });
});

describe('createNoMediaNotification', () => {
  it('should use the generic no-media title when not loading', () => {
    const notification = createNoMediaNotification({ cameraID: null });
    expect(notification.body).toEqual({
      icon: 'mdi:multimedia',
      text: 'No media to display',
    });
    expect(notification.in_progress).toBeUndefined();
    expect(notification.link).toBeUndefined();
  });

  it('should use the awaiting-media title and spinner while loading', () => {
    const notification = createNoMediaNotification({
      cameraID: null,
      inProgress: true,
      inFolderView: true,
    });
    expect(notification.body).toEqual({
      icon: 'mdi:multimedia',
      text: 'Waiting for media to load',
    });
    expect(notification.in_progress).toBe(true);
  });

  it('should report no folders configured in an empty folder view', () => {
    const cameraManager = createCameraManager(
      createStore([{ cameraID: 'camera.default' }]),
    );
    vi.mocked(cameraManager.getCameraMetadata).mockReturnValue({
      title: 'Office',
      icon: { icon: 'mdi:cctv' },
    });
    const foldersManager = mock<FoldersManager>();
    foldersManager.hasFolders.mockReturnValue(false);

    const notification = createNoMediaNotification(
      { cameraID: null, inFolderView: true },
      cameraManager,
      foldersManager,
    );

    expect(notification.body).toEqual({
      icon: 'mdi:folder-off',
      text: 'No folders configured',
    });
    expect(notification.in_progress).toBeUndefined();
    expect(cameraManager.getCameraMetadata).not.toHaveBeenCalled();
  });

  it('should use the generic no-media title when folders are configured', () => {
    const cameraManager = createCameraManager(
      createStore([{ cameraID: 'camera.office' }]),
    );
    vi.mocked(cameraManager.getCameraMetadata).mockReturnValue({
      title: 'Office',
      icon: { icon: 'mdi:cctv' },
    });
    const foldersManager = mock<FoldersManager>();
    foldersManager.hasFolders.mockReturnValue(true);

    const notification = createNoMediaNotification(
      { cameraID: 'camera.office', inFolderView: true },
      cameraManager,
      foldersManager,
    );

    expect(notification.body).toEqual({
      icon: 'mdi:multimedia',
      text: 'No media to display: Office',
    });
    expect(cameraManager.getCameraMetadata).toHaveBeenCalledWith('camera.office');
  });

  it('should use the generic no-media title outside a folder view', () => {
    const foldersManager = mock<FoldersManager>();
    foldersManager.hasFolders.mockReturnValue(false);

    const notification = createNoMediaNotification(
      { cameraID: null },
      undefined,
      foldersManager,
    );

    expect(notification.body?.text).toBe('No media to display');
    expect(foldersManager.hasFolders).not.toHaveBeenCalled();
  });

  it('should use the generic no-media title when no folder manager is available', () => {
    const notification = createNoMediaNotification({
      cameraID: null,
      inFolderView: true,
    });
    expect(notification.body?.text).toBe('No media to display');
  });
});
