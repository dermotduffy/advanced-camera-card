import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { clickElement, waitForFrame } from './dom';

describe('clickElement', () => {
  it('should not scroll the page to click an element in a slot that is still animating', async () => {
    const onClick = vi.fn();
    const button = document.createElement('button');
    button.addEventListener('click', onClick);

    // Show the button in a slot within `container`, so that animating
    // `container` moves the button without being its parent.
    const host = document.createElement('div');
    const container = document.createElement('div');
    container.append(document.createElement('slot'));
    host.attachShadow({ mode: 'open' }).append(container);
    host.append(button);
    document.body.append(host);
    onTestFinished(() => host.remove());

    // Make room to scroll both up and down.
    host.style.margin = '1000px 0';
    host.scrollIntoView({ block: 'center' });
    await waitForFrame();

    const onScroll = vi.fn();
    const listening = new AbortController();
    onTestFinished(() => listening.abort());
    window.addEventListener('scroll', onScroll, { signal: listening.signal });

    container.animate([{ transform: 'translateY(100px)' }, {}], { duration: 200 });
    await clickElement(button);

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onScroll).not.toHaveBeenCalled();
  });
});
