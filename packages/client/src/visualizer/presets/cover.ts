// Scenes built around the shared album cover (`sampler_cover`) drawn centred over the effect.
import { DEFAULT_PRESET_TUNING, resolveParams, SCENE_PARAMS, type PresetTuning } from '../tuning';
import { buildHeader, definePreset, eel, glsl } from './shared';

const kaleidoscopeGlsl = (spin: number, segments: number, aperture: number, drift: number) => `
vec3 kal(vec2 p) {
  vec2 q = sq(p);
  float r = length(q);
  float a = atan(q.y, q.x) + time * ${glsl(spin)};
  float seg = 6.2831853 / ${glsl(segments)};
  a = abs(mod(a, seg) - seg * 0.5);
  float open = ${glsl(aperture)} - 0.03 * clamp(bass_att - 1.0, -0.5, 1.0);
  vec2 k = vec2(cos(a), sin(a)) * (r * open + time * ${glsl(drift)}) + vec2(0.5 + 0.04 * sin(time * 0.021), 0.5 + 0.04 * cos(time * 0.017));
  k = 1.0 - abs(1.0 - mod(k, 2.0));
  return textureLod(sampler_cover, k, 0.0).rgb;
}
`;

// The cover sits still while its edges shed light that the zoom carries outward on the beat.
export const echoBloom = (tuning: PresetTuning = DEFAULT_PRESET_TUNING) => {
  const p = resolveParams(SCENE_PARAMS['echo-bloom'], tuning.params);
  const header = buildHeader(tuning);
  return definePreset({
    baseVals: { decay: p.trailDecay, wave_mode: 0, wave_a: p.waveOpacity, wave_scale: 1.1, wave_smoothing: 0.9, additivewave: 1, wave_r: 1, wave_g: 1, wave_b: 1 },
    frame: `cy = 0.44; zoom = ${eel(p.zoom)} + ${eel(p.bassZoom)}*min(bass_att, 2);
rot = ${eel(p.sway)}*sin(time*0.11);
wave_r = 0.7 + 0.3*sin(time*0.7); wave_g = 0.7 + 0.3*sin(time*0.9 + 2); wave_b = 0.8;`,
    warp: `${header}
 shader_body {
  vec3 fb = texture(sampler_main, uv).rgb * ${glsl(p.trailDecay)};
  vec2 c = coverAt(uv_orig);
  vec2 d = abs(c - 0.5);
  float rim = inside(c) * smoothstep(${glsl(0.5 - p.rimWidth)}, 0.5, max(d.x, d.y));
  vec3 cov = textureLod(sampler_cover, clamp(c, 0.0, 1.0), 2.0).rgb;
  ret = fb + cov * rim * (${glsl(p.rimGlow)} + ${glsl(p.rimBassBoost)} * clamp(bass_att - 1.0, 0.0, 1.5));
 }`,
    comp: `${header}
 shader_body {
  vec3 base = texture(sampler_main, uv).rgb;
  vec3 glow = texture(sampler_blur1, uv).rgb * scale1 + bias1;
  vec2 c = coverAt(uv);
  vec3 cov = texture(sampler_cover, c).rgb;
  float shadow = 1.0;
  ret = (base * 1.1 + glow * ${glsl(p.glow)}) * shadow;
  ret = mix(ret, cov, inside(c) * 0.95);
 }`,
  });
};

// Calm mirrored field behind the fixed cover: slow steady turn and drift; the music only breathes the brightness.
export const kaleidoscope = (tuning: PresetTuning = DEFAULT_PRESET_TUNING) => {
  const p = resolveParams(SCENE_PARAMS.kaleidoscope, tuning.params);
  const header = buildHeader(tuning);
  const kal = kaleidoscopeGlsl(p.spin, Math.round(p.segments), p.aperture, p.drift);
  return definePreset({
    baseVals: { decay: 0.9, gammaadj: 1 },
    frame: `zoom = ${eel(p.feedbackZoom)}; rot = 0.0015;`,
    warp: `${header}${kal}
 shader_body {
  ret = texture(sampler_main, uv).rgb * 0.94 + kal(uv_orig) * 0.06;
 }`,
    comp: `${header}${kal}
 shader_body {
  vec3 k = kal(uv);
  vec3 fb = texture(sampler_main, uv).rgb;
  vec3 col = mix(k, fb, ${glsl(p.echoMix)}) * (${glsl(p.brightness)} + 0.1 * clamp(bass_att - 1.0, 0.0, 1.5));
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, ${glsl(p.saturation)});
  float r = length(sq(uv));
  col += textureLod(sampler_cover, vec2(0.5), 8.0).rgb * 0.25 * smoothstep(0.2, 0.0, r);
  col *= smoothstep(${glsl(p.vignette)}, 0.3, r) * ${glsl(p.dim)};
  vec2 c = coverAt(uv);
  float shadow = 1.0;
  ret = mix(col * shadow, texture(sampler_cover, c).rgb, inside(c));
 }`,
  });
};

// The cover's colours drift through a slow flow field behind the fixed cover, refreshed at a steady rate.
export const liquid = (tuning: PresetTuning = DEFAULT_PRESET_TUNING) => {
  const p = resolveParams(SCENE_PARAMS.liquid, tuning.params);
  const header = buildHeader(tuning);
  return definePreset({
    baseVals: { decay: 1, warp: 0, wave_a: 0, gammaadj: 1 },
    pixel: `dx = ${eel(p.flowAmplitude)}*sin(y*11 + time*${eel(0.7 * p.flowSpeed)})*(1 + ${eel(p.bassFlow)}*bass_att);
dy = ${eel(p.flowAmplitude)}*cos(x*9 + time*${eel(0.55 * p.flowSpeed)})*(1 + ${eel(p.bassFlow)}*mid_att);
rot = ${eel(p.swirl)}*sin(rad*8 - time*${eel(0.4 * p.flowSpeed)});
zoom = 1 + 0.004*bass;`,
    warp: `${header}
 shader_body {
  vec3 fb = texture(sampler_main, uv).rgb;
  vec3 cov = textureLod(sampler_cover, clamp(coverUv(uv_orig, 0.92), 0.0, 1.0), 1.0).rgb;
  float ink = ${glsl(p.inkRate)} + ${glsl(p.inkBassBoost)} * clamp(bass_att - 1.0, 0.0, 1.0);
  ret = mix(fb * ${glsl(p.decay)}, cov, ink);
 }`,
    comp: `${header}
 shader_body {
  vec3 base = texture(sampler_main, uv).rgb;
  vec3 glow = texture(sampler_blur1, uv).rgb * scale1 + bias1;
  vec3 col = (base * ${glsl(p.colour)} + glow * ${glsl(p.glow)}) * ${glsl(p.dim)};
  vec2 c = coverAt(uv);
  float shadow = 1.0;
  ret = mix(col * shadow, texture(sampler_cover, c).rgb, inside(c));
 }`,
  });
};

// Bias lighting: the cover's edge colours glow out behind it; left/right level sets how far the light reaches.
export const halo = (tuning: PresetTuning = DEFAULT_PRESET_TUNING) => definePreset({
  baseVals: { decay: 0, gammaadj: 1 },
  warp: `
 shader_body { ret = vec3(0.0); }`,
  comp: `${buildHeader(tuning)}
 shader_body {
  vec2 q = sq(uv) - COVER_OFFSET;
  vec2 hs = vec2(COVER_SIZE * 0.5);
  vec2 nearest = clamp(q, -hs, hs);
  float dist = length(q - nearest);
  vec3 edge = vivid(textureLod(sampler_cover, nearest / COVER_SIZE + 0.5, 5.0).rgb);
  float lvl = mix(vuNeedle(0.0), vuNeedle(1.0), smoothstep(-0.3, 0.3, q.x));
  float reach = 0.08 + 0.32 * lvl;
  vec3 col = edge * exp(-dist / reach) * (0.3 + 0.8 * lvl);
  vec2 c = coverAt(uv);
  ret = mix(col, texture(sampler_cover, c).rgb, inside(c));
 }`,
});

// Two studio LED ladders flank the cover; segments follow the palette, the top three are red, peaks hold.
export const ledLadder = (tuning: PresetTuning = DEFAULT_PRESET_TUNING) => definePreset({
  baseVals: { decay: 0, gammaadj: 1 },
  warp: `
 shader_body { ret = vec3(0.0); }`,
  comp: `${buildHeader(tuning)}
uniform sampler2D sampler_ladderlabels;
vec3 ladder(vec2 q, float x, float ch) {
  float w = 0.11; float top = -0.4; float bottom = 0.4;
  float fx = (q.x - x) / w + 0.5;
  float fy = (bottom - q.y) / (bottom - top);
  if (fx < 0.0 || fx > 1.0 || fy < 0.0 || fy > 1.0) return vec3(0.0);
  float n = 30.0;
  float seg = floor(fy * n);
  float local = fract(fy * n);
  float body = step(0.16, local) * step(local, 0.84) * step(0.08, fx) * step(fx, 0.92);
  float pos = (seg + 0.5) / n;
  float lit = step(pos, vuNeedle(ch));
  float pk = step(abs(pos - vuPeak(ch)), 0.5 / n);
  // Standard LED meter colours, independent of the cover: green below -3 VU, amber to 0 VU, red above.
  vec3 col = pos > 0.765 ? vec3(1.0, 0.22, 0.14) : (pos > 0.53 ? vec3(1.0, 0.68, 0.18) : vec3(0.25, 1.0, 0.4));
  return body * (col * (0.1 + 0.9 * max(lit, pk)));
}
 shader_body {
  vec2 q = sq(uv);
  vec3 glow = texture(sampler_blur1, uv).rgb * scale1 + bias1;
  vec3 bg = vec3(0.012);
  vec3 col = bg + ladder(q, -0.62, 0.0) + ladder(q, 0.62, 1.0);
  col += vec3(0.82) * texture(sampler_ladderlabels, (q + vec2(0.9, 0.5)) / vec2(1.8, 1.0)).a;
  col += glow * 0.35;
  vec2 c = coverAt(uv);
  ret = mix(col, texture(sampler_cover, c).rgb, inside(c));
 }`,
});

// Two slow curtains of light rise from the floor, left and right channel, coloured warm to cool with height.
export const aurora = (tuning: PresetTuning = DEFAULT_PRESET_TUNING) => definePreset({
  baseVals: { decay: 0.97, gammaadj: 1 },
  frame: `dy = -0.0025; zoom = 1.0;`,
  warp: `${buildHeader(tuning)}
vec3 curtain(vec2 p) {
  vec2 q = sq(p);
  float level = mix(vuNeedle(0.0), vuNeedle(1.0), smoothstep(-0.4, 0.4, q.x));
  float wave = texture(sampler_noise_lq, vec2(p.x * 0.7 + time * 0.004, 0.3)).r;
  float h = 0.2 + level * 0.85 + 0.12 * (wave - 0.5);
  float up = 1.0 - p.y;
  float streaks = texture(sampler_noise_lq, vec2(p.x * 3.0 + time * 0.01, time * 0.02)).r;
  float edge = smoothstep(h, h - 0.25, up) * smoothstep(0.0, 0.05, up);
  float side = 1.0;
  return palette(clamp(up / 0.9, 0.0, 1.0)) * edge * side * (0.35 + 0.65 * streaks);
}
 shader_body { ret = texture(sampler_main, uv).rgb * 0.96 + curtain(uv_orig) * 0.035; }`,
  comp: `${buildHeader(tuning)}
 shader_body {
  vec3 base = texture(sampler_main, uv).rgb;
  vec3 glow = texture(sampler_blur2, uv).rgb * scale2 + bias2;
  vec3 col = base * 0.85 + glow * 0.4;
  vec2 c = coverAt(uv);
  float shadow = 1.0;
  ret = mix(col * shadow, texture(sampler_cover, c).rgb, inside(c));
 }`,
});
