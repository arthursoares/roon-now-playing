<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';

const props = defineProps<{
  levels: readonly [number, number];
}>();

type Channel = 'L' | 'R';

const MAX_DRAW_RATE = 30;
const DRAW_INTERVAL = 1_000 / MAX_DRAW_RATE;
const SETTLED_THRESHOLD = 0.01;

const leftCanvas = ref<HTMLCanvasElement | null>(null);
const rightCanvas = ref<HTMLCanvasElement | null>(null);
const leftNeedle = ref<HTMLElement | null>(null);
const rightNeedle = ref<HTMLElement | null>(null);
const displayedLevels: [number, number] = [safeLevel(props.levels[0]), safeLevel(props.levels[1])];
let animationFrame: number | undefined;
let previousTime = 0;
let previousDrawTime = 0;
let resizeObserver: ResizeObserver | undefined;

const scaleMarks = [
  { vu: -20, label: '−20' },
  { vu: -10, label: '−10' },
  { vu: -6, label: '−6' },
  { vu: -3, label: '−3' },
  { vu: 0, label: '0' },
  { vu: 3, label: '+3' },
];

function safeLevel(level: number): number {
  return Number.isFinite(level) ? level : -60;
}

function vuPosition(vu: number) {
  const clamped = Math.max(-20, Math.min(3, vu));
  if (clamped <= -10) return ((clamped + 20) / 10) * 0.24;
  if (clamped <= -3) return 0.24 + ((clamped + 10) / 7) * 0.29;
  return 0.53 + ((clamped + 3) / 6) * 0.47;
}

function vuAngle(vu: number) {
  return (-48 + vuPosition(vu) * 96) * Math.PI / 180;
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.roundRect(x, y, width, height, safeRadius);
}

function drawMeter(canvas: HTMLCanvasElement, needle: HTMLElement, channel: Channel) {
  const bounds = canvas.getBoundingClientRect();
  if (bounds.width < 2 || bounds.height < 2) return;

  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(bounds.width * pixelRatio);
  const height = Math.round(bounds.height * pixelRatio);
  const renderSize = `${width}x${height}`;
  if (canvas.dataset.renderSize === renderSize) return;
  canvas.dataset.renderSize = renderSize;
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, bounds.width, bounds.height);

  const w = bounds.width;
  const h = bounds.height;
  const inset = Math.max(8, Math.min(w, h) * 0.035);
  const faceX = inset;
  const faceY = inset;
  const faceWidth = w - inset * 2;
  const faceHeight = h - inset * 2;
  const faceRadius = Math.max(8, Math.min(22, Math.min(w, h) * 0.07));

  context.save();
  context.shadowColor = 'rgba(0, 0, 0, 0.48)';
  context.shadowBlur = Math.max(8, inset * 1.4);
  context.shadowOffsetY = Math.max(3, inset * 0.4);
  roundedRect(context, faceX, faceY, faceWidth, faceHeight, faceRadius);
  context.fillStyle = '#e8dfc7';
  context.fill();
  context.restore();

  roundedRect(context, faceX, faceY, faceWidth, faceHeight, faceRadius);
  const faceGradient = context.createLinearGradient(0, faceY, 0, faceY + faceHeight);
  faceGradient.addColorStop(0, '#f4ecd8');
  faceGradient.addColorStop(0.58, '#e8dfc7');
  faceGradient.addColorStop(1, '#d7cdb5');
  context.fillStyle = faceGradient;
  context.fill();
  context.strokeStyle = 'rgba(52, 48, 41, 0.7)';
  context.lineWidth = Math.max(1, Math.min(w, h) * 0.006);
  context.stroke();

  context.save();
  roundedRect(context, faceX, faceY, faceWidth, faceHeight, faceRadius);
  context.clip();
  const glow = context.createRadialGradient(w * 0.5, h * 0.18, 0, w * 0.5, h * 0.18, w * 0.55);
  glow.addColorStop(0, 'rgba(255, 252, 235, 0.72)');
  glow.addColorStop(1, 'rgba(255, 252, 235, 0)');
  context.fillStyle = glow;
  context.fillRect(faceX, faceY, faceWidth, faceHeight);
  context.restore();

  const centerX = w * 0.5;
  const pivotY = faceY + faceHeight * 0.89;
  const radius = Math.min(faceWidth * 0.48, faceHeight * 0.69);
  const tickOuter = radius;
  const labelRadius = radius * 0.74;
  const majorFont = Math.max(9, Math.min(20, radius * 0.095));
  const minorSteps = 46;

  for (let step = 0; step <= minorSteps; step += 1) {
    const vu = -20 + (23 * step) / minorSteps;
    const angle = vuAngle(vu);
    const isPositive = vu >= 0;
    const inner = tickOuter - Math.max(3, radius * 0.045);
    context.beginPath();
    context.moveTo(centerX + Math.sin(angle) * inner, pivotY - Math.cos(angle) * inner);
    context.lineTo(centerX + Math.sin(angle) * tickOuter, pivotY - Math.cos(angle) * tickOuter);
    context.strokeStyle = isPositive ? 'rgba(151, 43, 36, 0.62)' : 'rgba(53, 50, 44, 0.35)';
    context.lineWidth = Math.max(0.7, radius * 0.005);
    context.stroke();
  }

  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `600 ${majorFont}px ui-sans-serif, system-ui, sans-serif`;
  scaleMarks.forEach(({ vu, label }) => {
    const angle = vuAngle(vu);
    const isPositive = vu > 0;
    const tickInner = tickOuter - Math.max(8, radius * 0.105);
    context.beginPath();
    context.moveTo(centerX + Math.sin(angle) * tickInner, pivotY - Math.cos(angle) * tickInner);
    context.lineTo(centerX + Math.sin(angle) * tickOuter, pivotY - Math.cos(angle) * tickOuter);
    context.strokeStyle = isPositive ? '#9a332d' : '#3f3b34';
    context.lineWidth = Math.max(1.2, radius * 0.012);
    context.stroke();
    context.fillStyle = isPositive ? '#903029' : '#4a463e';
    context.fillText(
      label,
      centerX + Math.sin(angle) * labelRadius,
      pivotY - Math.cos(angle) * labelRadius,
    );
  });

  const arcStart = vuAngle(-20) - Math.PI / 2;
  const arcZero = vuAngle(0) - Math.PI / 2;
  const arcEnd = vuAngle(3) - Math.PI / 2;
  context.lineWidth = Math.max(1.5, radius * 0.014);
  context.beginPath();
  context.arc(centerX, pivotY, tickOuter + radius * 0.055, arcStart, arcZero);
  context.strokeStyle = 'rgba(63, 59, 52, 0.72)';
  context.stroke();
  context.beginPath();
  context.arc(centerX, pivotY, tickOuter + radius * 0.055, arcZero, arcEnd);
  context.strokeStyle = '#a93e35';
  context.stroke();

  const titleX = faceX + faceWidth * 0.055;
  const titleY = faceY + faceHeight * 0.1;
  context.textAlign = 'left';
  context.fillStyle = '#49443b';
  context.font = `700 ${Math.max(14, Math.min(30, radius * 0.16))}px ui-sans-serif, system-ui, sans-serif`;
  context.letterSpacing = `${Math.max(1, radius * 0.012)}px`;
  context.fillText('VU', titleX, titleY);
  context.letterSpacing = '0px';
  context.fillStyle = 'rgba(73, 68, 59, 0.7)';
  context.font = `600 ${Math.max(8, Math.min(15, radius * 0.073))}px ui-sans-serif, system-ui, sans-serif`;
  context.fillText('0 VU = −18 dBFS', titleX, titleY + Math.max(14, radius * 0.13));

  const needleLength = radius * 0.91;
  const needleTail = radius * 0.08;
  const needleWidth = Math.max(2, radius * 0.016);
  const pivotRadius = Math.max(5, radius * 0.052);
  needle.style.left = `${centerX - needleWidth / 2}px`;
  needle.style.top = `${pivotY - needleLength}px`;
  needle.style.width = `${needleWidth}px`;
  needle.style.height = `${needleLength + needleTail}px`;
  needle.style.transformOrigin = `50% ${needleLength}px`;
  needle.parentElement?.style.setProperty('--pivot-left', `${centerX - pivotRadius}px`);
  needle.parentElement?.style.setProperty('--pivot-top', `${pivotY - pivotRadius}px`);
  needle.parentElement?.style.setProperty('--pivot-size', `${pivotRadius * 2}px`);

  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';
  context.fillStyle = 'rgba(44, 41, 36, 0.82)';
  context.font = `700 ${Math.max(11, Math.min(24, radius * 0.12))}px ui-sans-serif, system-ui, sans-serif`;
  context.fillText(channel, faceX + faceWidth * 0.055, faceY + faceHeight * 0.91);
}

function drawAll() {
  if (leftCanvas.value && leftNeedle.value) drawMeter(leftCanvas.value, leftNeedle.value, 'L');
  if (rightCanvas.value && rightNeedle.value) drawMeter(rightCanvas.value, rightNeedle.value, 'R');
  updateNeedles();
}

function updateNeedles() {
  if (leftNeedle.value) leftNeedle.value.style.transform = `rotate(${vuAngle(displayedLevels[0] + 18)}rad)`;
  if (rightNeedle.value) rightNeedle.value.style.transform = `rotate(${vuAngle(displayedLevels[1] + 18)}rad)`;
}

function scheduleAnimation() {
  if (animationFrame !== undefined) return;
  previousTime = 0;
  previousDrawTime = 0;
  animationFrame = window.requestAnimationFrame(animate);
}

function animate(time: number) {
  animationFrame = undefined;
  if (!previousTime) {
    previousTime = time;
    animationFrame = window.requestAnimationFrame(animate);
    return;
  }

  const elapsed = Math.min((time - previousTime) / 1_000, 0.05);
  previousTime = time;
  let needsUpdate = false;
  let isMoving = false;
  for (let index = 0; index < displayedLevels.length; index += 1) {
    const target = safeLevel(props.levels[index]);
    const difference = target - displayedLevels[index];
    if (Math.abs(difference) <= SETTLED_THRESHOLD) {
      if (difference !== 0) {
        displayedLevels[index] = target;
        needsUpdate = true;
      }
      continue;
    }
    const response = target > displayedLevels[index] ? 13 : 4.2;
    displayedLevels[index] += difference * (1 - Math.exp(-response * elapsed));
    needsUpdate = true;
    isMoving = true;
  }
  if (needsUpdate && (!previousDrawTime || time - previousDrawTime >= DRAW_INTERVAL || !isMoving)) {
    updateNeedles();
    previousDrawTime = time;
  }
  if (isMoving) animationFrame = window.requestAnimationFrame(animate);
}

watch(
  () => [props.levels[0], props.levels[1]] as const,
  scheduleAnimation,
);

onMounted(() => {
  resizeObserver = new ResizeObserver(drawAll);
  if (leftCanvas.value) resizeObserver.observe(leftCanvas.value);
  if (rightCanvas.value) resizeObserver.observe(rightCanvas.value);
  drawAll();
});

onUnmounted(() => {
  if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame);
  resizeObserver?.disconnect();
});
</script>

<template>
  <section class="dedicated-vu" role="img" aria-label="Stereo VU meters">
    <div class="meter-housing">
      <div class="meter-stage">
        <canvas ref="leftCanvas" aria-hidden="true" />
        <div ref="leftNeedle" class="needle-arm" aria-hidden="true">
          <span class="needle-shadow" />
          <span class="needle-blade" />
        </div>
        <span class="needle-pivot" aria-hidden="true" />
      </div>
    </div>
    <div class="meter-housing">
      <div class="meter-stage">
        <canvas ref="rightCanvas" aria-hidden="true" />
        <div ref="rightNeedle" class="needle-arm" aria-hidden="true">
          <span class="needle-shadow" />
          <span class="needle-blade" />
        </div>
        <span class="needle-pivot" aria-hidden="true" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.dedicated-vu {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 330px), 1fr));
  grid-auto-rows: minmax(0, 1fr);
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: clamp(8px, 1.4vmin, 24px);
  gap: clamp(8px, 1.4vmin, 24px);
  overflow: hidden;
  background:
    radial-gradient(circle at 50% -20%, rgba(255, 255, 255, 0.055), transparent 58%),
    #111213;
}

.meter-housing {
  box-sizing: border-box;
  display: flex;
  align-self: center;
  width: 100%;
  max-height: 100%;
  min-width: 0;
  min-height: 0;
  aspect-ratio: 1.35;
  padding: clamp(5px, 0.7vmin, 13px);
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.075);
  border-radius: clamp(12px, 1.4vmin, 24px);
  background: linear-gradient(145deg, #292a2b 0%, #171819 55%, #101112 100%);
  box-shadow:
    0 clamp(4px, 0.7vmin, 12px) clamp(10px, 1.8vmin, 32px) rgba(0, 0, 0, 0.34),
    inset 0 1px rgba(255, 255, 255, 0.055);
}

.meter-stage {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  contain: layout paint;
}

canvas {
  box-sizing: border-box;
  display: block;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.needle-arm {
  position: absolute;
  pointer-events: none;
  will-change: transform;
}

.needle-shadow,
.needle-blade {
  position: absolute;
  inset: 0;
  clip-path: polygon(25% 0, 75% 0, 100% 100%, 0 100%);
}

.needle-shadow {
  background: rgba(0, 0, 0, 0.24);
  transform: translate(1px, 1px);
}

.needle-blade {
  background: #25231f;
}

.needle-pivot {
  position: absolute;
  left: var(--pivot-left);
  top: var(--pivot-top);
  width: var(--pivot-size);
  height: var(--pivot-size);
  pointer-events: none;
  border-radius: 50%;
  background: radial-gradient(circle at 37.5% 35%, #817a6a 0, #393630 45%, #1b1a18 100%);
}

@media (max-aspect-ratio: 1 / 1) {
  .dedicated-vu {
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
  }

  .meter-housing {
    width: min(100%, 57vh);
  }
}
</style>
