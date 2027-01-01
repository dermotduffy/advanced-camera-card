import type { ReactiveController, ReactiveControllerHost } from 'lit';

import { isHoverableDevice } from '../utils/basic.js';

interface DrawerHost extends ReactiveControllerHost, HTMLElement {
  open: boolean;
  pinned: boolean;
}

// Closes a drawer on a tap outside of it, for devices without hover: a pointer
// that can hover closes the drawer by leaving it, but a touch never does.
export class DrawerOutsideTapController implements ReactiveController {
  private _host: DrawerHost;
  private readonly _isHoverableDevice = isHoverableDevice();

  constructor(host: DrawerHost) {
    this._host = host;
    host.addController(this);
  }

  public hostConnected(): void {
    // Capture phase, as card controls may stop the propagation of events.
    window.addEventListener('pointerdown', this._handlePointerdown, { capture: true });
  }

  public hostDisconnected(): void {
    window.removeEventListener('pointerdown', this._handlePointerdown, {
      capture: true,
    });
  }

  private _handlePointerdown = (ev: Event): void => {
    if (
      !this._isHoverableDevice &&
      this._host.open &&
      !this._host.pinned &&
      !ev.composedPath().includes(this._host)
    ) {
      this._host.open = false;
    }
  };
}
