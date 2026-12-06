// Shared building blocks for the original Butterchurn scenes.
//
// Signal texture (`sampler_spectrum`, 32×2 RGBA, see signalModel.ts):
//   row 0, x 0–23  R level, G peak hold, B slow level (bass first)
//   row 0, x 24/25 left/right VU: R needle, G needle max hold, B clip lamp
//   row 1, x 0–23  cover palette ordered warm→cool, one colour per band
// COVER_SIZE / COVER_OFFSET come from the cover geometry (tunable, see ../tuning.ts) and must match the 'under'
// overlay CSS in VisualizerLayout.vue.
// Screen coordinates: v = 0 is the top in both the warp (uv_orig) and comp (uv) passes.

import { DEFAULT_COVER_OFFSET, DEFAULT_COVER_SIZE } from '../tuning';

/** A number as a GLSL float literal ("8" → "8.0"); rounded so float noise never reaches the shader text. */
export function glsl(value: number): string {
  const text = String(Number(value.toFixed(6)));
  return /[.e]/.test(text) ? text : `${text}.0`;
}

/** A number as an EEL literal, rounded the same way. */
export function eel(value: number): string {
  return String(Number(value.toFixed(6)));
}

export interface CoverGeometry {
  coverSize?: number;
  coverOffset?: number;
}

export interface ButterchurnPreset {
  version: number;
  baseVals: Record<string, number>;
  shapes: object[];
  waves: object[];
  init_eqs_eel: string;
  frame_eqs_eel: string;
  pixel_eqs_eel: string;
  warp: string;
  comp: string;
}

const off = { baseVals: { enabled: 0 }, init_eqs_eel: '', frame_eqs_eel: '' };
const offWave = { ...off, point_eqs_eel: '' };
const base: Record<string, number> = {
  decay: 0.96, gammaadj: 1.4, echo_alpha: 0, wrap: 0, darken_center: 0, warp: 0, zoom: 1, rot: 0,
  mv_a: 0, ob_size: 0, ob_a: 0, ib_size: 0, ib_a: 0, wave_a: 0, brighten: 0, darken: 0, solarize: 0, invert: 0,
};

export function definePreset({ baseVals, frame = '', pixel = '', warp, comp }: {
  baseVals: Record<string, number>;
  frame?: string;
  pixel?: string;
  warp: string;
  comp: string;
}): ButterchurnPreset {
  return {
    version: 2,
    baseVals: { ...base, ...baseVals },
    shapes: [off, off, off, off],
    waves: [offWave, offWave, offWave, offWave],
    init_eqs_eel: '',
    frame_eqs_eel: frame,
    pixel_eqs_eel: pixel,
    warp,
    comp,
  };
}

/** Common GLSL: signal/cover samplers plus the shared cover geometry. */
export const buildHeader = ({ coverSize = DEFAULT_COVER_SIZE, coverOffset = DEFAULT_COVER_OFFSET }: CoverGeometry = {}) => `
uniform sampler2D sampler_cover;
uniform sampler2D sampler_spectrum;
vec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }
vec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }
float inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }
float barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }
float barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }
float barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }
// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).
const vec2 COVER_OFFSET = vec2(0.0, ${glsl(coverOffset)});
const float COVER_SIZE = ${glsl(coverSize)};
vec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }
float vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }
float vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }
float vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }
vec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }
// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).
vec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }
vec3 bandColor(float i) { return palette(i / 23.0); }
vec3 coverTint(float x) { return palette(x); }
vec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }
`;

export const header = buildHeader();
