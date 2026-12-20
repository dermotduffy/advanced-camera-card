import { mock } from 'vitest-mock-extended';

import type { MediaPlayerController } from '../../../src/types';

export const createMediaPlayerController = (muted = true): MediaPlayerController => {
  const mediaPlayerController = mock<MediaPlayerController>();
  mediaPlayerController.isMuted.mockReturnValue(muted);
  mediaPlayerController.mute.mockResolvedValue();
  mediaPlayerController.unmute.mockResolvedValue();
  return mediaPlayerController;
};
