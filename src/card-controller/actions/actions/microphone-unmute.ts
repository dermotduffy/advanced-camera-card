import type { ReadonlyDeep } from 'type-fest';

import type { GeneralActionConfig } from '../../../config/schema/actions/custom/general';
import type { CardActionsAPI } from '../../types';
import { AdvancedCameraCardAction } from './base';

export class MicrophoneUnmuteAction extends AdvancedCameraCardAction<
  ReadonlyDeep<GeneralActionConfig>
> {
  public async execute(api: CardActionsAPI): Promise<void> {
    await super.execute(api);

    const microphoneManager = api.getMicrophoneManager();
    const callManager = api.getCallManager();

    // In half-duplex mode talking is the only use of a call, so the first press
    // opens one, which then stays open to make later presses instant.
    if (
      api.getConfigManager().getConfig()?.live.microphone.mode === 'half_duplex' &&
      !callManager.isActive()
    ) {
      const muteGeneration = microphoneManager.getMuteGeneration();
      if (
        !(await callManager.start()) ||
        // Released while the call was opening.
        microphoneManager.getMuteGeneration() !== muteGeneration
      ) {
        return;
      }
    }

    await microphoneManager.unmute();
  }
}
