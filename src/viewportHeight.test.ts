import { afterEach, expect, it } from 'vitest';
import { SHORT_SCREEN_PX, trackVisibleHeight } from './viewportHeight';

const root = document.documentElement;

afterEach(() => {
  // @ts-expect-error removing the stand-in
  delete window.visualViewport;
  root.removeAttribute('data-short');
});

it('marks the screen as short while the keyboard is up, but not when zoomed in', () => {
  const vv = Object.assign(new EventTarget(), { height: 640, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  trackVisibleHeight();
  expect(root.hasAttribute('data-short')).toBe(false);
  vv.height = SHORT_SCREEN_PX - 1;
  vv.dispatchEvent(new Event('resize'));
  expect(root.hasAttribute('data-short')).toBe(true);
  expect(root.style.getPropertyValue('--vvh')).toBe(`${SHORT_SCREEN_PX - 1}px`);
  vv.scale = 2;
  vv.dispatchEvent(new Event('resize'));
  expect(root.hasAttribute('data-short')).toBe(false);
});
