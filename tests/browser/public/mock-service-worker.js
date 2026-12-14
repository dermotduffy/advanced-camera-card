/**
 * A worker only sees the requests of the pages it controls: their requests go
 * to the worker first, which answers them (here, with fakes) or passes them on
 * to the network.
 *
 * This is Mock Service Worker's own worker, plus a `CLAIM_CLIENTS` message that
 * makes the worker take control of every open page by calling
 * `clients.claim()`.
 *
 * Why it is needed: Mock Service Worker's worker takes control of the pages
 * already open when it first starts. Every test file runs in a page of its own,
 * so that only covers the first file to start the worker. A page opened later
 * should come under the worker's control as it loads, and in Chromium and
 * WebKit it does. In Firefox it does not: the page reports the worker as its
 * controller, but its requests go straight to the network, so nothing the tests
 * fake is served. `clients.claim()` puts the page under the worker's control in
 * every browser.
 *
 * Each page sends `CLAIM_CLIENTS` once it has started the worker, and waits for
 * the reply: see `claimPage()` in `tests/browser/mock-service-worker.ts`.
 */

importScripts('./mockServiceWorker.js');

addEventListener('message', (event) => {
  if (event.data === 'CLAIM_CLIENTS') {
    event.waitUntil(
      self.clients.claim().then(() => event.ports[0]?.postMessage('CLIENTS_CLAIMED')),
    );
  }
});
