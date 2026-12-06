// Native WebGL2 wireframe terrain. Spectrum history (24 bands × 128 rows at 30 Hz) ripples outward from a central
// peak: distance from the centre = age, direction = band (bass toward the camera, mirrored left/right).
import { BANDS, type SignalModel } from '../signalModel';
import { renderSize, type EngineOptions, type VisualizerEngine } from './types';

const ROWS = 128;
const GRID_X = 110;
const GRID_Z = 84;
const PUSH_INTERVAL_MS = 1000 / 30;
const RAMP_STOPS = 6;
const NEON = { low: [0.42, 0.26, 1.0], high: [0.35, 0.95, 1.0] };
/** Palette bands sampled for the height ramp, flat sea first (warm) to peaks last (cool). */
const RAMP_BANDS = [0, 4, 9, 14, 19, 23];
/** Brightest channel of every ramp colour is lifted to at least this, so the flat grid reads on dark covers. */
const MIN_RAMP_BRIGHTNESS = 0.7;

/** The fixed neon ramp (violet → cyan), used without artwork. Flat RGB triples, one per stop. */
export const NEON_RAMP: readonly number[] = Array.from({ length: RAMP_STOPS }, (_, stop) => {
  const t = stop / (RAMP_STOPS - 1);
  return NEON.low.map((low, channel) => low + (NEON.high[channel] - low) * t);
}).flat();

/**
 * Height colours from the cover palette: several evenly spread stops (so multi-colour covers show their range),
 * vivid-normalised like the other scenes and never dimmer than MIN_RAMP_BRIGHTNESS. Neon without a cover palette.
 */
export function terrainRamp(signal: SignalModel): number[] {
  if (!signal.hasPalette) return [...NEON_RAMP];
  return RAMP_BANDS.flatMap((band) => {
    const colour = signal.paletteColour(band);
    const brightest = Math.max(colour[0], colour[1], colour[2]);
    if (brightest < 0.02) return [MIN_RAMP_BRIGHTNESS, MIN_RAMP_BRIGHTNESS, MIN_RAMP_BRIGHTNESS];
    const lift = brightest < MIN_RAMP_BRIGHTNESS ? MIN_RAMP_BRIGHTNESS / brightest : 1;
    return colour.map((value) => Math.min(1, value * lift));
  });
}

const vertexSource = `#version 300 es
precision highp float;
in vec2 aGrid;
uniform sampler2D uHist;
uniform float uHead;
uniform float uLevel;
uniform mat4 uMVP;
out float vH;
out float vFog;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 p = vec2(mix(-4.5, 4.5, aGrid.x), mix(-1.0, 7.0, aGrid.y));
  vec2 d = p - vec2(0.0, 2.4);
  float r = length(d);
  float age = r / 3.6;
  float h = 0.0;
  if (age < 1.0) {
    float band = abs(atan(d.x, -d.y)) / 3.14159265;
    float row = uHead - age * float(${ROWS - 1});
    float lvl = texture(uHist, vec2((band * 23.0 + 0.5) / 24.0, (row + 0.5) / float(${ROWS}))).r;
    float fade = (1.0 - age) * (1.0 - age);
    h = pow(lvl, 2.6) * fade * 0.75 * (0.75 + 0.5 * hash(aGrid * 97.0));
  }
  h += pow(uLevel, 1.5) * 0.7 * exp(-r * r * 6.0);
  gl_Position = uMVP * vec4(p.x, h * 1.15, p.y, 1.0);
  vH = h;
  vFog = clamp((p.y + 1.0) / 8.0, 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
in float vH;
in float vFog;
uniform vec3 uRamp[${RAMP_STOPS}];
out vec4 color;
void main() {
  // Height picks a colour along the ramp: flat sea at the first stop, the highest peaks at the last.
  float t = clamp(vH * 1.8, 0.0, 1.0) * float(${RAMP_STOPS - 1});
  int stop = int(min(floor(t), float(${RAMP_STOPS - 2})));
  vec3 c = mix(uRamp[stop], uRamp[stop + 1], t - float(stop));
  color = vec4(c * (1.0 - vFog * 0.8) * 0.85, 1.0);
}`;

type Vec3 = [number, number, number];

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('shader allocation failed');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader compile failed');
  return shader;
}

function perspective(fovY: number, aspect: number, near: number, far: number): number[] {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}

function lookAt(eye: Vec3, target: Vec3, up: Vec3): number[] {
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = norm(sub(eye, target));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}

function multiply(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}

export function createTerrainEngine(canvas: HTMLCanvasElement, options: EngineOptions): VisualizerEngine {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  try {
    return buildTerrain(gl, canvas, options);
  } catch (error) {
    // The context exists but no engine will ever dispose it: release it before reporting the failure.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw error;
  }
}

function buildTerrain(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement, options: EngineOptions): VisualizerEngine {
  const { signal, renderScale } = options;

  const program = gl.createProgram();
  if (!program) throw new Error('program allocation failed');
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program link failed');

  const grid = new Float32Array(GRID_X * GRID_Z * 2);
  for (let j = 0; j < GRID_Z; j += 1) {
    for (let i = 0; i < GRID_X; i += 1) grid.set([i / (GRID_X - 1), j / (GRID_Z - 1)], (j * GRID_X + i) * 2);
  }
  const indices: number[] = [];
  const at = (i: number, j: number) => j * GRID_X + i;
  for (let j = 0; j < GRID_Z; j += 1) {
    for (let i = 0; i < GRID_X; i += 1) {
      if (i + 1 < GRID_X) indices.push(at(i, j), at(i + 1, j));
      if (j + 1 < GRID_Z) indices.push(at(i, j), at(i, j + 1));
      if (i + 1 < GRID_X && j + 1 < GRID_Z) indices.push(at(i, j), at(i + 1, j + 1));
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, grid, gl.STATIC_DRAW);
  const location = gl.getAttribLocation(program, 'aGrid');
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW);

  const history = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, history);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, BANDS, ROWS, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(BANDS * ROWS));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const name of ['uHist', 'uHead', 'uLevel', 'uMVP', 'uRamp']) uniforms[name] = gl.getUniformLocation(program, name);
  let head = 0;
  let lastPush = -Infinity;
  const row = new Uint8Array(BANDS);
  let disposed = false;
  // Re-read the palette only when the signal model says it changed (new track), never by recreating the engine.
  let paletteRevision = -1;
  let ramp: number[] = [...NEON_RAMP];
  [canvas.width, canvas.height] = renderSize(options.width, options.height, renderScale);

  return {
    render(now) {
      if (disposed) return;
      while (now - lastPush >= PUSH_INTERVAL_MS) {
        lastPush = lastPush < 0 || now - lastPush > 500 ? now : lastPush + PUSH_INTERVAL_MS;
        head = (head + 1) % ROWS;
        for (let b = 0; b < BANDS; b += 1) row[b] = Math.round(Math.max(0, Math.min(1, signal.levels[b])) * 255);
        gl.bindTexture(gl.TEXTURE_2D, history);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, head, BANDS, 1, gl.RED, gl.UNSIGNED_BYTE, row);
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const drift = Math.sin(now / 9000) * 0.25;
      const mvp = multiply(
        perspective((50 * Math.PI) / 180, canvas.width / canvas.height, 0.05, 40),
        lookAt([drift, 1.35, -1.3], [0, -0.45, 3.0], [0, 1, 0]),
      );
      gl.uniformMatrix4fv(uniforms.uMVP, false, mvp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, history);
      gl.uniform1i(uniforms.uHist, 0);
      gl.uniform1f(uniforms.uHead, head);
      gl.uniform1f(uniforms.uLevel, signal.level);
      if (signal.paletteRevision !== paletteRevision) {
        paletteRevision = signal.paletteRevision;
        ramp = terrainRamp(signal);
      }
      gl.uniform3fv(uniforms.uRamp, ramp);
      gl.drawElements(gl.LINES, indices.length, gl.UNSIGNED_INT, 0);
    },
    resize(width, height) {
      [canvas.width, canvas.height] = renderSize(width, height, renderScale);
    },
    setCover() {},
    setTrackText() {},
    setSampleRate() {},
    setFontFamily() {},
    setPreset() {},
    dispose() {
      if (disposed) return;
      disposed = true;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
