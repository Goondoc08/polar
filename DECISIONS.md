# Decisions

Choices made where the spec was silent, each with one line of reasoning. Newest sections at the bottom.

## Setup

- **Project lives in the `Polar` folder beside the spec.** The spec file is `French trainer build spec.md`, not `SPEC.md`; it was left as is.
- **Vite + React 19 + TypeScript, Vitest with jsdom and fake-indexeddb.** Closest match to "local-first React PWA with Dexie"; tests need no browser.
- **`vite-plugin-pwa` generates the service worker and manifest.** Least hand-written PWA code; app shell is precached so the installed app opens offline.
- **Hash routing and `base: './'`.** The build works from any static host or subfolder without server rewrites.
- **Official `@anthropic-ai/sdk` with `dangerouslyAllowBrowser`, key stored in the `settings` table.** I could not find the mixtape builder to copy; this is the SDK's supported direct-from-browser route.
- **Display face is Limelight (bundled via `@fontsource`), body is the system sans stack.** One art deco face, no network font request, session text stays plain.
