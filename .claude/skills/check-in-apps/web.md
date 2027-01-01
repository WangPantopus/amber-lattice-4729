# Web

From `frontend/apps/web`, with your backend's port and a free web port:

`NEXT_PUBLIC_API_URL=http://localhost:<api> NEXT_PUBLIC_APP_URL=http://localhost:<web> ./node_modules/.bin/next dev -p <web>`

The backend's `APP_URL` must be the same web address (`localhost`, not `127.0.0.1`). Then open it in the built-in browser.
The preview tool can read the main checkout's `.claude/launch.json` instead of your worktree's, so for a worktree run the
command in the background and stop it by its port.

- The first load of a page compiles for up to a minute. Wait about 5 seconds after the sign-in form appears before typing.
- Several people at once: `localhost`, `a.localhost` and `b.localhost` keep separate cookies. List them in the backend's
  `APP_URLS` and start Next with `-H <name>.localhost`.
- Check phone width as well as desktop. Business pages have two layouts: `/<username>` and `/b/<username>`.
- Types: `./node_modules/.bin/tsc --noEmit`. `scripts/typecheck-gate.mjs` passes without checking when `pnpm` isn't on PATH.
- Switch answers are remembered in localStorage per address: clear it after turning a switch off in the database.
- Scripted checks: the repo's Playwright with `chromium.launch({ channel: 'chrome' })`. Set a default timeout, press "Got
  it" on the first-visit dialog, and set the location again before each step that posts.
- A map without a key: set `NEXT_PUBLIC_MAPBOX_TOKEN` to a made-up value and have Playwright answer every `mapbox.com`
  request, the style with an empty one. The flat fallback hides faults.
- Try touch gestures in Safari on a simulator too; Chrome holds back a finger's first 15 pixels and Safari doesn't.
- Pulse: also check a person with no home and no shared location, and a quiet area.
