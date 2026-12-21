# Changelog

All notable changes to this project will be documented in this file.

## [1.14.0] - 2026-12-21

### Added

- Native iPad and Apple TV clients with Bonjour discovery or manual server setup (#77).
- Album Wall and Album Gallery rotate covers every five seconds on the web, Apple TV and iPad. The current album stays pinned, and Reduce Motion stops rotation (#79).

### Changed

- The server remembers up to 120 played albums per zone, up from 12, and caches Roon artwork even when no display is connected. Displays show each cover only once (#79).
- MilkDrop on Apple devices shuffles eight native presets, switching every 20 seconds with a 2.7-second crossfade (#78).

### Fixed

- Apple clients now show the selected visualizer scene, advance playback progress between updates and rotate facts at the configured interval (#78).

### Update

Use Docker image `ghcr.io/arthursoares/roon-now-playing:1.14.0`. Preserve `/app/config` and `/app/cache` with Docker volumes. The album limit does not cap artwork cache disk usage.

## [1.13.0] - 2026-12-20

### Added

- `GET /api/admin/display-options` lists supported layouts, fonts, backgrounds, and visualizer scenes.
- **Box Set layout**: Detailed for multi-disc albums. It shows the playing disc's own cover with the box set's cover under the details, a disc line such as "Disc 3 · Sessions and Demos", and a badge with the source and format ("Qobuz · FLAC 24-bit / 96 kHz", "Library · DSD128"). Single-disc albums look like Detailed with the badge. It has no ratings or favorites and isn't in the default tap cycle. The disc and format come from the internal library reader, which keeps working for Box Set when **Ratings and favorites** is off.

### Changed

- Library details are read as soon as the zone arrives instead of after the reader's fixed two-second settle time.

### Update

- For automatic display option discovery, update both the server and the [Home Assistant integration](https://github.com/arthursoares/roon-now-playing-hass/releases/tag/v1.1.0) once. Restart Home Assistant after updating the integration via HACS.

## [1.12.0] - 2026-12-06

### Added

- **Visualizer layout**: Twelve audio-reactive scenes driven by the meter helper, including cover-based scenes, VU and spectrum scenes, retro vacuum-fluorescent displays, a 3D terrain, and MilkDrop presets. Choose the scene and render quality (Performance, Balanced, or Full) per display in Admin, or with `?scene=` and `?renderScale=`, which take precedence. The renderer loads only when the layout opens. Browsers without WebGL2 show the artwork fallback.
- **Experimental USB DAC meters**: Dedicated VU and Spectrum layouts, and compact meters in Detailed and Ambient (`?signal=stereo` or `?signal=spectrum`).
- **Audio meter helper** (`roon-audio-signal` 0.1.0): A Linux helper on the playback device reads the PCM already going to the USB DAC and sends only levels, spectrum bands, and the DAC format. Roon's playback path is unchanged. Register one helper per Roon output in Admin, which shows each helper's machine name, address, last contact, and DAC format and can pause, resume, or disable it. The helper can find the server through DNS-SD (`--discover`) and installs as a bus-scoped systemd unit that can be turned off locally. The ARM64 bundle for this release, with its SHA-256 file, is attached to the GitHub release.
- **Up Next, ratings, and favorites**: Themes show the next track, album rating, and album and track favorites from Roon. Ratings are read-only and come from a bundled reader for Roon's internal library API. A per-screen **Ratings and favorites** switch hides them while keeping Up Next.
- **ChatGPT subscription facts**: The standard build includes **OpenAI (ChatGPT subscription)**. Sign in from Admin with a browser callback; tokens stay on the server.

### Changed

- Admin and Screen Configuration offer only the backgrounds each layout can use and explain fixed backdrops without overwriting the saved preference. Basic is limited to Black, White, and Dominant Color.
- Refresh the OpenAI model pickers, recommending GPT-6 Luna, and update the optional Codex runtime to 0.173.0.
- Isolate subsecond progress updates so playback ticks no longer rerender the display and its layout.

### Fixed

- Accept ChatGPT subscription event streams sent without a content type. Previously every subscription facts request failed.
- Close WebSocket and HTTP connections during shutdown, with a bounded fallback, so the server stops promptly with displays connected.
- Keep Admin observers out of display naming, persistence, and display-targeted operations.
- Restore palette-based text and progress contrast in Detailed and Facts Columns. Long Facts Columns facts scroll and fade instead of overlapping the track metadata.

### Upgrade notes

- Keep existing configuration and artwork volumes. Older screen settings load with the new defaults: ratings and favorites on, and the default visualizer scene and quality.
- Audio meters are off by default. Set `AUDIO_SIGNAL_ENABLED=true`, register one helper per Roon output in Admin, and install its token on the playback device. See `docs/audio-signal-pilot.md`. With Linux host networking, remove the port mapping and use the app's `PORT`.
- Run the helper bundle attached to this release with the 1.12.0 server. Its `BUILD-INFO` records the matching app version and revision. It targets AArch64 Linux with glibc and `libcurl.so.4`; it was tested on DietPi with a Topping D10s at 44.1 and 192 kHz. Native DSD isn't supported.
- Ratings and favorites use Roon's internal library API, which the public extension API does not expose. They have been checked on one Core with a single profile and may change with Core updates. If the reader cannot load, the server starts without it.
- The subscription provider uses ChatGPT's experimental backend and stores credentials under `DATA_DIR/openai-oauth`. Keep that volume private. See `docs/openai-subscription.md`.

## [1.11.0] - 2026-09-06

### Added

- **ChatGPT (Codex) facts provider**: Opt in to a separate runtime, connect an account by device code, and research artist/album facts with source links shown in all three facts layouts. API-key providers remain independently selectable, with no automatic fallback.
- **Reusable album research**: Share one research job across matching tracks and displays; retain album research for 30 days and selected track facts for 72 hours. Account changes isolate cached research. Track-specific facts remain restricted to their matching title.
- **Cache-aware Admin testing**: Get Facts uses the display cache path; Research Again and Generate Fresh Facts explicitly request fresh work. Show cache status, source links, elapsed time, and available research usage metrics.

### Changed

- Refresh the OpenAI model picker and defaults, migrate old app model choices to Luna, and expose reasoning and recommended output limits while retaining custom prompts, model IDs, and explicitly saved ceilings.
- Share API-provider facts through one persistent server cache and deduplicate matching in-flight requests across displays. Bound request deadlines and discard failed or truncated responses.
- Open independent research source pages concurrently while preserving attribution and the existing fact-pool size.
- Remove automatic screenshot CI; keep local visual review commands and Quality, Docker, and optional Codex runtime checks.

### Fixed

- Keep Album Gallery dense, deduplicate album history, and place the current album first.
- Reduce progress rendering work with transforms; preserve interpolation across redundant metadata while resetting correctly for same-title track changes.
- Re-arm login expiry when a timer fires before its wall-clock deadline, so pending sign-in still expires without another browser request.

### Upgrade notes

- Keep existing configuration and artwork volumes. Old API-provider cache entries without generation-setting provenance are discarded once and may regenerate on first playback.
- The regular Docker image does not include Codex. Build with `docker-compose.codex.yml` to enable account-backed research; preserve its separate private `codex-account` volume. See `docs/codex-device-login.md`.
- Account controls use the existing Admin access model, with no separate Codex token. Model access depends on the connected account; source links record attribution rather than independently verifying every claim.

## [1.10.0] - 2026-09-05

### Added

- **Album Wall and Album Gallery**: Show the current album with recent listening history, or fill the viewport with covers only. Store the last 12 distinct artist/album pairs per zone from Roon and external sources, retaining history across restarts.
- **Smart Idle and night dimming**: Optional clock, black-screen, or selected-layout idle presentations after a configurable pause/stop delay; return on playback or wake gestures. Scheduled dimming follows the display's local time and affects the page, not device power or hardware brightness.
- **Per-display tap lock**: Disable layout taps and zone double-taps from Admin or screen configuration while retaining Smart Idle wake gestures. Persist and replay the setting; clear its local preference on display reset.
- **Configurable facts output limit**: Advanced Settings accepts 1–65,536 output tokens for all four providers, retaining 1024 for existing configurations. Explicit truncation is reported before parsing or caching; provider/model limits still apply.
- Project website and expanded unit, API, WebSocket, and browser regression coverage.

### Fixed

- Malformed facts responses no longer blank the display. Recover supported formatting mistakes conservatively, validate response/cache shapes, and keep artwork and metadata visible on failures. Local generation works without a key when the model server allows it.
- Do not log raw provider responses or exception details that may contain credentials.
- Apply font scaling to Basic text and the Fullscreen idle message.
- Give rapid double-taps a 275 ms window before changing the layout; cancel pending taps when locking or unmounting.
- Replay all saved display overrides, including cleared defaults, before persisting a reconnecting display's state.
- Ignore stale asynchronous facts/palette results and clear timers when tracks or views change.
- Honor `DATA_DIR` for global display settings and accept external-source base64 artwork through the existing cache.

### Upgrade notes

- Preserve existing configuration/artwork volumes. Smart Idle, night dimming, and tap locking are off by default; album history fills from playback after upgrading.
- Protected source configuration changes and key rotation now require the current key in `X-API-Key`. The Admin Sources page accepts it. Rotation immediately invalidates the old key; see `docs/external-api.md` for filesystem recovery.
- Repository guidance now lives in `AGENTS.md`; the obsolete assistant framework and duplicated summaries were removed.

### Thanks

- @leolobato for tap controls and font scaling (#18, #19).
- @MikeO3 for detailed local-model reports and @lmgithu for OpenRouter reports and the output-limit request (#14, #16).
- @webbrain-one for the parsing-recovery investigation and proposal (#21).

## [1.9.0] - 2026-06-17

### Added

- **Server-authoritative per-screen config**: Each display's settings (layout, font, background, zone, font/artwork scale, enabled layouts) are stored per device on the server and pushed to the display on connect, so configuration persists across reloads and stays consistent across reconnects. Includes a remote "reset" that clears a screen and reloads it.
- **Resolution-aware fluid typography**: The type scale now scales continuously with the display (`clamp` + container-query units) instead of capping around 1400px, so text stays correctly proportioned from tablets up to 1080p and 4K. Composes with artwork scaling and adaptive contrast.
- **GPT-5 family** support for AI facts (`gpt-5`, `gpt-5-mini`, `gpt-5-nano`); the OpenAI provider now uses `max_completion_tokens` (required by GPT-5 / o-series models).
- **Visual approval matrix**: `pnpm test:e2e:matrix` renders every layout × background at the approved review resolutions (iPad-landscape, TV-1080p, TV-4K); `pnpm run review:gallery` (interactive flag-for-review gallery) and `pnpm run review:pack` (contact sheets). A "Visual Approval Matrix" GitHub Actions workflow uploads them as artifacts on every PR.

### Changed

- **Refreshed LLM models**: Anthropic IDs updated to the current generation (`claude-haiku-4-5` default, `claude-sonnet-4-6`, `claude-opus-4-8`); refreshed OpenAI and OpenRouter options. The retired `claude-sonnet-4-20250514` default was removed.
- **Facts Carousel** redesigned: the rotating fact is now large type directly on the blurred background (no small card) with a compact now-playing chip, sized for legibility on TVs.
- **Basic layout** album artwork now scales with the viewport on large displays (previously capped at ~500px), while still honoring the per-screen artwork-scale override.

### Fixed

- Reconnecting displays no longer lose their saved settings (stored config was overwritten before it could be re-applied), and admin connections no longer overwrite a display's stored settings.
- Server runtime state in `DATA_DIR` (including `roonstate.json` pairing tokens) is no longer tracked in git; `*.example.json` templates are provided instead.
- Removed a dead poll on the per-screen config page that spammed `404`s for offline screens.

## [1.8.0] - 2026-04-07

### Added

- **Artwork Scale Control**: New global slider (50–100%) in admin Display Settings to control album cover size across layouts. Applies to Detailed, Ambient, Basic, Cover, and Facts Columns layouts. Layouts using artwork as a full-screen background (Fullscreen, Minimal, Facts Overlay, Facts Carousel) are not affected.

- **Per-Screen Overrides in Admin Panel**: Font Scale and Artwork Scale override sliders directly on each screen card in the main admin view. Check the box to override the global setting for that screen.

- **Layout Cycling Control**: Per-screen configuration to select which layouts participate in tap-to-cycle. Available on the per-screen config page (`/admin/screen/:name`).

- **Per-Screen Artwork Scale Override**: Override the global artwork scale on individual screens from the per-screen config page.

### Fixed

- **iPad Portrait Layout**: Ambient and Facts Columns layouts no longer show side-by-side mode on iPads in portrait. Added `min-aspect-ratio: 1/1` guard to all `min-width` media queries so landscape-only layouts are never triggered on tall viewports.

- **Artwork Centering**: Album artwork now resizes from the center (not top-left or top-center) when the artwork scale is adjusted.

- **Artwork Scale in Landscape**: The artwork scale slider now works in both portrait and landscape orientations. Previously, landscape media queries overrode the scale with fixed values.

- **Basic Layout Portrait Space**: Removed fixed `max-width: 400px` constraint that prevented artwork from using available space on iPad portrait. Layout now uses `--artwork-scale` for responsive sizing.

### Changed

- Runtime config files (`packages/server/config/`) are now gitignored to avoid tracking environment-specific state.

## [1.7.3] - 2026-03-28

### Fixed

- **DetailedLayout tablet portrait**: Use stacked layout for tablets in portrait mode
- **Adaptive text contrast**: Use WCAG contrast ratios for text readability on colored backgrounds
- **Admin panel**: Fix duplicate screens appearing in client list

## [1.7.1] - 2026-02-10

### Fixed

- **Roon pairing now persists across Docker container restarts**. Previously, `node-roon-api` wrote its auth tokens to `config.json` in the working directory (`/app/config.json`), which fell outside the mounted `/app/config/` volume. Added custom `set_persisted_state`/`get_persisted_state` callbacks to redirect Roon state into `./config/roonstate.json`, inside the Docker volume.

- **Client friendly names now persist in Docker**. Changed `clientNames.ts` default `DATA_DIR` from `'.'` to `'./config'` so `client-names.json` lands inside the mounted volume alongside other config files.

- **Roon extension display version** updated from `1.5.1` to `1.7.1` (was stale).

## [1.7.0] - 2026-02-09

### Added

- **Self-Service Welcome Screen**: New displays show a clean welcome screen with their auto-generated friendly name and a QR code linking to their config page. Replaces the Roon-specific "Waiting for Roon Core..." message.

- **Auto-Generated Friendly Names**: Screens automatically receive a memorable name on first connect (e.g., `gentle-fox-17`, `calm-falcon-3`). Names are persisted across reconnects. Admins can rename anytime.

- **Per-Screen Config Page** (`/admin/screen/:name`): A focused, mobile-friendly page for configuring a single display. Scan the QR code from your phone to land directly on the right screen's settings — zone, layout, font, and background.

- **Roon Optional Mode** (contributed by @leolobato): Set `ROON_ENABLED=false` to run without Roon entirely. The app runs in external-sources-only mode — no Roon discovery, no "Waiting for Roon" screen. Includes:
  - `RoonClient` is nullable throughout the server
  - `roon_enabled` flag sent to clients via WebSocket
  - Admin panel shows "Connected (External only)" status
  - Docker Compose files updated with commented `ROON_ENABLED` option

- **Screen Lookup API**: New `GET /api/admin/screens/:friendlyName` endpoint to resolve a screen by its friendly name.

- **Name Validation**: Friendly name uniqueness check and 50-character length limit on rename.

### Changed

- Welcome screen now works for all users (Roon, API-only, or no sources yet)
- Admin panel connection label is Roon-aware ("Connected", "Waiting for Roon", or "Connected (External only)")
- Updated README with new onboarding flow, Roon-optional docs, and updated project structure

## [1.6.0] - 2026-02-02

### Added

- **Configurable Typography**: All layouts now have CSS custom properties for font sizes and line heights at the top of their style sections. This makes it easy to adjust typography without hunting through CSS rules.
  - Variables include: `--font-title`, `--font-artist`, `--font-fact`, `--line-height-title`, etc.
  - Each layout has a clearly marked "TYPOGRAPHY CONFIGURATION" block

- **E2E Visual Testing**: Added Playwright-based end-to-end testing for layout validation
  - Screenshot capture tests for all 9 layouts across multiple viewports
  - Layout constraint tests to verify facts column alignment
  - Smoke tests to catch rendering errors
  - Configured viewports: TV 1080p, TV 4K, iPad, Android tablet, various monitors

### Changed

- **Improved Font Scaling**: Increased `clamp()` max values for better readability on 4K displays
- **Tighter Line Heights**: Reduced line spacing for more compact text on smaller viewports (1080p, iPad)
- **Facts Column Alignment**: Fixed vertical alignment issues where facts column extended below artwork

### Layouts Updated

- FactsColumnsLayout
- AmbientLayout
- MinimalLayout
- DetailedLayout
- FactsOverlayLayout
- FactsCarouselLayout

## [1.5.1] - Previous Release

See git history for earlier changes.
