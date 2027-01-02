import type { PreservedFrame } from '../../src/utils/preserved-frame-store';

export const createPreservedFrame = (
  options?: Partial<PreservedFrame>,
): PreservedFrame => ({
  url: 'data:image/jpeg;base64,frame',
  date: new Date(),
  ...options,
});
