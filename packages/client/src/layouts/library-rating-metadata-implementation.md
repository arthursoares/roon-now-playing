# Library rating metadata layout note

Render the shared, read-only album row beneath the visible current cover when there is a separate cover. In full-bleed text layouts (Minimal, Facts Overlay, and Facts Carousel), use the existing now-playing text area instead. Album Wall renders the row for its current cover only, never for history tiles; Album Gallery remains a covers-only mosaic. Track hearts stay inline only beside titles that a layout already renders. Omit unavailable fields and preserve the existing no-data compositions. Basic keeps its legacy-compatible CSS conventions.
