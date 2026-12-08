import type { ReactiveControllerHost } from 'lit';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { CachedValueController } from '../../src/components-lib/cached-value-controller';

const createController = <T>(
  ...args: ConstructorParameters<typeof CachedValueController<T>>
): CachedValueController<T> => {
  const controller = new CachedValueController<T>(...args);

  // The controller's refresh timer outlives this test file.
  onTestFinished(() => controller.hostDisconnected());
  return controller;
};

// @vitest-environment jsdom
describe('CachedValueController', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should not restart timer on hostUpdate if not connected', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const calculateValue = vi.fn().mockReturnValue(42);
    let refreshSeconds: number | null = 10;

    const controller = createController(host, {
      getTimerSeconds: () => refreshSeconds,
      calculateValue,
    });

    Object.defineProperty(host, 'isConnected', { get: () => false });

    refreshSeconds = 20;
    controller.hostUpdate();
    expect(controller.hasTimer()).toBeFalsy();
  });

  it('should not restart timer if unchanged on hostUpdate', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const calculateValue = vi.fn().mockReturnValue(42);
    const refreshSeconds: number | null = 10;

    const controller = createController(host, {
      getTimerSeconds: () => refreshSeconds,
      calculateValue,
    });

    Object.defineProperty(host, 'isConnected', { get: () => true });

    // This starts the timer as isConnected is true
    controller.hostConnected();

    const startTimerSpy = vi.spyOn(controller, 'startTimer');

    controller.hostUpdate();

    // Should not restart since refreshSeconds hasn't changed
    expect(startTimerSpy).not.toHaveBeenCalled();
  });

  it('should construct', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const controller = createController(host, {
      getTimerSeconds: () => 10,
      calculateValue: vi.fn(),
    });

    expect(controller).toBeTruthy();
  });

  it('should have timer', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const calculateValue = vi.fn();
    const onTimerStart = vi.fn();
    const onTimerStop = vi.fn();

    vi.useFakeTimers();

    const controller = createController(host, {
      getTimerSeconds: () => 10,
      calculateValue,
      onTimerStart,
      onTimerStop,
    });

    controller.startTimer();
    expect(onTimerStart).toHaveBeenCalled();

    calculateValue.mockReturnValue(3);
    vi.runOnlyPendingTimers();
    expect(calculateValue).toHaveBeenCalled();
    expect(host.requestUpdate).toHaveBeenCalled();
    expect(controller.getValue()).toBe(3);

    calculateValue.mockReturnValue(4);
    vi.runOnlyPendingTimers();
    expect(calculateValue).toHaveBeenCalled();
    expect(host.requestUpdate).toHaveBeenCalled();
    expect(controller.getValue()).toBe(4);

    expect(controller.hasTimer()).toBeTruthy();

    controller.stopTimer();
    expect(onTimerStop).toHaveBeenCalled();

    calculateValue.mockReset();
    vi.runOnlyPendingTimers();
    expect(calculateValue).not.toHaveBeenCalled();
  });

  it('should clear value', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();

    vi.useFakeTimers();

    const controller = createController(host, {
      getTimerSeconds: () => 10,
      calculateValue: vi.fn().mockReturnValue(42),
    });
    controller.startTimer();

    vi.runOnlyPendingTimers();
    expect(controller.getValue()).equal(42);

    controller.clearValue();
    expect(controller.getValue()).toBeNull();
  });

  it('should record when the value was last updated', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();

    vi.useFakeTimers({ now: new Date('2026-12-07T15:58:18Z') });

    const controller = createController(host, {
      getTimerSeconds: () => null,
      calculateValue: vi.fn().mockReturnValue(42),
    });
    expect(controller.getUpdateTime()).toBeNull();

    controller.updateValue();
    expect(controller.getUpdateTime()).toEqual(new Date('2026-12-07T15:58:18Z'));

    vi.advanceTimersByTime(5000);
    controller.updateValue();
    expect(controller.getUpdateTime()).toEqual(new Date('2026-12-07T15:58:23Z'));
  });

  it('should forget the update time when the value is cleared', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const controller = createController(host, {
      getTimerSeconds: () => null,
      calculateValue: vi.fn().mockReturnValue(42),
    });

    controller.updateValue();
    controller.clearValue();

    expect(controller.getUpdateTime()).toBeNull();
  });

  it('should connect and disconnect host', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const onTimerStart = vi.fn();
    const onTimerStop = vi.fn();

    const controller = createController(host, {
      getTimerSeconds: () => 10,
      calculateValue: vi.fn().mockReturnValue(43),
      onTimerStart,
      onTimerStop,
    });

    controller.hostConnected();
    expect(controller.getValue()).equal(43);
    expect(onTimerStart).toHaveBeenCalled();
    expect(host.requestUpdate).toHaveBeenCalled();

    controller.hostDisconnected();
    expect(controller.getValue()).toBeNull();
    expect(onTimerStop).toHaveBeenCalled();
  });

  it('should call timer refresh callback on each timer refresh before updateValue', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const calculateValue = vi.fn().mockReturnValue('value');
    const onTimerRefresh = vi.fn();

    vi.useFakeTimers();

    const controller = createController(host, {
      getTimerSeconds: () => 5,
      calculateValue,
      onTimerRefresh,
    });

    controller.startTimer();

    vi.runOnlyPendingTimers();
    expect(onTimerRefresh).toHaveBeenCalledTimes(1);
    expect(calculateValue).toHaveBeenCalledTimes(1);

    vi.runOnlyPendingTimers();
    expect(onTimerRefresh).toHaveBeenCalledTimes(2);
    expect(calculateValue).toHaveBeenCalledTimes(2);
  });

  it('should not call timer refresh callback on manual updateValue', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const calculateValue = vi.fn().mockReturnValue('value');
    const onTimerRefresh = vi.fn();

    const controller = createController(host, {
      getTimerSeconds: () => 5,
      calculateValue,
      onTimerRefresh,
    });

    controller.updateValue();
    expect(calculateValue).toHaveBeenCalledTimes(1);
    expect(onTimerRefresh).not.toHaveBeenCalled();
  });

  it('should not update the value or call the timer refresh callback on a skipped timer refresh', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const calculateValue = vi.fn().mockReturnValue('first');
    const onTimerRefresh = vi.fn();
    let skip = false;

    vi.useFakeTimers();

    const controller = createController(host, {
      getTimerSeconds: () => 5,
      calculateValue,
      onTimerRefresh,
      shouldSkipTimerRefresh: () => skip,
    });
    controller.hostConnected();

    skip = true;
    calculateValue.mockReturnValue('second');
    vi.runOnlyPendingTimers();

    expect(controller.getValue()).toBe('first');
    expect(onTimerRefresh).not.toHaveBeenCalled();

    skip = false;
    vi.runOnlyPendingTimers();

    expect(controller.getValue()).toBe('second');
    expect(onTimerRefresh).toHaveBeenCalledTimes(1);
  });

  it('should restart timer with new interval on hostUpdate', () => {
    const host = mock<ReactiveControllerHost & HTMLElement>();
    const calculateValue = vi.fn().mockReturnValue(42);
    let refreshSeconds: number | null = null;

    const controller = createController(host, {
      getTimerSeconds: () => refreshSeconds,
      calculateValue,
    });

    vi.useFakeTimers();
    Object.defineProperty(host, 'isConnected', { get: () => true });
    controller.hostConnected();
    expect(controller.hasTimer()).toBeFalsy();

    refreshSeconds = 20;
    controller.hostUpdate();

    // Timer should have been restarted. Fast forward 15 seconds. If it didn't
    // restart, it would fire at 10 seconds. Since it restarted at 20 seconds,
    // it shouldn't fire at 15 seconds.
    calculateValue.mockClear();
    vi.advanceTimersByTime(15 * 1000);
    expect(calculateValue).not.toHaveBeenCalled();

    vi.advanceTimersByTime(5 * 1000);
    expect(calculateValue).toHaveBeenCalled();

    // Now set it to null -> stops timer
    refreshSeconds = null;
    controller.hostUpdate();
    expect(controller.hasTimer()).toBeFalsy();

    // Now set it to 0 -> stops timer
    refreshSeconds = 0;
    controller.hostUpdate();
    expect(controller.hasTimer()).toBeFalsy();

    // Now set it to negative -> stops timer
    refreshSeconds = -1;
    controller.hostUpdate();
    expect(controller.hasTimer()).toBeFalsy();
  });
});
