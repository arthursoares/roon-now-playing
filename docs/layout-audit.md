# Layout behavior audit

This is a behavior map of the 15 registered layout IDs (`packages/shared/src/index.ts`), not a claim that every layout implements every global control identically or has confirmed compatibility on every device. `NowPlaying.vue` selects the renderer; Admin and Screen Configuration own the setting pickers. No layout IDs or stored settings are migrated.

## Layout matrix

| ID / picker label | Purpose, metadata and artwork | Facts / responsive intent | Background, font family, font scale, artwork scale |
|---|---|---|---|
| `detailed` / Detailed | Artwork beside title, artist, album and progress. | Responsive split composition; no facts. | All backgrounds; font family and scale, artwork scale. |
| `minimal` / Minimal | Classic full-bleed album art, title/artist overlay and progress; picker calls the classic black option **Full artwork**. | Screen-filling composition; no facts. | Picker offers Full artwork plus nine dynamic effects. Four legacy values (`white`, `dominant`, `gradient-radial`, `gradient-linear`) are accepted aliases for classic artwork but not offered. Dynamic choices intentionally replace the cover backdrop. Font family and scale apply; artwork scale does not. |
| `fullscreen` / Fullscreen | Centered fit artwork, no track text overlay. | Fit-to-screen; no facts. | All backgrounds; font family; font scale only affects empty/no-playback presentation; no artwork scale. |
| `ambient` / Ambient | Artwork with full track information on an artwork-color-aware canvas. | Adapts for large/10-foot displays; no facts. | All backgrounds; font family and scale, artwork scale. |
| `cover` / Cover | Centered cover, subtle shadow and artwork crossfade. | Cover-first, adapts to viewport; no facts. | All backgrounds and artwork scale; no text for font settings to affect. |
| `facts-columns` / Facts Columns | Artwork, metadata, progress and fact column. | Facts provider required; responsive columns. | All backgrounds, including dynamic; font family and scale, artwork scale. Dynamic text/progress contrast variables are wired. |
| `facts-overlay` / Facts Overlay | Unfiltered full-artwork backdrop with facts and track information overlaid. | Facts provider required; full-bleed composition. | Background picker is not offered; backdrop is fixed. Stored background remains intact and takes effect on compatible layouts. Font family and scale apply; no artwork scale. |
| `facts-carousel` / Facts Carousel | Blurred artwork backdrop, rotating large fact and compact now-playing chip. | Facts provider required; large-display legibility. | Background picker is not offered; backdrop is fixed. Stored background remains intact and takes effect on compatible layouts. Font family and scale apply; no artwork scale. |
| `boxset` / Box Set | Detailed's composition with the disc's own cover as the main artwork, the box set's cover under the details, a disc line, and a source and format badge from library details. No album rating or favorite heart, whatever the Ratings and favorites switch says; it keeps reading library details when that switch is off. Single-disc albums look like Detailed with the badge. | Responsive split composition; larger cover at 3:2 and wider; portrait limits both covers so the details stay on screen. Not in the default tap cycle. No facts. | All backgrounds; font family and scale, artwork scale. |
| `basic` / Basic | Artwork, title, artist, album and progress; intended for legacy browsers. | Portrait/landscape adaptation; no facts. | Only black, white, and dominant are supported. Any other stored or URL background value renders black; it is not overwritten. Font family and scale, artwork scale. Avoid CSS `gap`, `aspect-ratio`, and `backdrop-filter` here. |
| `album-wall` / Album Wall | Current album hero plus recent album history, metadata and artwork. | Responsive history presentation; no facts. | All backgrounds; font family and scale; artwork scale does not resize the wall. |
| `album-gallery` / Album Gallery | Covers-only mosaic from recent album history. | Viewport-adaptive mosaic; no facts. | Fixed neutral backdrop; no background picker offered. Stored background is retained and applies on compatible layouts. Font family is only visible in the empty-state or placeholder text; font scale and artwork scale do not apply. |
| `vu` / VU | Dedicated stereo needle meters with compact now-playing strip. | Instrument view; no facts. | All backgrounds; font family and scale; artwork scale does not control stage or strip artwork. |
| `spectrum` / Spectrum | Dedicated 24-band spectrum analyzer with compact now-playing strip. | Instrument view; no facts. | All backgrounds; font family and scale; artwork scale does not control stage or strip artwork. |

“All backgrounds” means the global background options in `packages/shared/src/index.ts`; the shared client classification helper and `DynamicBackground.vue` handle dynamic variants where applicable. Font family selection is distinct from font scale: the font picker can affect the layout's inherited typeface even when it has no font-scale-dependent text. Screen configuration persists a background selection even while a fixed/restricted layout is active; a layout can ignore that selection without erasing it.

All layouts other than Basic use modern CSS features and are not intended as legacy-browser fallbacks. Basic's core composition does not depend on modern CSS `gap`, `aspect-ratio`, or `backdrop-filter`. Its existing landscape placeholder uses `aspect-ratio` as an enhancement; verify the fallback on a device.

## Shared implementation notes

- Typography tokens live in `packages/client/src/styles/tokens.css`: `--text-*`, `--fluid-*`, line-height and weight tokens. Layouts consume these and `--font-scale` where wired.
- The display root wires global/override values to `--font-scale` and `--artwork-scale`; artwork-scale consumers include Detailed, Ambient, Cover, Basic, and Facts Columns. VU/Spectrum artwork is fixed by its instrument composition.
- `packages/client/src/utils/backgrounds.ts` is the shared background classification helper. Reuse it rather than duplicating category logic.
- Detailed and Facts Columns use dynamic-background text/progress contrast variables. Do not assume every layout has this dynamic contrast behavior.
- Deliberately not consolidated: legacy Basic CSS; Minimal's classic artwork treatment alongside intentional dynamic-effect alternatives; fixed-artwork Facts layouts; Album Gallery's neutral mosaic treatment; and dedicated meter/instrument composition. Similar appearance does not imply identical setting semantics.

## Basic: manual iOS 12 Safari device checklist

This is a test plan, **not a claim that testing has been run**. Serve the production build with `ROON_ENABLED=false` and an isolated `DATA_DIR`, seed playback using the [external API](external-api.md), and connect from an actual iOS 12 device running Safari. Record the device model, iOS/Safari version, results, and screenshots for failures.

1. Open the display in Safari and select `?layout=basic`; confirm it loads without console-visible breakage, with no playback and with a track playing.
2. Verify artwork, placeholder artwork, title, artist, album, progress fill, and changing playback progress.
3. Exercise black, white, and dominant backgrounds, including both light and dark dominant artwork; check text/progress contrast.
4. Open Basic with a URL background outside its supported set (for example `gradient-mesh`); confirm it displays black and that the supplied value is not rewritten.
5. Test portrait and landscape, rotation in both directions, and a narrow/small viewport. Check fit, clipping, vertical scrolling, and text wrapping.
6. Test long title/artist/album strings, missing metadata, missing artwork, paused/stopped playback, and track/artwork changes.
7. Check tap-to-cycle/double-tap zone behavior and interaction lock if used on the device.
8. Confirm the page remains stable after reload and repeated orientation changes. Capture screenshots and compare with expected layout.

## Source pointers

- Registration and background/font enums: `packages/shared/src/index.ts`
- Renderer selection/prop forwarding: `packages/client/src/components/NowPlaying.vue`
- Shared display settings and CSS variables: `packages/client/src/views/NowPlayingView.vue`
- Layout/background/font/artwork-scale pickers: `packages/client/src/views/ScreenConfigView.vue`
- Background helper and dynamic renderer: `packages/client/src/utils/backgrounds.ts`, `packages/client/src/components/DynamicBackground.vue`
- Basic implementation: `packages/client/src/layouts/BasicLayout.vue`
- Shared tokens: `packages/client/src/styles/tokens.css`
