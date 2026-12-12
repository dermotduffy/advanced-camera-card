import type { Page } from 'playwright/test';

/**
 * Wait, so that a person watching the recording sees the result of the last step.
 */
export const pauseForViewer = async (page: Page): Promise<void> => {
  await page.waitForTimeout(1500);
};
