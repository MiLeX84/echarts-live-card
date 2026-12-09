/**
 * Round the value of each [ts, value] point to `decimals` places (0–10).
 * Non-numeric values are left as they are. Returns the input when decimals is invalid.
 */
export function roundPoints(
  points: Array<[number, unknown]>,
  decimals: unknown,
): Array<[number, unknown]> {
  if (typeof decimals !== "number" || !Number.isInteger(decimals)) return points;
  if (decimals < 0 || decimals > 10) return points;
  const factor = 10 ** decimals;
  return points.map(([t, v]) => {
    const n = typeof v === "number" ? v : Number.NaN;
    return Number.isFinite(n) ? [t, Math.round(n * factor) / factor] : [t, v];
  });
}

export function downsample(
  points: Array<[number, unknown]>,
  maxPoints: number,
  method: "mean" | "last",
): Array<[number, unknown]> {
  if (points.length <= maxPoints || maxPoints <= 1) return points;

  const firstT = points[0][0];
  const lastT = points[points.length - 1][0];
  const span = Math.max(1, lastT - firstT);
  const bucketSize = span / maxPoints;

  const buckets: Array<Array<[number, unknown]>> = Array.from({ length: maxPoints }, () => []);
  for (const p of points) {
    const idx = Math.min(maxPoints - 1, Math.floor((p[0] - firstT) / bucketSize));
    buckets[idx].push(p);
  }

  const out: Array<[number, unknown]> = [];
  for (const b of buckets) {
    if (b.length === 0) continue;
    const t = b[b.length - 1][0];

    if (method === "last") {
      out.push([t, b[b.length - 1][1]]);
      continue;
    }

    let sum = 0;
    let count = 0;
    for (const [, v] of b) {
      const n = Number(v);
      if (Number.isFinite(n)) {
        sum += n;
        count += 1;
      }
    }

    out.push([t, count ? sum / count : b[b.length - 1][1]]);
  }

  // Guarantee last point is preserved (nice for step/line endings)
  const last = points[points.length - 1];
  const outLast = out[out.length - 1];
  if (outLast && outLast[0] !== last[0]) out.push(last);

  return out;
}
