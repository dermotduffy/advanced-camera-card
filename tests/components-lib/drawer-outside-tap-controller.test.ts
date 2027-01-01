import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { DrawerOutsideTapController } from '../../src/components-lib/drawer-outside-tap-controller';
import { isHoverableDevice } from '../../src/utils/basic';
import { appendToBody, createLitElement } from '../test-utils';

vi.mock('../../src/utils/basic', () => ({
  isHoverableDevice: vi.fn(),
}));

// @vitest-environment jsdom
describe('DrawerOutsideTapController', () => {
  const create = (options?: { hoverable?: boolean; pinned?: boolean }) => {
    vi.mocked(isHoverableDevice).mockReturnValue(options?.hoverable ?? false);

    const host = Object.assign(createLitElement(), {
      open: true,
      pinned: options?.pinned ?? false,
    });
    appendToBody(host);

    const controller = new DrawerOutsideTapController(host);
    controller.hostConnected();

    // The controller's window listeners outlive this test file.
    onTestFinished(() => controller.hostDisconnected());

    return { host, controller };
  };

  const tap = (element: Element): void => {
    element.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
  };

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('should add itself to the host', () => {
    const { host, controller } = create();
    expect(host.addController).toHaveBeenCalledWith(controller);
  });

  it('should close the drawer on a tap outside', () => {
    const { host } = create();
    tap(document.body);
    expect(host.open).toBe(false);
  });

  it('should not close the drawer on a tap inside', () => {
    const { host } = create();
    const content = document.createElement('div');
    host.append(content);
    tap(content);
    expect(host.open).toBe(true);
  });

  it('should not close a pinned drawer', () => {
    const { host } = create({ pinned: true });
    tap(document.body);
    expect(host.open).toBe(true);
  });

  it('should not close the drawer on a device with hover', () => {
    const { host } = create({ hoverable: true });
    tap(document.body);
    expect(host.open).toBe(true);
  });

  it('should stop closing the drawer when disconnected', () => {
    const { host, controller } = create();
    controller.hostDisconnected();
    tap(document.body);
    expect(host.open).toBe(true);
  });
});
