# Album Wall and Roon API prototype handoff

Continue on `research/roon-api-enhancements`. The branch starts from `810b881`. The separate worktree was used for the prototype, so a dirty `main` checkout may contain other work.

Resume with “Continue the Roon Album Wall prototype from `HANDOFF.md` on `research/roon-api-enhancements`.”

The design and compatibility follow-up is tracked in [issue #56](https://github.com/arthursoares/roon-now-playing/issues/56).

Open `/preview/album-wall` for the native display comparison. Choose **Prototype → Live** and the Roon zone you want. **Original** uses the existing Album Wall for the same zone. The separate `/preview/roon` page is the earlier data mock.

## What works

- The paired extension supplies current playback, artwork, seek position, zone history, and up to two **Up Next** tracks. The queue subscription is shared by previews of the same zone. The first entry in the raw Roon queue snapshot was verified to be the current track and is skipped for Up Next.
- **Previous** shows one track above the current title after the local server observes a track change on that zone. It is in memory and starts empty after a server restart, zone removal, or Core replacement.
- **Roon profile** displays a timestamped snapshot of up to 24 Roon plays. **This zone** displays covers from the playback the app observed on the selected zone. The profile export has no zone attribution or artwork keys.
- **Details** reads the playing or paused track’s favorite state and its album’s star rating. It uses the official selected zone ID to resolve the current transport item and then the exact current track and album in the internal graph. It verifies the playback profile and checks that playback and Core session identity still match before returning the result. The preview labels profile and album-metadata ratings separately. Tags remain sample data.

The [implementation and research notes](docs/plans/roon-api-enhancements.md) describe the evidence and the alternatives considered.

## Run locally

From the Now Playing worktree, use the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
VITE_ROON_ENHANCEMENTS_PREVIEW=true pnpm build
```

For live library Details, build the existing [Roon internal API SDK](https://github.com/arthursoares/roon-api-reverse-engineering/tree/c3bdc4c02bd09a5b2abdbd4a34e672ee6dd337ee/roon-internal-api) at `c3bdc4c02bd09a5b2abdbd4a34e672ee6dd337ee`. In that checkout’s `roon-internal-api` directory, run `npm ci` and `npm run build`.

Use an absolute local data directory and the absolute path to the SDK build. The built Express app serves both the preview and API on the same origin.

```sh
export PREVIEW_DATA_DIR=/absolute/path/to/local-preview-data
export ROON_PREVIEW_LIBRARY_SDK=/absolute/path/to/roon-internal-api/dist/index.js
mkdir -p "$PREVIEW_DATA_DIR"
HOST=127.0.0.1 PORT=3000 ROON_ENABLED=true \
  DATA_DIR="$PREVIEW_DATA_DIR" ARTWORK_CACHE_DIR="$PREVIEW_DATA_DIR/artwork" \
  ROON_PREVIEW_PROFILE_HISTORY=true pnpm start
```

Open [the Album Wall preview](http://127.0.0.1:3000/preview/album-wall). If using fresh local pairing state, enable the extension in Roon Settings → Extensions. Check `GET /api/health` for `roon_connected: true`. The app uses the trusted SDK path only when explicitly configured on a loopback-bound server. Opening **Details** performs a short-lived internal read. A Core or track change invalidates any pending result.

Profile history is optional. Reuse an existing private snapshot if available. To create a fresh one, run the sibling SDK’s bounded read-only history exporter for the intended profile and normalize its JSONL output into `$PREVIEW_DATA_DIR/profile-history.json`. Use `capturedAt` and `events` at the root and an optional verified `profileLabel`. Each event needs ISO timestamps in `playedAt`, plus `artist`, `title`, and an optional `album`. Keep at most 24 events and store the file with mode `0600`. The preview shows the snapshot time and reports when the profile name is unavailable.

For a display-only rehearsal, start with `ROON_ENABLED=false`, omit the optional SDK and profile snapshot settings, and select **Sample**. The build flag adds the preview URLs without adding a template to the normal display picker.

## Verification

- `pnpm lint`, `pnpm typecheck`, the opt-in production build, and the 733-test unit suite passed.
- The stock Album Wall and Album Gallery matrix passed 84 cases in an isolated Roon-disabled fixture runtime. Playwright also checked the preview on portrait and landscape iPad, 1080p, and 4K.
- The paired Core supplied two upcoming items, a 24-play profile snapshot, a previous track after a natural transition, and a real album rating and filled heart for a current track. Playwright confirmed the live library response and no playback or library mutation requests. Live queue changes were covered with fixtures for insert/remove deltas.

Pairing state, runtime snapshots, and raw Core evidence live outside the branch. Keep the ignored `e2e/screenshots/album-wall-preview/` directory local. It contains scratch browser checks, screenshots, and logs from this run. Refresh the browser and recheck the selected zone and loaded metadata when resuming.

## Pick up here

1. Compare **Original** and **Prototype** with a rated album, a favorited track, and a second zone. Validate the listening-distance layout with **Details** closed and expanded.
2. Verify live library reads across additional Core versions, profiles, and streaming sources before treating the internal reader as a supported dependency. In particular, check actual profile-rating overrides and a live queue delta during normal playback.
3. Decide whether to turn the prototype into a selectable layout and whether profile history should refresh automatically. Keep track hearts and album ratings read-only unless defining a separate authorized write path.
