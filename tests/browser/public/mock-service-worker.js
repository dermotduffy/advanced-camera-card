/**
 * A worker only sees the requests of the pages it controls: their requests go to
 * the worker first, which answers them (here, with fakes) or passes them on to
 * the network.
 *
 * This is Mock Service Worker's own worker, plus one thing it does not do: take
 * control of a page when the page asks.
 *
 * A worker takes control of the pages already open when it first starts. Every
 * test file runs in a page of its own, and a page opened later than that should
 * come under the worker's control as it loads. Chromium and WebKit do this.
 * Firefox does not: the page reports the worker as its controller, but its
 * requests go straight to the network, so nothing the tests fake is served.
 * Claiming the page puts it under the worker's control in every browser.
 *
 * See tests/browser/mock-service-worker.ts, which asks.
 */

importScripts('./mockServiceWorker.js');

addEventListener('message', (event) => {
  if (event.data === 'CLAIM_CLIENTS') {
    event.waitUntil(
      self.clients.claim().then(() => event.ports[0]?.postMessage('CLIENTS_CLAIMED')),
    );
  }
});
