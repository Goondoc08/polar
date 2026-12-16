// Keeps --vvh equal to the height of the screen that is actually visible. When the on-screen
// keyboard opens, full-height screens (.xr-page) shrink to fit above it instead of being pushed
// up out of view, so the prompt stays on screen while typing.
export function trackVisibleHeight(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const apply = () => {
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    // The browser may have panned the page to reveal the focused field; put it back.
    if (window.scrollY !== 0 && document.querySelector('.xr-page')) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  apply();
}
