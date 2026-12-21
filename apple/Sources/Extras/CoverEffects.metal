// Metal port of the Cover scenes in packages/client/src/visualizer/presets/cover.ts (with shared.ts and the
// tuning.ts defaults). The web scenes run as Butterchurn (MilkDrop) presets, so this file mirrors that pipeline:
//
//   warp   previous frame -> new frame, sampled through the per-frame (and, for Liquid, per-pixel) motion mesh
//   blur   Butterchurn's two-pass blur1 / blur2 pyramid, read by the comp pass as sampler_blur1 / sampler_blur2
//   wave   Echo Bloom's additive mode-0 waveform ring
//   comp   final image, with the album cover composited on top
//
// Coordinates follow shared.ts: uv (0, 0) is the top-left corner in every pass, and `sq` maps uv to a centred
// space measured in units of the short side. Per-frame constants (decays, zoom, rotation, offsets) were tuned at
// 60 frames a second; `frames` (CoverUniforms.audio.w) scales them for the time that actually elapsed.

#include <metal_stdlib>
using namespace metal;

struct CoverUniforms {
    float4 aspect;   // Butterchurn aspect: aspectx, aspecty, 1 / aspectx, 1 / aspecty
    float4 cover;    // cover centre offset (short sides, negative is up), cover size, unused, time in seconds
    float4 audio;    // bass, bass_att, mid_att, frames elapsed at 60 fps
    float4 warp;     // per-frame equations: zoom, rot, cx, cy
    float4 shift;    // per-frame equations: dx, dy; z = short side of the feedback target in pixels
    float4 vu;       // needle L, needle R, needle max L, needle max R
    float4 wave;     // waveform colour and alpha
};

struct CoverVertexOut {
    float4 position [[position]];
    float2 uv;
};

constexpr sampler mainSampler(address::repeat, filter::linear, mip_filter::linear);
constexpr sampler edgeSampler(address::clamp_to_edge, filter::linear, mip_filter::linear);

// tuning.ts defaults.
constant float kEchoTrailDecay = 0.955;
constant float kEchoRimWidth = 0.14;
constant float kEchoRimGlow = 0.07;
constant float kEchoRimBassBoost = 0.06;
constant float kEchoGlow = 0.7;

constant float kKalSegments = 8.0;
constant float kKalSpin = 0.012;
constant float kKalDrift = 0.006;
constant float kKalAperture = 0.85;
constant float kKalEchoMix = 0.3;
constant float kKalSaturation = 1.3;
constant float kKalBrightness = 0.88;
constant float kKalDim = 0.6;
constant float kKalVignette = 1.25;

constant float kLiquidFlowAmplitude = 0.0035;
constant float kLiquidFlowSpeed = 1.0;
constant float kLiquidBassFlow = 0.6;
constant float kLiquidSwirl = 0.003;
constant float kLiquidInkRate = 0.006;
constant float kLiquidInkBassBoost = 0.004;
constant float kLiquidDecay = 0.998;
constant float kLiquidGlow = 0.12;
constant float kLiquidColour = 0.92;
constant float kLiquidDim = 0.6;

constant int kWaveSamples = 512;

// A full-screen triangle; uv.y grows downwards so it matches texture rows.
vertex CoverVertexOut cover_vertex(uint vid [[vertex_id]]) {
    float2 p = float2(float((vid << 1) & 2), float(vid & 2)) * 2.0 - 1.0;
    CoverVertexOut out;
    out.position = float4(p, 0.0, 1.0);
    out.uv = float2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
    return out;
}

// GLSL semantics the presets rely on: floored mod, and smoothstep with reversed edges.
static inline float gmod(float x, float y) { return x - y * floor(x / y); }
static inline float2 gmod(float2 x, float y) { return x - y * floor(x / y); }
static inline float sstep(float a, float b, float x) {
    float t = clamp((x - a) / (b - a), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

static inline float frames(constant CoverUniforms& u) { return u.audio.w; }
static inline float perFrame(float k, constant CoverUniforms& u) { return pow(k, u.audio.w); }
static inline float bassAtt(constant CoverUniforms& u) { return u.audio.y; }

static inline float2 sq(float2 p, constant CoverUniforms& u) { return (p - 0.5) * u.aspect.wz; }
static inline float2 coverUv(float2 p, float size, constant CoverUniforms& u) { return sq(p, u) / size + 0.5; }
static inline float2 coverAt(float2 p, constant CoverUniforms& u) {
    return (sq(p, u) - float2(0.0, u.cover.x)) / u.cover.y + 0.5;
}
static inline float inside(float2 c) {
    float2 s = step(float2(0.0), c) * step(c, float2(1.0));
    return s.x * s.y;
}
// `inside` with a one-pixel edge so the cover's border does not stair-step on the full-resolution comp pass.
static inline float insideSmooth(float2 c) {
    float edge = min(min(c.x, 1.0 - c.x), min(c.y, 1.0 - c.y));
    float pixel = max(max(fwidth(c.x), fwidth(c.y)), 1e-6);
    return clamp(edge / pixel + 0.5, 0.0, 1.0);
}
static inline float3 vivid(float3 c) { return c / max(max(max(c.r, c.g), c.b), 0.35); }
// Cover palette ordered warm (x = 0) to cool (x = 1), interpolated like the 24-texel palette row.
static inline float3 palette(float x, constant float4* colours) {
    float f = clamp(x, 0.0, 1.0) * 23.0;
    int i = min(int(f), 22);
    return vivid(mix(colours[i].rgb, colours[i + 1].rgb, f - float(i)));
}
static inline float3 coverPixel(float2 c, texture2d<float> cover) { return cover.sample(edgeSampler, c).rgb; }

// Butterchurn's warp mesh (zoomexp 1, sx = sy = 1, warp 0), evaluated per pixel.
static inline float2 warpUV(float2 uv, float zoom, float rot, float2 centre, float2 offset,
                            constant CoverUniforms& u) {
    float ax = u.aspect.x;
    float ay = u.aspect.y;
    float n = frames(u);
    float x = uv.x * 2.0 - 1.0;
    float y = 1.0 - uv.y * 2.0;
    float z = pow(zoom, n);
    float wu = x * 0.5 * ax / z + 0.5;
    float wv = -y * 0.5 * ay / z + 0.5;
    float r = rot * n;
    float u2 = wu - centre.x;
    float v2 = wv - centre.y;
    wu = u2 * cos(r) - v2 * sin(r) + centre.x;
    wv = u2 * sin(r) + v2 * cos(r) + centre.y;
    wu -= offset.x * n;
    wv -= offset.y * n;
    return float2((wu - 0.5) / ax + 0.5, (wv - 0.5) / ay + 0.5);
}

static inline float3 previous(texture2d<float> frame, float2 uv) { return frame.sample(mainSampler, uv, level(0.0)).rgb; }

// MARK: - Echo Bloom

fragment float4 cover_echo_warp(CoverVertexOut in [[stage_in]],
                                constant CoverUniforms& u [[buffer(0)]],
                                texture2d<float> frame [[texture(0)]],
                                texture2d<float> cover [[texture(1)]]) {
    float2 uv = warpUV(in.uv, u.warp.x, u.warp.y, u.warp.zw, u.shift.xy, u);
    float3 fb = previous(frame, uv) * perFrame(kEchoTrailDecay, u);
    float2 c = coverAt(in.uv, u);
    float2 d = abs(c - 0.5);
    float rim = inside(c) * sstep(0.5 - kEchoRimWidth, 0.5, max(d.x, d.y));
    float3 cov = cover.sample(edgeSampler, clamp(c, 0.0, 1.0), level(2.0)).rgb;
    float glow = kEchoRimGlow + kEchoRimBassBoost * clamp(bassAtt(u) - 1.0, 0.0, 1.5);
    return float4(fb + cov * rim * glow * frames(u), 1.0);
}

// Mode-0 waveform: a ring of `kWaveSamples` radii (short-side units) around the centre, one pixel wide, added.
fragment float4 cover_echo_wave(CoverVertexOut in [[stage_in]],
                                constant CoverUniforms& u [[buffer(0)]],
                                constant float* radii [[buffer(2)]]) {
    float2 q = sq(in.uv, u);
    float turn = gmod((atan2(q.y, q.x) - u.cover.w * 0.2) / 6.2831853, 1.0) * float(kWaveSamples);
    int i0 = min(int(turn), kWaveSamples - 1);
    int i1 = (i0 + 1) % kWaveSamples;
    float radius = mix(radii[i0], radii[i1], turn - float(i0));
    float coverage = clamp(1.0 - abs(length(q) - radius) * u.shift.z, 0.0, 1.0);
    return float4(u.wave.rgb * u.wave.a * coverage, 0.0);
}

fragment float4 cover_echo_comp(CoverVertexOut in [[stage_in]],
                                constant CoverUniforms& u [[buffer(0)]],
                                texture2d<float> frame [[texture(0)]],
                                texture2d<float> cover [[texture(1)]],
                                texture2d<float> blur [[texture(2)]]) {
    float3 base = previous(frame, in.uv);
    float3 glow = blur.sample(edgeSampler, in.uv, level(0.0)).rgb;
    float2 c = coverAt(in.uv, u);
    float3 ret = base * 1.1 + glow * kEchoGlow;
    ret = mix(ret, coverPixel(c, cover), insideSmooth(c) * 0.95);
    return float4(ret, 1.0);
}

// MARK: - Kaleidoscope

static inline float3 kal(float2 p, constant CoverUniforms& u, texture2d<float> cover) {
    float t = u.cover.w;
    float2 q = sq(p, u);
    float r = length(q);
    float a = atan2(q.y, q.x) + t * kKalSpin;
    float seg = 6.2831853 / kKalSegments;
    a = abs(gmod(a, seg) - seg * 0.5);
    float open = kKalAperture - 0.03 * clamp(bassAtt(u) - 1.0, -0.5, 1.0);
    float2 k = float2(cos(a), sin(a)) * (r * open + t * kKalDrift)
             + float2(0.5 + 0.04 * sin(t * 0.021), 0.5 + 0.04 * cos(t * 0.017));
    k = 1.0 - abs(1.0 - gmod(k, 2.0));
    return cover.sample(edgeSampler, k, level(0.0)).rgb;
}

fragment float4 cover_kaleidoscope_warp(CoverVertexOut in [[stage_in]],
                                        constant CoverUniforms& u [[buffer(0)]],
                                        texture2d<float> frame [[texture(0)]],
                                        texture2d<float> cover [[texture(1)]]) {
    float2 uv = warpUV(in.uv, u.warp.x, u.warp.y, u.warp.zw, u.shift.xy, u);
    // fb * 0.94 + kal * 0.06 each frame.
    float keep = perFrame(0.94, u);
    return float4(previous(frame, uv) * keep + kal(in.uv, u, cover) * (1.0 - keep), 1.0);
}

fragment float4 cover_kaleidoscope_comp(CoverVertexOut in [[stage_in]],
                                        constant CoverUniforms& u [[buffer(0)]],
                                        texture2d<float> frame [[texture(0)]],
                                        texture2d<float> cover [[texture(1)]]) {
    float3 k = kal(in.uv, u, cover);
    float3 fb = previous(frame, in.uv);
    float3 col = mix(k, fb, kKalEchoMix) * (kKalBrightness + 0.1 * clamp(bassAtt(u) - 1.0, 0.0, 1.5));
    float l = dot(col, float3(0.299, 0.587, 0.114));
    col = mix(float3(l), col, kKalSaturation);
    float r = length(sq(in.uv, u));
    col += cover.sample(edgeSampler, float2(0.5), level(8.0)).rgb * 0.25 * sstep(0.2, 0.0, r);
    col *= sstep(kKalVignette, 0.3, r) * kKalDim;
    float2 c = coverAt(in.uv, u);
    return float4(mix(col, coverPixel(c, cover), insideSmooth(c)), 1.0);
}

// MARK: - Liquid

fragment float4 cover_liquid_warp(CoverVertexOut in [[stage_in]],
                                  constant CoverUniforms& u [[buffer(0)]],
                                  texture2d<float> frame [[texture(0)]],
                                  texture2d<float> cover [[texture(1)]]) {
    // Per-pixel equations, written against MilkDrop's x / y / rad for this pixel.
    float ax = u.aspect.x;
    float ay = u.aspect.y;
    float mx = in.uv.x * 2.0 - 1.0;
    float my = 1.0 - in.uv.y * 2.0;
    float x = mx * 0.5 * ax + 0.5;
    float y = my * -0.5 * ay + 0.5;
    float rad = sqrt(mx * mx * ax * ax + my * my * ay * ay);
    float t = u.cover.w;
    float dx = kLiquidFlowAmplitude * sin(y * 11.0 + t * 0.7 * kLiquidFlowSpeed) * (1.0 + kLiquidBassFlow * u.audio.y);
    float dy = kLiquidFlowAmplitude * cos(x * 9.0 + t * 0.55 * kLiquidFlowSpeed) * (1.0 + kLiquidBassFlow * u.audio.z);
    float rot = kLiquidSwirl * sin(rad * 8.0 - t * 0.4 * kLiquidFlowSpeed);
    float zoom = 1.0 + 0.004 * u.audio.x;
    float2 uv = warpUV(in.uv, zoom, rot, float2(0.5), float2(dx, dy), u);

    float3 fb = previous(frame, uv);
    float3 cov = cover.sample(edgeSampler, clamp(coverUv(in.uv, 0.92, u), 0.0, 1.0), level(1.0)).rgb;
    float ink = kLiquidInkRate + kLiquidInkBassBoost * clamp(bassAtt(u) - 1.0, 0.0, 1.0);
    ink = 1.0 - pow(1.0 - ink, frames(u));
    return float4(mix(fb * perFrame(kLiquidDecay, u), cov, ink), 1.0);
}

fragment float4 cover_liquid_comp(CoverVertexOut in [[stage_in]],
                                  constant CoverUniforms& u [[buffer(0)]],
                                  texture2d<float> frame [[texture(0)]],
                                  texture2d<float> cover [[texture(1)]],
                                  texture2d<float> blur [[texture(2)]]) {
    float3 base = previous(frame, in.uv);
    float3 glow = blur.sample(edgeSampler, in.uv, level(0.0)).rgb;
    float3 col = (base * kLiquidColour + glow * kLiquidGlow) * kLiquidDim;
    float2 c = coverAt(in.uv, u);
    return float4(mix(col, coverPixel(c, cover), insideSmooth(c)), 1.0);
}

// MARK: - Halo

fragment float4 cover_halo_comp(CoverVertexOut in [[stage_in]],
                                constant CoverUniforms& u [[buffer(0)]],
                                texture2d<float> cover [[texture(1)]]) {
    float size = u.cover.y;
    float2 q = sq(in.uv, u) - float2(0.0, u.cover.x);
    float2 hs = float2(size * 0.5);
    float2 nearest = clamp(q, -hs, hs);
    float dist = length(q - nearest);
    float3 edge = vivid(cover.sample(edgeSampler, nearest / size + 0.5, level(5.0)).rgb);
    float lvl = mix(u.vu.x, u.vu.y, sstep(-0.3, 0.3, q.x));
    float reach = 0.08 + 0.32 * lvl;
    float3 col = edge * exp(-dist / reach) * (0.3 + 0.8 * lvl);
    float2 c = coverAt(in.uv, u);
    return float4(mix(col, coverPixel(c, cover), insideSmooth(c)), 1.0);
}

// MARK: - LED Ladder (the scale legends are drawn by CoverScenes.swift on top)

static inline float3 ladder(float2 q, float x, float needle, float peak) {
    const float w = 0.11;
    const float top = -0.4;
    const float bottom = 0.4;
    float fx = (q.x - x) / w + 0.5;
    float fy = (bottom - q.y) / (bottom - top);
    if (fx < 0.0 || fx > 1.0 || fy < 0.0 || fy > 1.0) return float3(0.0);
    const float n = 30.0;
    float seg = floor(fy * n);
    float local = fract(fy * n);
    float body = step(0.16, local) * step(local, 0.84) * step(0.08, fx) * step(fx, 0.92);
    float pos = (seg + 0.5) / n;
    float lit = step(pos, needle);
    float pk = step(abs(pos - peak), 0.5 / n);
    // Standard LED meter colours, independent of the cover: green below -3 VU, amber to 0 VU, red above.
    float3 col = pos > 0.765 ? float3(1.0, 0.22, 0.14) : (pos > 0.53 ? float3(1.0, 0.68, 0.18) : float3(0.25, 1.0, 0.4));
    return body * (col * (0.1 + 0.9 * max(lit, pk)));
}

fragment float4 cover_ladder_comp(CoverVertexOut in [[stage_in]],
                                  constant CoverUniforms& u [[buffer(0)]],
                                  texture2d<float> cover [[texture(1)]]) {
    float2 q = sq(in.uv, u);
    float3 col = float3(0.012) + ladder(q, -0.62, u.vu.x, u.vu.z) + ladder(q, 0.62, u.vu.y, u.vu.w);
    float2 c = coverAt(in.uv, u);
    return float4(mix(col, coverPixel(c, cover), insideSmooth(c)), 1.0);
}

// MARK: - Aurora

static inline float3 curtain(float2 p, constant CoverUniforms& u, constant float4* colours, texture2d<float> noise) {
    float t = u.cover.w;
    float2 q = sq(p, u);
    float lvl = mix(u.vu.x, u.vu.y, sstep(-0.4, 0.4, q.x));
    float wave = noise.sample(mainSampler, float2(p.x * 0.7 + t * 0.004, 0.3)).r;
    float h = 0.2 + lvl * 0.85 + 0.12 * (wave - 0.5);
    float up = 1.0 - p.y;
    float streaks = noise.sample(mainSampler, float2(p.x * 3.0 + t * 0.01, t * 0.02)).r;
    float edge = sstep(h, h - 0.25, up) * sstep(0.0, 0.05, up);
    return palette(clamp(up / 0.9, 0.0, 1.0), colours) * edge * (0.35 + 0.65 * streaks);
}

fragment float4 cover_aurora_warp(CoverVertexOut in [[stage_in]],
                                  constant CoverUniforms& u [[buffer(0)]],
                                  constant float4* colours [[buffer(1)]],
                                  texture2d<float> frame [[texture(0)]],
                                  texture2d<float> noise [[texture(3)]]) {
    float2 uv = warpUV(in.uv, u.warp.x, u.warp.y, u.warp.zw, u.shift.xy, u);
    float3 ret = previous(frame, uv) * perFrame(0.96, u) + curtain(in.uv, u, colours, noise) * 0.035 * frames(u);
    return float4(ret, 1.0);
}

fragment float4 cover_aurora_comp(CoverVertexOut in [[stage_in]],
                                  constant CoverUniforms& u [[buffer(0)]],
                                  texture2d<float> frame [[texture(0)]],
                                  texture2d<float> cover [[texture(1)]],
                                  texture2d<float> blur [[texture(2)]]) {
    float3 base = previous(frame, in.uv);
    float3 glow = blur.sample(edgeSampler, in.uv, level(0.0)).rgb;
    float3 col = base * 0.85 + glow * 0.4;
    float2 c = coverAt(in.uv, u);
    return float4(mix(col, coverPixel(c, cover), insideSmooth(c)), 1.0);
}

// MARK: - Butterchurn blur (weights 4.0 3.8 3.5 2.9 1.9 1.2 0.7 0.3 folded into bilinear taps)

fragment float4 cover_blur_h(CoverVertexOut in [[stage_in]], texture2d<float> src [[texture(0)]]) {
    float tx = 1.0 / float(src.get_width());
    const float4 w = float4(7.8, 6.4, 3.1, 1.0);
    const float4 d = float4(0.974359, 2.906250, 4.774194, 6.6);
    float2 uv = in.uv;
    float3 blur = (src.sample(edgeSampler, uv + float2(d.x * tx, 0.0)).rgb + src.sample(edgeSampler, uv - float2(d.x * tx, 0.0)).rgb) * w.x
                + (src.sample(edgeSampler, uv + float2(d.y * tx, 0.0)).rgb + src.sample(edgeSampler, uv - float2(d.y * tx, 0.0)).rgb) * w.y
                + (src.sample(edgeSampler, uv + float2(d.z * tx, 0.0)).rgb + src.sample(edgeSampler, uv - float2(d.z * tx, 0.0)).rgb) * w.z
                + (src.sample(edgeSampler, uv + float2(d.w * tx, 0.0)).rgb + src.sample(edgeSampler, uv - float2(d.w * tx, 0.0)).rgb) * w.w;
    return float4(blur * (0.5 / 18.3), 1.0);
}

fragment float4 cover_blur_v(CoverVertexOut in [[stage_in]],
                             constant float& edgeDarken [[buffer(3)]],
                             texture2d<float> src [[texture(0)]]) {
    float ty = 1.0 / float(src.get_height());
    const float2 w = float2(14.2, 4.1);
    const float2 d = float2(0.901408, 2.487805);
    float2 uv = in.uv;
    float3 blur = (src.sample(edgeSampler, uv + float2(0.0, d.x * ty)).rgb + src.sample(edgeSampler, uv - float2(0.0, d.x * ty)).rgb) * w.x
                + (src.sample(edgeSampler, uv + float2(0.0, d.y * ty)).rgb + src.sample(edgeSampler, uv - float2(0.0, d.y * ty)).rgb) * w.y;
    blur *= 1.0 / 36.6;
    float t = sqrt(max(min(min(uv.x, uv.y), 1.0 - max(uv.x, uv.y)), 0.0));
    blur *= (1.0 - edgeDarken) + edgeDarken * clamp(t * 5.0, 0.0, 1.0);
    return float4(blur, 1.0);
}
