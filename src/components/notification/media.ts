import type { TemplateResult } from 'lit';

import type { CameraManager } from '../../camera-manager/manager.js';
import type { FoldersManager } from '../../card-controller/folders/manager.js';
import {
  createMediaNotification,
  createNoMediaNotification,
  type MediaNotificationOptions,
  type NoMediaNotificationOptions,
} from '../../components-lib/notification/media.js';
import { renderNotificationBlock } from './block.js';

// Render the standard media notification block: a short titled heading (with
// the camera name when there is one), an optional longer detail, a
// troubleshooting link, and a retry spinner. See `createMediaNotification`.
export function renderMediaNotification(
  options: MediaNotificationOptions,
): TemplateResult {
  return renderNotificationBlock(createMediaNotification(options));
}

// The viewer/gallery no-media (or awaiting-media) state.
export function renderNoMediaNotification(
  options: NoMediaNotificationOptions,
  cameraManager?: CameraManager,
  foldersManager?: FoldersManager,
): TemplateResult {
  return renderNotificationBlock(
    createNoMediaNotification(options, cameraManager, foldersManager),
  );
}
