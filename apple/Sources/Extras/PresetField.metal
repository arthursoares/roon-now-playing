#include <metal_stdlib>
using namespace metal;

// Original procedural compositions standing in for the browser's Butterchurn preset pool.
// Each one has its own geometry, motion and palette; PresetCycle picks the order.
// `t` is the preset's own clock (0...~23 s), so phases stay precise however long the display runs.
// Audio only ever offsets shapes or brightness; it never scales `t`, which would make motion jump.

constant float PI = 3.14159265f;
constant float TAU = 6.28318531f;

struct Audio {
    float level;  // Overall loudness, 0...1.
    float bass;
    float mid;
    float high;
};

static float hash11(float n) { return fract(sin(n * 127.1f) * 43758.5453f); }

static float hash21(float2 p) {
    p = fract(p * float2(123.34f, 456.21f));
    p += dot(p, p + 45.32f);
    return fract(p.x * p.y);
}

static float2 rotate(float2 p, float a) {
    float c = cos(a), s = sin(a);
    return float2(c * p.x - s * p.y, s * p.x + c * p.y);
}

static float wrap(float x, float y) { return x - y * floor(x / y); }

// 0 · Ember tunnel: a checkered bore rushing towards the viewer, red-orange to gold.
static float3 emberTunnel(float2 p, float t, Audio au) {
    float r = max(length(p), 0.001f);
    float a = atan2(p.y, p.x);
    float depth = 0.32f / r + t * 0.85f + au.bass * 0.25f;
    float around = a / PI * 4.f + t * 0.12f + depth * 0.18f;
    float ring = pow(0.5f + 0.5f * cos(depth * TAU), 8.f);
    float check = step(0.5f, fract(depth)) == step(0.5f, fract(around)) ? 1.f : 0.f;
    float seam = pow(abs(cos(around * PI)), 40.f);
    float3 col = mix(float3(0.22f, 0.02f, 0.01f), float3(0.85f, 0.22f, 0.03f), check);
    col += float3(1.f, 0.72f, 0.25f) * ring * (0.55f + au.level * 0.9f);
    col += float3(1.f, 0.45f, 0.08f) * seam * 0.5f;
    col *= smoothstep(0.02f, 0.32f, r);                         // The far end falls away to black.
    col += float3(1.f, 0.6f, 0.2f) * exp(-r * 9.f) * au.bass * 1.4f;
    return col;
}

// 1 · Aurora: hanging curtains over a night sky, green, teal and violet.
static float3 aurora(float2 p, float t, Audio au) {
    float2 q = float2(p.x, -p.y);
    float3 col = mix(float3(0.f, 0.01f, 0.03f), float3(0.01f, 0.03f, 0.09f), smoothstep(-0.5f, 0.5f, q.y));
    float2 cell = floor(q * 70.f);
    float star = step(0.985f, hash21(cell)) * (1.f - smoothstep(0.f, 0.35f, length(fract(q * 70.f) - 0.5f)));
    col += star * (0.35f + 0.65f * au.high) * (0.6f + 0.4f * sin(t * 3.f + hash21(cell) * 40.f));
    const float3 hues[4] = { float3(0.1f, 1.f, 0.45f), float3(0.05f, 0.8f, 0.85f),
                             float3(0.55f, 0.25f, 1.f), float3(0.2f, 1.f, 0.25f) };
    for (int i = 0; i < 4; i++) {
        float f = float(i);
        float edge = 0.22f - f * 0.13f
            + 0.09f * sin(q.x * 2.1f + t * 0.33f + f * 1.7f)
            + 0.035f * sin(q.x * 5.3f - t * 0.57f + f * 2.3f);
        float d = q.y - edge;
        float folds = 0.55f + 0.45f * sin(q.x * 38.f + 3.f * sin(q.x * 6.f + t * 0.8f + f) + f * 2.f);
        float curtain = smoothstep(-0.012f, 0.006f, d) * exp(-max(d, 0.f) * (7.f - au.mid * 3.f));
        col += hues[i] * curtain * folds * (0.38f + au.level * 0.55f + (i == 0 ? au.bass * 0.4f : 0.f));
    }
    return col;
}

// 2 · Neon kaleidoscope: a six-fold mirror of a sliding triangle lattice, magenta and cyan.
static float3 kaleidoscope(float2 p, float t, Audio au) {
    float2 q = rotate(p, t * 0.11f);
    float r = length(q);
    float seg = PI / 3.f;
    float a = wrap(atan2(q.y, q.x), seg);
    a = abs(a - seg * 0.5f);
    q = float2(cos(a), sin(a)) * r * (3.2f - au.mid * 0.6f) + float2(t * 0.22f, 0.f);
    float l1 = abs(fract(q.x) - 0.5f);
    float l2 = abs(fract(q.x * 0.5f + q.y * 0.866f) - 0.5f);
    float l3 = abs(fract(q.x * 0.5f - q.y * 0.866f) - 0.5f);
    float3 col = float3(0.02f, 0.f, 0.04f);
    col += float3(1.f, 0.1f, 0.7f) * exp(-l1 * 34.f) * (0.7f + au.bass * 0.8f);
    col += float3(0.1f, 0.85f, 1.f) * exp(-min(l2, l3) * 34.f) * (0.6f + au.high * 0.9f);
    float tile = hash21(floor(float2(q.x * 2.f, q.y * 1.155f)));
    col += float3(0.5f, 0.05f, 0.6f) * step(0.82f, tile) * (0.25f + au.level * 0.5f);
    col *= 1.f - smoothstep(0.15f, 1.15f, r);
    col += float3(1.f, 0.85f, 1.f) * exp(-r * 14.f) * au.bass;
    return col;
}

// 3 · Liquid chrome: a slow folded metal surface with hard white glints, steel and ice blue.
static float3 liquidChrome(float2 p, float t, Audio au) {
    float2 q = p * 2.4f;
    for (int i = 1; i <= 4; i++) {
        float f = float(i);
        q += 0.5f / f * sin(q.yx * f * 1.7f + float2(t * 0.31f, -t * 0.4f) + f);
    }
    float v = sin(q.x * 1.8f + q.y * 1.2f + au.bass * 0.8f);
    float3 col = mix(float3(0.01f, 0.02f, 0.06f), float3(0.32f, 0.46f, 0.68f), smoothstep(-0.9f, 0.9f, v));
    float band = sin(v * 3.2f + q.y * 0.6f);
    col += float3(0.75f, 0.88f, 1.f) * pow(max(band, 0.f), 22.f) * (0.7f + au.high * 0.8f);
    col += float3(0.15f, 0.35f, 0.8f) * pow(max(-band, 0.f), 6.f) * au.mid * 0.6f;
    return col * (0.75f + au.level * 0.45f);
}

// 4 · Hyperspace: star streaks flying out of a violet nebula.
static float3 hyperspace(float2 p, float t, Audio au) {
    float r = length(p);
    float a = atan2(p.y, p.x) / TAU + 0.5f;
    float swirl = 0.55f + 0.45f * sin(a * TAU * 3.f + r * 6.f - t * 0.25f);
    float3 col = mix(float3(0.16f, 0.02f, 0.3f), float3(0.02f, 0.08f, 0.3f), swirl) * swirl
        * (1.f - smoothstep(0.05f, 0.95f, r)) * (0.6f + au.mid * 0.6f);
    for (int layer = 0; layer < 3; layer++) {
        float sectors = layer == 0 ? 96.f : (layer == 1 ? 61.f : 143.f);
        float s = a * sectors;
        float id = floor(s) + float(layer) * 300.f;
        float h = hash11(id);
        float travel = fract(h * 7.31f + t * (0.18f + h * 0.32f));
        float head = travel * travel * 1.25f;
        float tail = 0.03f + 0.22f * travel + au.bass * 0.08f;
        float along = r - head;
        float streak = smoothstep(-tail, 0.f, along) * (1.f - smoothstep(0.f, 0.006f, along));
        float across = abs(fract(s) - 0.5f) * TAU * r / sectors;
        float width = 0.002f + 0.005f * travel;
        streak *= (1.f - smoothstep(0.f, width, across)) * step(0.2f, h);
        col += mix(float3(0.55f, 0.7f, 1.f), float3(1.f), travel) * streak * (0.8f + au.level * 1.2f);
    }
    col += float3(0.7f, 0.75f, 1.f) * exp(-r * 22.f) * (0.3f + au.bass * 1.5f);
    return col;
}

// 5 · Spectrum halo: six concentric rings rippling with the bands, full spectrum on black.
static float3 spectrumHalo(float2 p, float t, Audio au) {
    float r = length(p);
    float a = atan2(p.y, p.x);
    float3 col = float3(0.f);
    for (int i = 0; i < 6; i++) {
        float f = float(i);
        float drive = i < 2 ? au.bass : (i < 4 ? au.mid : au.high);
        float lobes = 3.f + f * 2.f;
        float dir = (i & 1) == 0 ? 1.f : -1.f;
        float radius = 0.07f + f * 0.068f + 0.012f * sin(t * 0.9f + f);
        float wave = (0.006f + drive * 0.045f) * sin(a * lobes + dir * t * (0.5f + f * 0.12f));
        float d = abs(r - radius - wave);
        float3 hue = 0.5f + 0.5f * cos(TAU * (f / 6.f + float3(0.f, 0.33f, 0.67f)));
        col += hue * (exp(-d * 150.f) + 0.22f * exp(-d * 22.f)) * (0.55f + drive * 0.9f);
    }
    return col;
}

// 6 · Golden bloom: layered rose petals breathing open on deep plum.
static float3 goldenBloom(float2 p, float t, Audio au) {
    float r = length(p);
    float a = atan2(p.y, p.x);
    float3 col = mix(float3(0.13f, 0.02f, 0.15f), float3(0.f), smoothstep(0.1f, 0.9f, r));
    const float3 tones[3] = { float3(0.75f, 0.12f, 0.3f), float3(0.95f, 0.42f, 0.08f), float3(1.f, 0.8f, 0.3f) };
    for (int j = 0; j < 3; j++) {
        float f = float(j);
        float petals = 5.f + f * 3.f;
        float turn = a + t * 0.08f * ((j & 1) == 0 ? 1.f : -1.f) + f;
        float size = 0.43f - f * 0.12f + 0.025f * sin(t * 0.7f + f * 2.f) + au.bass * 0.045f;
        float outline = size * (0.5f + 0.5f * pow(abs(cos(turn * petals * 0.5f)), 0.7f));
        float inside = 1.f - smoothstep(outline - 0.004f, outline + 0.004f, r);
        col = mix(col, tones[j] * (0.3f + 0.7f * r / max(outline, 0.001f)), inside);
        col += float3(1.f, 0.85f, 0.45f) * exp(-abs(r - outline) * 110.f) * (0.5f + au.mid * 0.8f);
    }
    col += float3(1.f, 0.95f, 0.7f) * exp(-r * 30.f) * (0.4f + au.high);
    return col * (0.8f + au.level * 0.35f);
}

// 7 · Cell division: drifting Voronoi membranes in acid lime, cells flashing on the beat.
static float3 cellDivision(float2 p, float t, Audio au) {
    float2 q = p * 5.f + float2(t * 0.06f, t * 0.17f);
    float2 cell = floor(q);
    float2 local = fract(q);
    float near = 8.f, second = 8.f;
    float2 nearID = float2(0.f);
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            float2 n = float2(float(x), float(y));
            float2 id = cell + n;
            float h = hash21(id);
            float2 seed = 0.5f + 0.38f * sin(t * (0.5f + h * 0.6f) + TAU * float2(h, hash21(id + 19.f)));
            float d = length(n + seed - local);
            if (d < near) { second = near; near = d; nearID = id; }
            else if (d < second) { second = d; }
        }
    }
    float membrane = 1.f - smoothstep(0.f, 0.05f + au.high * 0.04f, second - near);
    float h = hash21(nearID + 7.f);
    float lit = smoothstep(0.55f, 1.f, h) * (0.25f + au.bass * 1.2f);
    float3 col = float3(0.f, 0.03f, 0.02f);
    col += float3(0.f, 0.55f, 0.32f) * lit * (1.f - near);
    col += float3(0.65f, 1.f, 0.1f) * membrane * (0.6f + au.level * 0.6f);
    col += float3(0.85f, 1.f, 0.5f) * exp(-near * 16.f) * 0.35f * (0.5f + au.mid);
    return col;
}

static float3 composition(int index, float2 p, float t, Audio au) {
    switch (index) {
        case 0: return emberTunnel(p, t, au);
        case 1: return aurora(p, t, au);
        case 2: return kaleidoscope(p, t, au);
        case 3: return liquidChrome(p, t, au);
        case 4: return hyperspace(p, t, au);
        case 5: return spectrumHalo(p, t, au);
        case 6: return goldenBloom(p, t, au);
        default: return cellDivision(p, t, au);
    }
}

/// `presets`: current index, outgoing index (negative for none), linear fade progress.
/// `clocks`: current and outgoing preset times. `audio`: loudness, bass, mid, treble, each 0...1.
[[ stitchable ]] half4 presetField(float2 position, half4 source, float2 size, float3 presets,
                                  float2 clocks, float4 audio) {
    float2 p = (position - size * 0.5f) / max(1.f, min(size.x, size.y));
    Audio au = { saturate(audio.x), saturate(audio.y), saturate(audio.z), saturate(audio.w) };
    float3 rgb = composition(int(presets.x + 0.5f), p, clocks.x, au);
    float fade = smoothstep(0.f, 1.f, saturate(presets.z));
    if (presets.y >= 0.f && fade < 1.f) {
        rgb = mix(composition(int(presets.y + 0.5f), p, clocks.y, au), rgb, fade);
    }
    return half4(half3(saturate(rgb)), source.a);
}
