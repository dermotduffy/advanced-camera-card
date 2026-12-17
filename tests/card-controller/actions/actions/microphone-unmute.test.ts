import { describe, expect, it, vi } from 'vitest';

import { MicrophoneUnmuteAction } from '../../../../src/card-controller/actions/actions/microphone-unmute';
import type { CardController } from '../../../../src/card-controller/controller';
import { createConfig } from '../../../config/test-utils';
import { createCardAPI } from '../../../test-utils';

const createAction = (): MicrophoneUnmuteAction =>
  new MicrophoneUnmuteAction(
    {},
    {
      action: 'fire-dom-event',
      advanced_camera_card_action: 'microphone_unmute',
    },
  );

const createHalfDuplexAPI = (options?: { callActive?: boolean }): CardController => {
  const api = createCardAPI();
  vi.mocked(api.getConfigManager().getConfig).mockReturnValue(
    createConfig({ live: { microphone: { mode: 'half_duplex' } } }),
  );
  vi.mocked(api.getCallManager().isActive).mockReturnValue(!!options?.callActive);
  vi.mocked(api.getMicrophoneManager().getMuteGeneration).mockReturnValue(1);
  return api;
};

it('should handle microphone_unmute action', async () => {
  const api = createCardAPI();

  await createAction().execute(api);

  expect(api.getMicrophoneManager().unmute).toHaveBeenCalled();
  expect(api.getCallManager().start).not.toHaveBeenCalled();
});

describe('in half-duplex mode', () => {
  it('should open a call on the first press and then talk', async () => {
    const api = createHalfDuplexAPI();
    vi.mocked(api.getCallManager().start).mockResolvedValue(true);

    await createAction().execute(api);

    expect(api.getCallManager().start).toHaveBeenCalledWith();
    expect(api.getMicrophoneManager().unmute).toHaveBeenCalled();
  });

  it('should talk straight away on an open call', async () => {
    const api = createHalfDuplexAPI({ callActive: true });

    await createAction().execute(api);

    expect(api.getCallManager().start).not.toHaveBeenCalled();
    expect(api.getMicrophoneManager().unmute).toHaveBeenCalled();
  });

  it('should not talk when the call could not be opened', async () => {
    const api = createHalfDuplexAPI();
    vi.mocked(api.getCallManager().start).mockResolvedValue(false);

    await createAction().execute(api);

    expect(api.getMicrophoneManager().unmute).not.toHaveBeenCalled();
  });

  it('should not talk when released while the call was opening', async () => {
    const api = createHalfDuplexAPI();
    vi.mocked(api.getCallManager().start).mockImplementation(async () => {
      // The user lets go mid-connect: a mute request arrives.
      vi.mocked(api.getMicrophoneManager().getMuteGeneration).mockReturnValue(2);
      return true;
    });

    await createAction().execute(api);

    expect(api.getMicrophoneManager().unmute).not.toHaveBeenCalled();
  });
});
