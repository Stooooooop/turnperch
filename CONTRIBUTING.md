# Contributing to TurnPerch

[Report a problem](https://github.com/Stooooooop/turnperch/issues/new?template=feedback.md) with a synthetic timeline. Tell us what was happening in each session, what you saw in TurnPerch and what you expected. Never attach agent logs, live screenshots, SQLite files or personal state.

Use Node.js 22.16+ on the 22.x line or a supported 24.x release. Run `npm test` and `npm run demo` from a checkout. No install step is needed. For a status change, start with a failing case in `tests/engine.test.cjs`. Use a fresh temporary directory and set all source paths explicitly. Include an unrelated event and the next turn to check for stale status.

- `src/events.cjs` interprets individual records. Keep unknown signals conservative.
- `src/sources.cjs` discovers local files and the optional Work catalog. Keep reads bounded and local.
- `src/opencode.cjs` reads local SQLite status metadata. Test both schemas with synthetic data and keep database access read-only.
- `docs/flock.js` and `docs/flock.css` draw the Mac and browser birds. `win/Wire.cs` draws their Windows counterparts. A bird must target a session ID even when rows reorder.
- `src/monitor.cjs` computes counts, review marks and alerts. The desktop shells speak newline-delimited JSON over standard streams.
- `docs/index.html` runs as an offline example and in the Mac web view. Check both languages, keyboard use and a 360 px viewport. Use text nodes for all project data.
- `mac/` and `win/` contain the two desktop hosts. Include build and smoke results for the platform you changed.

Keep a pull request focused on one behavior. Note which platforms you did and did not try. No agent hooks, background uploads, secrets or destructive actions are needed for tests.
