// Full-frame instrument scenes: Horizon bars, twin analog VU meters and the VFD graphic EQ.
import { definePreset, header } from './shared';

const horizonGlsl = `
vec3 horizonBars(vec2 p) {
  float x0 = 0.08; float x1 = 0.92; float baseLine = 0.66; float maxH = 0.48;
  float fx = (p.x - x0) / (x1 - x0);
  if (fx < 0.0 || fx >= 1.0) return vec3(0.0);
  float i = floor(fx * 24.0);
  float local = fract(fx * 24.0);
  float body = step(0.14, local) * step(local, 0.86);
  float h = barSlow(i) * maxH;
  float pk = barPeak(i) * maxH;
  vec3 col = bandColor(i);
  float up = baseLine - p.y;
  float bar = body * step(0.0, up) * step(up, h);
  float cap = body * step(abs(up - pk - 0.01), 0.004);
  float grad = 0.5 + 0.5 * clamp(up / max(h, 0.001), 0.0, 1.0);
  float below = -up;
  float refl = body * step(0.0, below) * step(below, h * 0.6) * (1.0 - below / max(h * 0.6, 0.001)) * 0.3;
  return col * (bar * grad + refl) + vec3(1.0) * cap * 0.9;
}
`;

// 24 bars in the cover's colours; bars leave smoke that rises.
export const horizon = () => definePreset({
  baseVals: { decay: 0.93, gammaadj: 1 },
  frame: `dy = -0.003;`,
  warp: `${header}${horizonGlsl}
 shader_body {
  ret = texture(sampler_main, uv).rgb * 0.925 + horizonBars(uv_orig) * 0.16;
 }`,
  comp: `${header}${horizonGlsl}
 shader_body {
  vec3 bg = vec3(0.012);
  vec3 fb = texture(sampler_main, uv).rgb;
  ret = bg + fb * 0.85 + horizonBars(uv);
  ret *= smoothstep(1.3, 0.35, length(sq(uv)));
 }`,
});

// Face geometry shared with drawVuFaces() in textures.ts: face 2:1, pivot at (0.5, 1.30) of the face, scale radius 0.98 × height, ±48°.
const analogMetersGlsl = `
uniform sampler2D sampler_vuface;
vec3 lamp(vec2 f) {
  float d = length((f - vec2(0.5, 0.9)) * vec2(1.0, 1.7));
  vec3 c = mix(vec3(1.0, 0.97, 0.78), vec3(1.0, 0.66, 0.2), smoothstep(0.05, 0.6, d));
  return mix(c, vec3(0.78, 0.3, 0.07), smoothstep(0.6, 1.1, d)) * 1.08;
}
vec3 meter(vec2 q, vec2 centre, float ch, inout float hit) {
  vec2 size = vec2(0.68, 0.34);
  vec2 f = (q - centre) / size + 0.5;
  vec2 b = (q - centre) / (size + vec2(0.075)) + 0.5;
  if (inside(b) < 0.5) return vec3(0.0);
  hit = 1.0;
  float grain = texture(sampler_noise_hq, q * 9.0).r;
  vec3 col = vec3(0.055 + 0.025 * grain);
  vec2 fd = abs(f - 0.5) - 0.5;
  float rim = max(fd.x * size.x, fd.y * size.y);
  col += vec3(1.0, 0.5, 0.12) * 0.22 * smoothstep(0.022, 0.0, rim);
  if (inside(f) > 0.5) {
    vec3 face = texture(sampler_vuface, vec2((f.x + ch) * 0.5, f.y)).rgb * lamp(f);
    face *= 0.45 + 0.55 * smoothstep(0.0, 0.09, f.y);
    face *= 0.75 + 0.25 * smoothstep(0.0, 0.03, min(f.x, 1.0 - f.x));
    float level = vuNeedle(ch);
    vec2 pivot = centre + vec2(0.0, 0.8 * size.y);
    float a = radians(-48.0 + level * 96.0);
    vec2 dir = vec2(sin(a), -cos(a));
    float len = 0.98 * size.y * 1.04;
    vec2 rel = q - pivot;
    float dist = length(rel - dir * clamp(dot(rel, dir), 0.0, len));
    vec2 relS = rel - vec2(0.012, -0.004);
    float shadow = smoothstep(0.01, 0.0, length(relS - dir * clamp(dot(relS, dir), 0.0, len)));
    face *= 1.0 - 0.22 * shadow;
    face = mix(face, vec3(0.05, 0.04, 0.03), smoothstep(0.0026, 0.0011, dist));
    float sheen = 0.07 * smoothstep(0.5, 0.0, f.y) * smoothstep(0.75, 0.55, f.x + f.y * 0.35);
    col = face + sheen;
  }
  return col;
}
vec3 device(vec2 p) {
  // The meter pair spans 1.525 short-side units; shrink it on narrower screens (e.g. 4:3 iPads) so both housings fit.
  float fit = min(1.0, (aspect.w - 0.08) / 1.525);
  vec2 centre = vec2(0.0, -0.08);
  vec2 q = (sq(p) - centre) / fit + centre;
  float hit = 0.0;
  vec3 col = meter(q, vec2(-0.385, -0.08), 0.0, hit) + meter(q, vec2(0.385, -0.08), 1.0, hit);
  vec3 panel = vec3(0.018, 0.016, 0.015) * (0.8 + 0.4 * (1.0 - p.y));
  return hit > 0.5 ? col : panel;
}
`;

// Two backlit analog meters in a dark housing: warm lamp hotspot, light spilling onto the bezel lip, glass, bloom.
export const analogVu = () => definePreset({
  baseVals: { decay: 0, gammaadj: 1 },
  warp: `${header}${analogMetersGlsl}
 shader_body { ret = device(uv_orig); }`,
  comp: `${header}${analogMetersGlsl}
 shader_body {
  vec3 glow = (texture(sampler_blur1, uv).rgb * scale1 + bias1) * 0.35 + (texture(sampler_blur3, uv).rgb * scale3 + bias3) * 0.55;
  ret = device(uv) + glow;
 }`,
});

// ---------- VFD homage: vacuum fluorescent display graphic EQ (phosphor segments, ghosting, grid mesh, filaments, bloom) ----------
// Layout in display-window coordinates d (0..1, top-left), shared with the label texture drawn in textures.ts.
const vfdDisplayGlsl = (phos: string, accent: string) => `
uniform sampler2D sampler_vfdtext;
uniform sampler2D sampler_vfdlabels;
float segBar(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a; vec2 ba = b - a;
  float t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return smoothstep(0.085, 0.06, length(pa - ba * t));
}
// x: lit segments, y: all segments (for ghosting). Cell p: x 0..1 right, y 0..1 down; slight italic slant.
vec2 seg7(int digit, vec2 p) {
  p.x += (0.5 - p.y) * 0.12;
  p.x = (p.x - 0.5) * 1.5 + 0.5;
  int bits = 0;
  if (digit == 0) bits = 63; else if (digit == 1) bits = 6; else if (digit == 2) bits = 91; else if (digit == 3) bits = 79;
  else if (digit == 4) bits = 102; else if (digit == 5) bits = 109; else if (digit == 6) bits = 125; else if (digit == 7) bits = 7;
  else if (digit == 8) bits = 127; else if (digit == 9) bits = 111;
  float s[7];
  s[0] = segBar(p, vec2(0.28, 0.1), vec2(0.72, 0.1));
  s[1] = segBar(p, vec2(0.84, 0.17), vec2(0.84, 0.43));
  s[2] = segBar(p, vec2(0.84, 0.57), vec2(0.84, 0.83));
  s[3] = segBar(p, vec2(0.28, 0.9), vec2(0.72, 0.9));
  s[4] = segBar(p, vec2(0.16, 0.57), vec2(0.16, 0.83));
  s[5] = segBar(p, vec2(0.16, 0.17), vec2(0.16, 0.43));
  s[6] = segBar(p, vec2(0.28, 0.5), vec2(0.72, 0.5));
  float lit = 0.0; float all = 0.0;
  for (int i = 0; i < 7; i++) {
    all = max(all, s[i]);
    if (((bits >> i) & 1) == 1) lit = max(lit, s[i]);
  }
  return vec2(lit, all);
}
vec3 vfd(vec2 p) {
  vec3 PHOS = ${phos};
  vec3 ACCENT = ${accent};
  vec3 RED = vec3(1.0, 0.28, 0.16);
  vec2 q = sq(p);
  vec2 d = q / vec2(1.3, 0.72) + 0.5;
  if (inside(d) < 0.5) return vec3(0.0);
  vec3 col = vec3(0.0);
  float ghost = 0.06;
  if (d.x > 0.08 && d.x < 0.80 && d.y > 0.22 && d.y < 0.80) {
    float fx = (d.x - 0.08) / 0.72; float k = floor(fx * 12.0); float lx = fract(fx * 12.0);
    float fy = (0.80 - d.y) / 0.58; float row = floor(fy * 16.0); float ly = fract(fy * 16.0);
    float seg = step(0.12, lx) * step(lx, 0.88) * step(0.2, ly) * step(ly, 0.8);
    float lvl = max(barLevel(2.0 * k), barLevel(2.0 * k + 1.0));
    float pk = max(barPeak(2.0 * k), barPeak(2.0 * k + 1.0));
    float pos = (row + 0.5) / 16.0;
    float on = max(step(pos, lvl), step(abs(pos - pk), 0.5 / 16.0));
    vec3 c = row >= 13.0 ? ACCENT : PHOS;
    col += seg * c * max(on, ghost);
  }
  for (int i = 0; i < 2; i++) {
    float ch = float(i);
    float y0 = 0.875 + ch * 0.055;
    if (d.y > y0 && d.y < y0 + 0.035 && d.x > 0.12 && d.x < 0.80) {
      float fx = (d.x - 0.12) / 0.68; float sgi = floor(fx * 24.0); float lx = fract(fx * 24.0);
      float seg = step(0.15, lx) * step(lx, 0.85);
      float pos = (sgi + 0.5) / 24.0;
      float on = max(step(pos, vuNeedle(ch)), step(abs(pos - vuPeak(ch)), 0.5 / 24.0));
      vec3 c = sgi >= 20.0 ? RED : PHOS;
      col += seg * c * max(on, ghost);
    }
  }
  if (d.y > 0.05 && d.y < 0.16 && d.x > 0.05 && d.x < 0.74) {
    ivec2 ts = textureSize(sampler_vfdtext, 0);
    float rows = float(ts.y);
    float pitch = 0.11 / rows;
    float pitchX = pitch * 0.72 / 1.3;
    float cx = (d.x - 0.05) / pitchX; float cy = (d.y - 0.05) / pitch;
    float visible = floor(0.69 / pitchX);
    float tw = float(ts.x);
    float scroll = step(visible, tw);
    float tx = floor(cx) + (scroll > 0.5 ? floor(mod(time * 12.0, tw)) : -floor((visible - tw) * 0.5));
    tx = scroll > 0.5 ? mod(tx, tw) : tx;
    float on = 0.0;
    if (tx >= 0.0 && tx < tw) on = step(0.5, texelFetch(sampler_vfdtext, ivec2(int(tx), int(floor(cy))), 0).a);
    vec2 f = fract(vec2(cx, cy)) - 0.5;
    float dotMask = smoothstep(0.45, 0.3, length(f * vec2(1.0, 0.9)));
    col += PHOS * dotMask * max(on, ghost * 0.7);
  }
  // 7-segment elapsed clock (right of the title line) and segmented progress row (under it).
  vec4 prog = texture(sampler_spectrum, vec2(26.5 / 32.0, 0.25));
  if (d.y > 0.055 && d.y < 0.155 && d.x > 0.77 && d.x < 0.95) {
    float h = 0.1; float cw = h * 0.72 * 0.55 / 1.3; float colonW = cw * 0.45;
    float x0 = 0.95 - (cw * 4.0 + colonW);
    float lx = d.x - x0;
    float cy = (d.y - 0.055) / h;
    if (lx >= 0.0) {
      float slot = lx < cw * 2.0 ? floor(lx / cw) : (lx < cw * 2.0 + colonW ? -1.0 : 2.0 + floor((lx - cw * 2.0 - colonW) / cw));
      if (slot < 0.0) {
        float cx = (lx - cw * 2.0) / colonW;
        float dots = smoothstep(0.2, 0.12, length(vec2((cx - 0.5) * 0.45, cy - 0.33))) + smoothstep(0.2, 0.12, length(vec2((cx - 0.5) * 0.45, cy - 0.67)));
        float blinkOn = prog.g > 0.5 ? 1.0 : step(0.5, fract(time * 0.8));
        col += PHOS * dots * max(blinkOn * step(0.5, prog.b), ghost);
      } else {
        float start = slot < 2.0 ? slot * cw : cw * 2.0 + colonW + (slot - 2.0) * cw;
        vec2 cp = vec2((lx - start) / cw, cy);
        float raw = texture(sampler_spectrum, vec2((27.5 + min(slot, 3.0)) / 32.0, 0.25)).r * 255.0 / 20.0;
        int digit = int(floor(raw + 0.5)) - 1;
        vec2 sgm = seg7(digit, cp);
        float pauseDim = prog.g > 0.5 ? 1.0 : 0.55 + 0.45 * step(0.5, fract(time * 0.8));
        col += PHOS * max(sgm.x * pauseDim, sgm.y * ghost);
      }
    }
  }
  if (d.y > 0.165 && d.y < 0.18 && d.x > 0.05 && d.x < 0.95) {
    float fx = (d.x - 0.05) / 0.9; float sgi = floor(fx * 60.0); float lx = fract(fx * 60.0);
    float on = step((sgi + 0.5) / 60.0, prog.r);
    col += PHOS * step(0.18, lx) * step(lx, 0.82) * max(on * 0.9, ghost);
  }
  vec4 lab = texture(sampler_vfdlabels, d);
  float peakLamp = max(step(0.5, max(vuClip(0.0), vuClip(1.0))), 0.07);
  col += PHOS * lab.r * 0.85 + ACCENT * lab.g * 0.9 + RED * lab.b * peakLamp;
  vec2 m = p * texsize.xy / 3.0;
  float mesh = 0.78 + 0.22 * (0.5 + 0.5 * sin(m.x * 6.2831853)) * (0.5 + 0.5 * sin((m.y + 0.5 * floor(m.x)) * 6.2831853));
  col *= mesh;
  float filaments = 1.0 - 0.3 * (smoothstep(0.0025, 0.0, abs(d.y - 0.19)) + smoothstep(0.0025, 0.0, abs(d.y - 0.5)) + smoothstep(0.0025, 0.0, abs(d.y - 0.86)));
  return col * filaments;
}
`;

const vfdPreset = (phos: string, accent: string) => definePreset({
  baseVals: { decay: 0, gammaadj: 1 },
  warp: `${header}${vfdDisplayGlsl(phos, accent)}
 shader_body { ret = vfd(uv_orig); }`,
  comp: `${header}${vfdDisplayGlsl(phos, accent)}
 shader_body {
  vec3 glow = (texture(sampler_blur1, uv).rgb * scale1 + bias1) * 0.9 + (texture(sampler_blur2, uv).rgb * scale2 + bias2) * 0.6;
  vec2 q = sq(uv);
  vec2 d = q / vec2(1.3, 0.72) + 0.5;
  vec2 dd = abs(d - 0.5) - 0.5;
  float window = smoothstep(0.012, 0.0, max(dd.x, dd.y));
  vec3 glass = vec3(0.012, 0.016, 0.018) * window + vec3(0.03) * smoothstep(0.35, 0.0, abs(d.y - d.x * 0.35 - 0.05)) * window;
  vec3 bezel = vec3(0.035, 0.034, 0.033) * (1.0 - window) * (0.8 + 0.2 * uv.y);
  ret = bezel + glass + vfd(uv) + glow;
 }`,
});

export const vfd = () => vfdPreset('vec3(0.32, 1.0, 0.84)', 'vec3(1.0, 0.62, 0.18)');
export const vfdAmber = () => vfdPreset('vec3(1.0, 0.66, 0.2)', 'vec3(1.0, 0.35, 0.18)');
