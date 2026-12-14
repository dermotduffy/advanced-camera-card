import type { SetupWorker } from 'msw/browser';

// The worker script the tests start: Mock Service Worker's own, plus a
// `CLAIM_CLIENTS` message that makes the worker take control of the open pages.
// See `tests/browser/public/mock-service-worker.js` for why.
//
// Every page must start the worker from this same script: starting it from
// another replaces the worker all the pages share, which has been seen to leave
// `worker.start()` waiting forever.
const WORKER_URL = '/mock-service-worker.js';

/**
 * Ask the worker to take control of this page, and wait until it has.
 */
const claimPage = async (registration: ServiceWorkerRegistration): Promise<void> => {
  const worker = registration.active;
  if (!worker) {
    throw new Error('The mock service worker is not active.');
  }

  const channel = new MessageChannel();
  await new Promise<void>((resolve) => {
    channel.port1.onmessage = () => resolve();
    worker.postMessage('CLAIM_CLIENTS', [channel.port2]);
  });
  channel.port1.close();
};

/**
 * Start a Mock Service Worker that serves this page's requests.
 */
export const startMockServiceWorker = async (worker: SetupWorker): Promise<void> => {
  const registration = await worker.start({
    serviceWorker: { url: WORKER_URL },

    // Everything the page loads for itself -- modules, styles, fixtures -- is
    // left alone.
    onUnhandledRequest: 'bypass',
    quiet: true,
  });
  if (!registration) {
    throw new Error('The mock service worker did not start.');
  }

  await claimPage(registration);
};
