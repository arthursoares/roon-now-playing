// Cover scene presets as built before they became tunable (generated from the pre-tuning code).
// Building with default parameters must keep reproducing these exactly.
/* eslint-disable */
export const GOLDEN_COVER_PRESETS: Record<string, any> = {
 "header": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n",
 "aurora": {
  "version": 2,
  "baseVals": {
   "decay": 0.97,
   "gammaadj": 1,
   "echo_alpha": 0,
   "wrap": 0,
   "darken_center": 0,
   "warp": 0,
   "zoom": 1,
   "rot": 0,
   "mv_a": 0,
   "ob_size": 0,
   "ob_a": 0,
   "ib_size": 0,
   "ib_a": 0,
   "wave_a": 0,
   "brighten": 0,
   "darken": 0,
   "solarize": 0,
   "invert": 0
  },
  "shapes": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   }
  ],
  "waves": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   }
  ],
  "init_eqs_eel": "",
  "frame_eqs_eel": "dy = -0.0025; zoom = 1.0;",
  "pixel_eqs_eel": "",
  "warp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\nvec3 curtain(vec2 p) {\n  vec2 q = sq(p);\n  float level = mix(vuNeedle(0.0), vuNeedle(1.0), smoothstep(-0.4, 0.4, q.x));\n  float wave = texture(sampler_noise_lq, vec2(p.x * 0.7 + time * 0.004, 0.3)).r;\n  float h = 0.2 + level * 0.85 + 0.12 * (wave - 0.5);\n  float up = 1.0 - p.y;\n  float streaks = texture(sampler_noise_lq, vec2(p.x * 3.0 + time * 0.01, time * 0.02)).r;\n  float edge = smoothstep(h, h - 0.25, up) * smoothstep(0.0, 0.05, up);\n  float side = 1.0;\n  return palette(clamp(up / 0.9, 0.0, 1.0)) * edge * side * (0.35 + 0.65 * streaks);\n}\n shader_body { ret = texture(sampler_main, uv).rgb * 0.96 + curtain(uv_orig) * 0.035; }",
  "comp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\n shader_body {\n  vec3 base = texture(sampler_main, uv).rgb;\n  vec3 glow = texture(sampler_blur2, uv).rgb * scale2 + bias2;\n  vec3 col = base * 0.85 + glow * 0.4;\n  vec2 c = coverAt(uv);\n  float shadow = 1.0;\n  ret = mix(col * shadow, texture(sampler_cover, c).rgb, inside(c));\n }"
 },
 "echoBloom": {
  "version": 2,
  "baseVals": {
   "decay": 0.955,
   "gammaadj": 1.4,
   "echo_alpha": 0,
   "wrap": 0,
   "darken_center": 0,
   "warp": 0,
   "zoom": 1,
   "rot": 0,
   "mv_a": 0,
   "ob_size": 0,
   "ob_a": 0,
   "ib_size": 0,
   "ib_a": 0,
   "wave_a": 0.3,
   "brighten": 0,
   "darken": 0,
   "solarize": 0,
   "invert": 0,
   "wave_mode": 0,
   "wave_scale": 1.1,
   "wave_smoothing": 0.9,
   "additivewave": 1,
   "wave_r": 1,
   "wave_g": 1,
   "wave_b": 1
  },
  "shapes": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   }
  ],
  "waves": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   }
  ],
  "init_eqs_eel": "",
  "frame_eqs_eel": "cy = 0.44; zoom = 1.011 + 0.006*min(bass_att, 2);\nrot = 0.002*sin(time*0.11);\nwave_r = 0.7 + 0.3*sin(time*0.7); wave_g = 0.7 + 0.3*sin(time*0.9 + 2); wave_b = 0.8;",
  "pixel_eqs_eel": "",
  "warp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\n shader_body {\n  vec3 fb = texture(sampler_main, uv).rgb * 0.955;\n  vec2 c = coverAt(uv_orig);\n  vec2 d = abs(c - 0.5);\n  float rim = inside(c) * smoothstep(0.36, 0.5, max(d.x, d.y));\n  vec3 cov = textureLod(sampler_cover, clamp(c, 0.0, 1.0), 2.0).rgb;\n  ret = fb + cov * rim * (0.07 + 0.06 * clamp(bass_att - 1.0, 0.0, 1.5));\n }",
  "comp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\n shader_body {\n  vec3 base = texture(sampler_main, uv).rgb;\n  vec3 glow = texture(sampler_blur1, uv).rgb * scale1 + bias1;\n  vec2 c = coverAt(uv);\n  vec3 cov = texture(sampler_cover, c).rgb;\n  float shadow = 1.0;\n  ret = (base * 1.1 + glow * 0.7) * shadow;\n  ret = mix(ret, cov, inside(c) * 0.95);\n }"
 },
 "halo": {
  "version": 2,
  "baseVals": {
   "decay": 0,
   "gammaadj": 1,
   "echo_alpha": 0,
   "wrap": 0,
   "darken_center": 0,
   "warp": 0,
   "zoom": 1,
   "rot": 0,
   "mv_a": 0,
   "ob_size": 0,
   "ob_a": 0,
   "ib_size": 0,
   "ib_a": 0,
   "wave_a": 0,
   "brighten": 0,
   "darken": 0,
   "solarize": 0,
   "invert": 0
  },
  "shapes": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   }
  ],
  "waves": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   }
  ],
  "init_eqs_eel": "",
  "frame_eqs_eel": "",
  "pixel_eqs_eel": "",
  "warp": "\n shader_body { ret = vec3(0.0); }",
  "comp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\n shader_body {\n  vec2 q = sq(uv) - COVER_OFFSET;\n  vec2 hs = vec2(COVER_SIZE * 0.5);\n  vec2 nearest = clamp(q, -hs, hs);\n  float dist = length(q - nearest);\n  vec3 edge = vivid(textureLod(sampler_cover, nearest / COVER_SIZE + 0.5, 5.0).rgb);\n  float lvl = mix(vuNeedle(0.0), vuNeedle(1.0), smoothstep(-0.3, 0.3, q.x));\n  float reach = 0.08 + 0.32 * lvl;\n  vec3 col = edge * exp(-dist / reach) * (0.3 + 0.8 * lvl);\n  vec2 c = coverAt(uv);\n  ret = mix(col, texture(sampler_cover, c).rgb, inside(c));\n }"
 },
 "kaleidoscope": {
  "version": 2,
  "baseVals": {
   "decay": 0.9,
   "gammaadj": 1,
   "echo_alpha": 0,
   "wrap": 0,
   "darken_center": 0,
   "warp": 0,
   "zoom": 1,
   "rot": 0,
   "mv_a": 0,
   "ob_size": 0,
   "ob_a": 0,
   "ib_size": 0,
   "ib_a": 0,
   "wave_a": 0,
   "brighten": 0,
   "darken": 0,
   "solarize": 0,
   "invert": 0
  },
  "shapes": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   }
  ],
  "waves": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   }
  ],
  "init_eqs_eel": "",
  "frame_eqs_eel": "zoom = 1.004; rot = 0.0015;",
  "pixel_eqs_eel": "",
  "warp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\nvec3 kal(vec2 p) {\n  vec2 q = sq(p);\n  float r = length(q);\n  float a = atan(q.y, q.x) + time * 0.012;\n  float seg = 6.2831853 / 8.0;\n  a = abs(mod(a, seg) - seg * 0.5);\n  float open = 0.85 - 0.03 * clamp(bass_att - 1.0, -0.5, 1.0);\n  vec2 k = vec2(cos(a), sin(a)) * (r * open + time * 0.006) + vec2(0.5 + 0.04 * sin(time * 0.021), 0.5 + 0.04 * cos(time * 0.017));\n  k = 1.0 - abs(1.0 - mod(k, 2.0));\n  return textureLod(sampler_cover, k, 0.0).rgb;\n}\n\n shader_body {\n  ret = texture(sampler_main, uv).rgb * 0.94 + kal(uv_orig) * 0.06;\n }",
  "comp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\nvec3 kal(vec2 p) {\n  vec2 q = sq(p);\n  float r = length(q);\n  float a = atan(q.y, q.x) + time * 0.012;\n  float seg = 6.2831853 / 8.0;\n  a = abs(mod(a, seg) - seg * 0.5);\n  float open = 0.85 - 0.03 * clamp(bass_att - 1.0, -0.5, 1.0);\n  vec2 k = vec2(cos(a), sin(a)) * (r * open + time * 0.006) + vec2(0.5 + 0.04 * sin(time * 0.021), 0.5 + 0.04 * cos(time * 0.017));\n  k = 1.0 - abs(1.0 - mod(k, 2.0));\n  return textureLod(sampler_cover, k, 0.0).rgb;\n}\n\n shader_body {\n  vec3 k = kal(uv);\n  vec3 fb = texture(sampler_main, uv).rgb;\n  vec3 col = mix(k, fb, 0.3) * (0.88 + 0.1 * clamp(bass_att - 1.0, 0.0, 1.5));\n  float l = dot(col, vec3(0.299, 0.587, 0.114));\n  col = mix(vec3(l), col, 1.3);\n  float r = length(sq(uv));\n  col += textureLod(sampler_cover, vec2(0.5), 8.0).rgb * 0.25 * smoothstep(0.2, 0.0, r);\n  col *= smoothstep(1.25, 0.3, r) * 0.6;\n  vec2 c = coverAt(uv);\n  float shadow = 1.0;\n  ret = mix(col * shadow, texture(sampler_cover, c).rgb, inside(c));\n }"
 },
 "ledLadder": {
  "version": 2,
  "baseVals": {
   "decay": 0,
   "gammaadj": 1,
   "echo_alpha": 0,
   "wrap": 0,
   "darken_center": 0,
   "warp": 0,
   "zoom": 1,
   "rot": 0,
   "mv_a": 0,
   "ob_size": 0,
   "ob_a": 0,
   "ib_size": 0,
   "ib_a": 0,
   "wave_a": 0,
   "brighten": 0,
   "darken": 0,
   "solarize": 0,
   "invert": 0
  },
  "shapes": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   }
  ],
  "waves": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   }
  ],
  "init_eqs_eel": "",
  "frame_eqs_eel": "",
  "pixel_eqs_eel": "",
  "warp": "\n shader_body { ret = vec3(0.0); }",
  "comp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\nuniform sampler2D sampler_ladderlabels;\nvec3 ladder(vec2 q, float x, float ch) {\n  float w = 0.11; float top = -0.4; float bottom = 0.4;\n  float fx = (q.x - x) / w + 0.5;\n  float fy = (bottom - q.y) / (bottom - top);\n  if (fx < 0.0 || fx > 1.0 || fy < 0.0 || fy > 1.0) return vec3(0.0);\n  float n = 30.0;\n  float seg = floor(fy * n);\n  float local = fract(fy * n);\n  float body = step(0.16, local) * step(local, 0.84) * step(0.08, fx) * step(fx, 0.92);\n  float pos = (seg + 0.5) / n;\n  float lit = step(pos, vuNeedle(ch));\n  float pk = step(abs(pos - vuPeak(ch)), 0.5 / n);\n  // Standard LED meter colours, independent of the cover: green below -3 VU, amber to 0 VU, red above.\n  vec3 col = pos > 0.765 ? vec3(1.0, 0.22, 0.14) : (pos > 0.53 ? vec3(1.0, 0.68, 0.18) : vec3(0.25, 1.0, 0.4));\n  return body * (col * (0.1 + 0.9 * max(lit, pk)));\n}\n shader_body {\n  vec2 q = sq(uv);\n  vec3 glow = texture(sampler_blur1, uv).rgb * scale1 + bias1;\n  vec3 bg = vec3(0.012);\n  vec3 col = bg + ladder(q, -0.62, 0.0) + ladder(q, 0.62, 1.0);\n  col += vec3(0.82) * texture(sampler_ladderlabels, (q + vec2(0.9, 0.5)) / vec2(1.8, 1.0)).a;\n  col += glow * 0.35;\n  vec2 c = coverAt(uv);\n  ret = mix(col, texture(sampler_cover, c).rgb, inside(c));\n }"
 },
 "liquid": {
  "version": 2,
  "baseVals": {
   "decay": 1,
   "gammaadj": 1,
   "echo_alpha": 0,
   "wrap": 0,
   "darken_center": 0,
   "warp": 0,
   "zoom": 1,
   "rot": 0,
   "mv_a": 0,
   "ob_size": 0,
   "ob_a": 0,
   "ib_size": 0,
   "ib_a": 0,
   "wave_a": 0,
   "brighten": 0,
   "darken": 0,
   "solarize": 0,
   "invert": 0
  },
  "shapes": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": ""
   }
  ],
  "waves": [
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   },
   {
    "baseVals": {
     "enabled": 0
    },
    "init_eqs_eel": "",
    "frame_eqs_eel": "",
    "point_eqs_eel": ""
   }
  ],
  "init_eqs_eel": "",
  "frame_eqs_eel": "",
  "pixel_eqs_eel": "dx = 0.0035*sin(y*11 + time*0.7)*(1 + 0.6*bass_att);\ndy = 0.0035*cos(x*9 + time*0.55)*(1 + 0.6*mid_att);\nrot = 0.003*sin(rad*8 - time*0.4);\nzoom = 1 + 0.004*bass;",
  "warp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\n shader_body {\n  vec3 fb = texture(sampler_main, uv).rgb;\n  vec3 cov = textureLod(sampler_cover, clamp(coverUv(uv_orig, 0.92), 0.0, 1.0), 1.0).rgb;\n  float ink = 0.006 + 0.004 * clamp(bass_att - 1.0, 0.0, 1.0);\n  ret = mix(fb * 0.998, cov, ink);\n }",
  "comp": "\nuniform sampler2D sampler_cover;\nuniform sampler2D sampler_spectrum;\nvec2 sq(vec2 p) { return (p - 0.5) * aspect.wz; }\nvec2 coverUv(vec2 p, float size) { return sq(p) / size + 0.5; }\nfloat inside(vec2 c) { vec2 s = step(vec2(0.0), c) * step(c, vec2(1.0)); return s.x * s.y; }\nfloat barLevel(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).r; }\nfloat barPeak(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).g; }\nfloat barSlow(float i) { return texture(sampler_spectrum, vec2((i + 0.5) / 32.0, 0.25)).b; }\n// Shared cover layout: centred, raised slightly to leave room for track info underneath (see the 'under' overlay).\nconst vec2 COVER_OFFSET = vec2(0.0, -0.06);\nconst float COVER_SIZE = 0.7;\nvec2 coverAt(vec2 p) { return (sq(p) - COVER_OFFSET) / COVER_SIZE + 0.5; }\nfloat vuNeedle(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).r; }\nfloat vuPeak(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).g; }\nfloat vuClip(float ch) { return texture(sampler_spectrum, vec2((24.5 + ch) / 32.0, 0.25)).b; }\nvec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return c / max(m, 0.35); }\n// Cover palette ordered warm (bass, x = 0) to cool (treble, x = 1).\nvec3 palette(float x) { return vivid(texture(sampler_spectrum, vec2((clamp(x, 0.0, 1.0) * 23.0 + 0.5) / 32.0, 0.75)).rgb); }\nvec3 bandColor(float i) { return palette(i / 23.0); }\nvec3 coverTint(float x) { return palette(x); }\nvec3 coverBackdrop(vec2 p, float lod) { return textureLod(sampler_cover, coverUv(p, max(aspect.z, aspect.w)), lod).rgb; }\n\n shader_body {\n  vec3 base = texture(sampler_main, uv).rgb;\n  vec3 glow = texture(sampler_blur1, uv).rgb * scale1 + bias1;\n  vec3 col = (base * 0.92 + glow * 0.12) * 0.6;\n  vec2 c = coverAt(uv);\n  float shadow = 1.0;\n  ret = mix(col * shadow, texture(sampler_cover, c).rgb, inside(c));\n }"
 }
};
