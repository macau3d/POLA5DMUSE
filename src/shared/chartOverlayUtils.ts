import type { Candle, PatternOverlayLine, PatternOverlayPoint } from './types.ts';

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedPointAnnotation {
  cx: number;
  cy: number;
  box: RectBox;
  label: string;
  displaced: boolean;
  isFuture: boolean;
}

export interface PlacedLineAnnotation {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: PatternOverlayLine['kind'];
  label?: string;
  labelBox?: RectBox;
  isProjectionEndpoint: boolean;
}

export interface RightTagInput {
  id: string;
  idealY: number;
  height: number;
  priority: number;
}

export interface PatternPolygonZone {
  pointsAttr: string;
  fill: string;
}

export function getTimeframeSecondsSafe(tf?: string): number {
  switch (tf) {
    case '1m':
      return 60;
    case '15m':
      return 900;
    case '1h':
      return 3600;
    case '5m':
    default:
      return 300;
  }
}

export function estimateBarSeconds(candles: Candle[], fallbackSec = 300): number {
  if (candles.length < 2) return fallbackSec;
  const diffs: number[] = [];
  const stepSample = Math.max(1, Math.floor(candles.length / 24));
  for (let i = stepSample; i < candles.length; i += stepSample) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0 && d <= 86400) diffs.push(d);
  }
  if (diffs.length === 0) return fallbackSec;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || fallbackSec;
}

/**
 * Maps timestamps to exact X coordinates without distorting slopes when zooming/panning.
 * - Timestamps inside `candles` align to bar centers (with linear interpolation for sub-bar timestamps).
 * - Timestamps left of the visible window extrapolate linearly left (to be cropped cleanly by SVG clipPath).
 * - Future timestamps right of the last visible bar map smoothly into the right-side breathing margin.
 */
export function createTimeToX(params: {
  candles: Candle[];
  padLeft: number;
  plotW: number;
  totalSlots: number;
  timeframeSec?: number;
  maxFutureBarsFromLast?: number;
}): {
  timeToX: (t: number) => number;
  xForIndex: (idx: number) => number;
  step: number;
  barSec: number;
} {
  const { candles, padLeft, plotW, totalSlots, timeframeSec = 300, maxFutureBarsFromLast = 0 } = params;
  const slots = Math.max(1, totalSlots);
  const step = plotW / slots;
  const xForIndex = (idx: number) => padLeft + idx * step + step * 0.5;
  const barSec = estimateBarSeconds(candles, timeframeSec);

  if (candles.length === 0) {
    return {
      timeToX: () => padLeft + plotW * 0.5,
      xForIndex,
      step,
      barSec,
    };
  }

  const exactMap = new Map<number, number>();
  for (let i = 0; i < candles.length; i++) {
    exactMap.set(candles[i].time, xForIndex(i));
  }
  const firstTime = candles[0].time;
  const lastIdx = candles.length - 1;
  const lastTime = candles[lastIdx].time;
  const availableRightSlots = Math.max(0.5, slots - candles.length);
  const futureScale =
    maxFutureBarsFromLast > availableRightSlots - 0.6 && maxFutureBarsFromLast > 0
      ? (availableRightSlots - 0.6) / maxFutureBarsFromLast
      : 1;

  const timeToX = (t: number): number => {
    const exact = exactMap.get(t);
    if (exact !== undefined) return exact;

    if (t < firstTime) {
      const barsBefore = (firstTime - t) / barSec;
      return xForIndex(0) - barsBefore * step;
    }

    if (t > lastTime) {
      const barsAfter = (t - lastTime) / barSec;
      const mappedBars = Math.min(availableRightSlots - 0.45, barsAfter * futureScale);
      return xForIndex(lastIdx) + mappedBars * step;
    }

    // Binary search for bracketing candles when timestamp falls between bars
    let lo = 0;
    let hi = lastIdx;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time <= t) lo = mid;
      else hi = mid;
    }
    const c0 = candles[lo];
    const c1 = candles[hi];
    const spanT = Math.max(1, c1.time - c0.time);
    const frac = (t - c0.time) / spanT;
    return xForIndex(lo) + frac * step;
  };

  return { timeToX, xForIndex, step, barSec };
}

function boxesOverlap(a: RectBox, b: RectBox, pad = 3): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

function clampRect(r: RectBox, bounds: { left: number; right: number; top: number; bottom: number }): RectBox {
  const x = Math.max(bounds.left, Math.min(bounds.right - r.w, r.x));
  const y = Math.max(bounds.top, Math.min(bounds.bottom - r.h, r.y));
  return { ...r, x, y };
}

function clipSegmentToHorizontalBounds(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  left: number,
  right: number
): { x1: number; y1: number; x2: number; y2: number; visible: boolean } {
  if (Math.max(x1, x2) < left || Math.min(x1, x2) > right) {
    return { x1, y1, x2, y2, visible: false };
  }
  let nx1 = x1;
  let ny1 = y1;
  let nx2 = x2;
  let ny2 = y2;
  const dx = x2 - x1;
  if (Math.abs(dx) > 0.001) {
    if (nx1 < left) {
      const t = (left - x1) / dx;
      nx1 = left;
      ny1 = y1 + t * (y2 - y1);
    }
    if (nx1 > right) {
      const t = (right - x1) / dx;
      nx1 = right;
      ny1 = y1 + t * (y2 - y1);
    }
    if (nx2 < left) {
      const t = (left - x1) / dx;
      nx2 = left;
      ny2 = y1 + t * (y2 - y1);
    }
    if (nx2 > right) {
      const t = (right - x1) / dx;
      nx2 = right;
      ny2 = y1 + t * (y2 - y1);
    }
  }
  return { x1: nx1, y1: ny1, x2: nx2, y2: ny2, visible: true };
}

/**
 * Builds an optional subtle shaded channel polygon when a pattern has both RESISTANCE and SUPPORT lines.
 */
export function buildPatternZonePolygon(
  lines: PatternOverlayLine[],
  timeToX: (t: number) => number,
  yForPrice: (p: number) => number,
  direction: 'BUY' | 'SELL'
): PatternPolygonZone | null {
  const resLine = lines.find((l) => l.kind === 'RESISTANCE');
  const supLine = lines.find((l) => l.kind === 'SUPPORT');
  if (!resLine || !supLine) return null;

  const r1x = timeToX(resLine.fromTime);
  const r1y = yForPrice(resLine.fromPrice);
  const r2x = timeToX(resLine.toTime);
  const r2y = yForPrice(resLine.toPrice);

  const s1x = timeToX(supLine.fromTime);
  const s1y = yForPrice(supLine.fromPrice);
  const s2x = timeToX(supLine.toTime);
  const s2y = yForPrice(supLine.toPrice);

  const pts = [
    `${r1x.toFixed(1)},${r1y.toFixed(1)}`,
    `${r2x.toFixed(1)},${r2y.toFixed(1)}`,
    `${s2x.toFixed(1)},${s2y.toFixed(1)}`,
    `${s1x.toFixed(1)},${s1y.toFixed(1)}`,
  ].join(' ');

  return {
    pointsAttr: pts,
    fill: direction === 'BUY' ? '#10B981' : '#A78BFA',
  };
}

/**
 * Places pattern pivot point tags and line labels cleanly without overlapping candles, signals, or each other.
 */
export function resolvePatternAnnotations(params: {
  lines: PatternOverlayLine[];
  points: PatternOverlayPoint[];
  candles: Candle[];
  timeToX: (t: number) => number;
  yForPrice: (p: number) => number;
  bounds: { left: number; right: number; top: number; bottom: number };
  initialObstacles?: RectBox[];
  minLineLenForLabel?: number;
}): {
  placedPoints: PlacedPointAnnotation[];
  placedLines: PlacedLineAnnotation[];
} {
  const {
    lines,
    points,
    candles,
    timeToX,
    yForPrice,
    bounds,
    initialObstacles = [],
    minLineLenForLabel = 42,
  } = params;

  const occupied: RectBox[] = [...initialObstacles];
  const candleMap = new Map<number, Candle>();
  for (const c of candles) candleMap.set(c.time, c);
  const lastCandleTime = candles[candles.length - 1]?.time ?? 0;

  // Median price across pattern points helps infer peaks vs valleys cleanly
  const sortedPrices = points.map((p) => p.price).filter(Number.isFinite).sort((a, b) => a - b);
  const medianPrice = sortedPrices.length > 0 ? sortedPrices[Math.floor(sortedPrices.length / 2)] : 0;

  const findFreeBox = (candidates: RectBox[], pad = 3): { box: RectBox; overlapped: boolean } => {
    for (const raw of candidates) {
      const c = clampRect(raw, bounds);
      if (!occupied.some((o) => boxesOverlap(c, o, pad))) {
        return { box: c, overlapped: false };
      }
    }
    return { box: clampRect(candidates[0], bounds), overlapped: true };
  };

  // 1. Place pivot point annotations first (highest readability priority)
  const placedPoints: PlacedPointAnnotation[] = [];
  for (const pt of points) {
    const cx = timeToX(pt.time);
    const cy = yForPrice(pt.price);
    // Skip off-screen pivot points when zoomed in so labels don't pile up on borders
    if (cx < bounds.left - 3 || cx > bounds.right + 3) continue;
    if (cy < bounds.top - 14 || cy > bounds.bottom + 14) continue;

    const w = Math.max(22, pt.label.length * 6.4 + 10);
    const h = 15;
    const isFuture = pt.time > lastCandleTime;

    // Infer whether point is a valley/low or peak/high
    const bar = candleMap.get(pt.time);
    const lblUpper = pt.label.toUpperCase();
    let preferBelow = pt.price < medianPrice;
    if (bar) {
      const distLow = Math.abs(pt.price - bar.low);
      const distHigh = Math.abs(bar.high - pt.price);
      if (distLow + 0.01 < distHigh) preferBelow = true;
      else if (distHigh + 0.01 < distLow) preferBelow = false;
    }
    if (/^(L1|L2|L3|S1|S2|S3|BASE|PAW|TAIL|BOT)/.test(lblUpper)) preferBelow = true;
    if (/^(R1|R2|PUNCAK|HANDLE|HUMP|HEAD|TOP)/.test(lblUpper)) preferBelow = false;

    const makeBox = (dx: number, dy: number): RectBox => ({
      x: cx - w / 2 + dx,
      y: cy + dy,
      w,
      h,
    });

    const candidates: RectBox[] = isFuture
      ? [
          { x: cx + 9, y: cy - h / 2, w, h },
          makeBox(0, -23),
          makeBox(0, 10),
          makeBox(-w / 2 - 10, -h / 2),
          makeBox(0, -39),
          makeBox(0, 26),
        ]
      : preferBelow
      ? [
          makeBox(0, 11),
          makeBox(0, 26),
          makeBox(-22, 13),
          makeBox(22, 13),
          makeBox(0, 41),
          makeBox(0, -24),
          makeBox(-26, -24),
          makeBox(26, -24),
        ]
      : [
          makeBox(0, -24),
          makeBox(0, -39),
          makeBox(-22, -24),
          makeBox(22, -24),
          makeBox(0, -54),
          makeBox(0, 11),
          makeBox(-26, 13),
          makeBox(26, 13),
        ];

    const { box } = findFreeBox(candidates, 4);
    occupied.push(box);

    // Also reserve a small halo around the dot itself so line labels don't sit on top of the pivot dot
    occupied.push({ x: cx - 7, y: cy - 7, w: 14, h: 14 });

    const boxCenterY = box.y + box.h / 2;
    const boxCenterX = box.x + box.w / 2;
    const dist = Math.hypot(boxCenterX - cx, boxCenterY - cy);

    placedPoints.push({
      cx,
      cy,
      box,
      label: pt.label,
      displaced: dist > 23,
      isFuture,
    });
  }

  // 2. Process line segments and place non-overlapping segment labels
  const placedLines: PlacedLineAnnotation[] = [];
  for (const ln of lines) {
    const rawX1 = timeToX(ln.fromTime);
    const rawY1 = yForPrice(ln.fromPrice);
    const rawX2 = timeToX(ln.toTime);
    const rawY2 = yForPrice(ln.toPrice);

    const clipped = clipSegmentToHorizontalBounds(rawX1, rawY1, rawX2, rawY2, bounds.left, bounds.right);
    if (!clipped.visible) continue;

    const segLen = Math.hypot(clipped.x2 - clipped.x1, clipped.y2 - clipped.y1);
    const isProjectionEndpoint = ln.kind === 'PROJECTION' || ln.kind === 'TARGET_LINE';

    let labelBox: RectBox | undefined;
    if (ln.label && segLen >= minLineLenForLabel) {
      const lw = Math.max(36, ln.label.length * 5.4 + 10);
      const lh = 14;
      const mx = (clipped.x1 + clipped.x2) / 2;
      const my = (clipped.y1 + clipped.y2) / 2;

      const preferAbove = ln.kind === 'RESISTANCE' || ln.kind === 'TARGET_LINE';
      const preferBelow = ln.kind === 'SUPPORT';

      const makeL = (ox: number, oy: number): RectBox => ({
        x: mx - lw / 2 + ox,
        y: my + oy,
        w: lw,
        h: lh,
      });

      const candidates: RectBox[] = preferBelow
        ? [
            makeL(0, 6),
            makeL(0, 21),
            makeL(-28, 7),
            makeL(28, 7),
            makeL(0, -20),
            makeL(0, 35),
          ]
        : preferAbove
        ? [
            makeL(0, -19),
            makeL(0, -34),
            makeL(-28, -19),
            makeL(28, -19),
            makeL(0, 7),
            makeL(0, -48),
          ]
        : isProjectionEndpoint
        ? [
            makeL(0, -20),
            makeL(0, 8),
            makeL(-24, -20),
            makeL(18, 9),
            makeL(0, -35),
            makeL(0, 23),
          ]
        : [
            makeL(0, -18),
            makeL(0, 7),
            makeL(-26, -18),
            makeL(26, 7),
            makeL(0, -33),
            makeL(0, 22),
          ];

      const { box, overlapped } = findFreeBox(candidates, 4);
      if (!overlapped || segLen >= 68) {
        occupied.push(box);
        labelBox = box;
      }
    }

    placedLines.push({
      x1: rawX1,
      y1: rawY1,
      x2: rawX2,
      y2: rawY2,
      kind: ln.kind,
      label: labelBox ? ln.label : undefined,
      labelBox,
      isProjectionEndpoint,
    });
  }

  return { placedPoints, placedLines };
}

/**
 * Vertically de-overlaps right-axis or left-edge tag boxes while honoring priority order.
 */
export function deOverlapVerticalTags(
  items: RightTagInput[],
  topBound: number,
  bottomBound: number,
  gap = 2
): Map<string, number> {
  const placed: { y: number; h: number }[] = [];
  const result = new Map<string, number>();

  const ordered = [...items].sort((a, b) => a.priority - b.priority);
  for (const item of ordered) {
    const h = item.height;
    const minY = topBound;
    const maxY = Math.max(minY, bottomBound - h);
    const ideal = Math.max(minY, Math.min(maxY, item.idealY - h / 2));

    const collides = (y: number) =>
      placed.some((p) => !(y + h + gap <= p.y || p.y + p.h + gap <= y));

    let chosen = ideal;
    if (collides(chosen)) {
      const step = h + gap;
      let found: number | null = null;
      for (let k = 1; k <= 12; k++) {
        const up = Math.max(minY, ideal - k * step);
        if (!collides(up)) {
          found = up;
          break;
        }
        const down = Math.min(maxY, ideal + k * step);
        if (!collides(down)) {
          found = down;
          break;
        }
      }
      if (found !== null) chosen = found;
    }

    placed.push({ y: chosen, h });
    result.set(item.id, chosen);
  }

  return result;
}
