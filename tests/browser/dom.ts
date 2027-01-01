import { vi } from 'vitest';
import { userEvent } from 'vitest/browser';

import { HOLD_SECONDS } from '../../src/const';
import { sleep } from '../../src/utils/sleep';

// `querySelectorAll` does not look inside a shadow root, so a full search has
// to step through them a level at a time. The node's own root counts because a
// Lit element renders into that, not into its children.
const getImmediateShadowRoots = (root: ParentNode): ShadowRoot[] => {
  const roots = root instanceof Element && root.shadowRoot ? [root.shadowRoot] : [];
  for (const child of root.querySelectorAll('*')) {
    if (child.shadowRoot) {
      roots.push(child.shadowRoot);
    }
  }
  return roots;
};

/**
 * Get every shadow root at or below an element.
 */
export const getAllShadowRoots = (root: ParentNode): ShadowRoot[] =>
  getImmediateShadowRoots(root).flatMap((child) => [child, ...getAllShadowRoots(child)]);

/**
 * Search an element and every shadow root beneath it. The card nests its own
 * components several roots deep, and neither the source tree nor the node
 * suite has a helper for this.
 */
export const deepQuery = <T extends Element = Element>(
  root: ParentNode,
  selector: string,
): T | null => {
  const direct = root.querySelector<T>(selector);
  if (direct) {
    return direct;
  }
  for (const child of getImmediateShadowRoots(root)) {
    const found = deepQuery<T>(child, selector);
    if (found) {
      return found;
    }
  }
  return null;
};

/**
 * Every match for a selector across an element and the shadow roots beneath it,
 * for asking how many of something the card rendered rather than whether it
 * rendered any.
 */
export const deepQueryAll = <T extends Element = Element>(
  root: ParentNode,
  selector: string,
): T[] => [
  ...root.querySelectorAll<T>(selector),
  ...getImmediateShadowRoots(root).flatMap((child) => deepQueryAll<T>(child, selector)),
];

// `userEvent.keyboard` is given one string naming every key to press, in which
// a name of more than one character is wrapped in braces (`{Escape}`) and a
// single character stands for itself.
// See: https://vitest.dev/guide/browser/interactivity-api.html#userevent-keyboard
const asKeyboardInput = (key: string): string => (key.length === 1 ? key : `{${key}}`);

export const pressKey = async (key: string): Promise<void> =>
  await userEvent.keyboard(asKeyboardInput(key));

export const holdKey = async (key: string): Promise<void> =>
  await userEvent.keyboard(`{${key}>}`);

export const releaseKey = async (key: string): Promise<void> =>
  await userEvent.keyboard(`{/${key}}`);

export const pressTab = async (): Promise<void> => await userEvent.tab();

/**
 * Press Tab until the page reaches the state the caller is waiting for,
 * reporting whether it got there. `maximumPresses` is a runaway guard rather
 * than a count: a page that never reaches that state fails the caller instead
 * of tabbing forever.
 */
export const tabUntil = async (
  isReached: () => boolean,
  maximumPresses: number,
): Promise<boolean> => {
  for (let press = 0; press < maximumPresses; ++press) {
    await pressTab();
    if (isReached()) {
      return true;
    }
  }
  return false;
};

/**
 * Wait for the animations of an element and all its ancestors to finish, as an
 * ancestor's animation also moves the element (e.g. a popup that is opening).
 * The ancestors include those outside the element's own shadow root.
 */
export const waitForAllAnimations = async (element: Element): Promise<void> => {
  let node: Node | null = element;
  while (node) {
    const animations = node instanceof Element ? node.getAnimations() : [];

    await Promise.allSettled(
      animations
        // An animation that repeats forever (e.g. a spinner) never finishes.
        .filter(
          (animation) => animation.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((animation) => animation.finished),
    );

    if (node instanceof ShadowRoot) {
      node = node.host;
    } else {
      // Slotted content moves with the slot rather than with its own parent
      // (e.g. the card within its expanded dialog).
      node = (node instanceof Element && node.assignedSlot) || node.parentNode;
    }
  }
};

/**
 * Click an element with a real pointer, which is the only kind that carries the
 * browser's own behavior: the press moves focus, and an element that stops the
 * press doing so leaves it where it was.
 *
 * The browser drops a click when the element moves between the press and the
 * release. This method waits for animations -- the test should first wait for
 * anything else that moves the element (e.g. media that loads above it).
 */
export const clickElement = async (element: Element): Promise<void> => {
  // Ensure the element is not moving.
  await waitForAllAnimations(element);

  await userEvent.click(element);
};

export const hoverElement = async (element: Element): Promise<void> =>
  await userEvent.hover(element);

export const waitForFrame = async (): Promise<void> =>
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const waitForHold = async (): Promise<void> => {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(HOLD_SECONDS * 1000);
  } else {
    await sleep(HOLD_SECONDS);
  }
};

/**
 * Press an element and keep holding it until the card takes the press as a
 * hold.
 *
 * Assembled from events rather than driven with a real pointer, because
 * `userEvent` offers whole gestures only (click, hover, drag) and none of them
 * stops between the press and the release.
 */
export const holdElement = async (element: HTMLElement): Promise<void> => {
  // Composed as well as bubbling: a real press crosses the shadow boundaries
  // between an element and whatever is listening above it.
  const press = { bubbles: true, composed: true };
  element.dispatchEvent(new MouseEvent('mousedown', press));

  await waitForHold();

  element.dispatchEvent(new MouseEvent('mouseup', press));

  // The card takes the click, not the mouseup, as the end of a press (and
  // carries the clickcount).
  element.dispatchEvent(new MouseEvent('click', { ...press, detail: 1 }));
};

/**
 * Send a `pointerdown` to an element without moving a real pointer, so the page
 * stays scrolled where the test left it: `clickElement` scrolls its target into
 * view before pressing it.
 *
 * The browser does nothing of its own with a press it did not itself deliver,
 * so what follows is only what the card's own listener does.
 */
export const dispatchPointerDown = (element: Element): void => {
  element.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, composed: true }),
  );
};

/**
 * The element painted on top at a point, looking inside shadow roots.
 * `document.elementFromPoint` answers with the outermost custom element over
 * the point rather than the element within it that was drawn there, so each
 * shadow root is asked in turn what it holds at the same point.
 */
export const getElementAtPoint = (x: number, y: number): Element | null => {
  let element = document.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const within = element.shadowRoot.elementFromPoint(x, y);
    if (!within || within === element) {
      break;
    }
    element = within;
  }
  return element;
};

/**
 * Whether an outline is being drawn on an element that has focus.
 * `:focus-visible` cannot answer this: it matches focus taken by script even
 * where no indicator is drawn.
 */
export const isFocusIndicatorDrawn = (element: Element): boolean => {
  const style = getComputedStyle(element);
  return (
    element.matches(':focus') &&
    style.outlineStyle !== 'none' &&
    parseFloat(style.outlineWidth) > 0
  );
};

/**
 * Whether the browser supports the `focusVisible` focus option, which older
 * Chrome and Safari accept but ignore. Asked of a detached element, which the
 * browser reads the options from without moving focus anywhere.
 */
export const doesBrowserSupportFocusVisible = (): boolean => {
  let read = false;

  document.createElement('div').focus({
    get focusVisible(): boolean {
      read = true;
      return false;
    },
  });

  return read;
};

/**
 * The element that actually has focus. `document.activeElement` names the
 * outermost shadow host in the way, since focus is reported per tree.
 */
export const getFocusedElement = (): Element | null => {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) {
    focused = focused.shadowRoot.activeElement;
  }
  return focused;
};
