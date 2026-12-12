"use client";
import { useEffect, useRef } from "react";

/** Icosphere (one subdivision): 42 points, 120 edges. Built once. */
function icosphere() {
  const t = (1 + Math.sqrt(5)) / 2;
  let v: number[][] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const norm = (p: number[]) => { const l = Math.hypot(p[0], p[1], p[2]); return p.map((x) => x / l); };
  v = v.map(norm);
  const cache = new Map<string, number>();
  const mid = (a: number, b: number) => {
    const k = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (cache.has(k)) return cache.get(k)!;
    v.push(norm([(v[a][0] + v[b][0]) / 2, (v[a][1] + v[b][1]) / 2, (v[a][2] + v[b][2]) / 2]));
    cache.set(k, v.length - 1);
    return v.length - 1;
  };
  f = f.flatMap(([a, b, c]) => { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
  const edges = new Set<string>();
  for (const [a, b, c] of f) for (const [x, y] of [[a, b], [b, c], [c, a]]) edges.add(x < y ? `${x}_${y}` : `${y}_${x}`);
  return { v, e: [...edges].map((s) => s.split("_").map(Number) as [number, number]) };
}
const SPHERE = icosphere();

/**
 * The data core: a slowly turning wireframe globe around a glowing sphere, with ELISTER MED written across it.
 * Canvas, redrawn only while visible; the sphere and glow are plain CSS gradients so nothing heavy runs per frame.
 */
export function Globe({ size, pulse = false }: { size: number; pulse?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = size * dpr; cv.height = size * dpr;
    const g = cv.getContext("2d")!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, a = 0.6;
    const tilt = -0.35, ct = Math.cos(tilt), st = Math.sin(tilt);
    const draw = () => {
      a += reduce ? 0 : 0.0035;
      const ca = Math.cos(a), sa = Math.sin(a), R = size * 0.46 * dpr, c = (size * dpr) / 2;
      const p = SPHERE.v.map(([x, y, z]) => {
        const x1 = x * ca + z * sa, z1 = -x * sa + z * ca;
        const y2 = y * ct - z1 * st, z2 = y * st + z1 * ct;
        return [c + x1 * R, c + y2 * R, z2];
      });
      g.clearRect(0, 0, cv.width, cv.height);
      g.lineWidth = 1.1 * dpr;
      for (const [i, j] of SPHERE.e) {
        const z = (p[i][2] + p[j][2]) / 2;
        g.strokeStyle = z > 0 ? `rgba(11,53,88,${0.5 + z * 0.35})` : `rgba(10,123,165,${0.12 + (1 + z) * 0.1})`;
        g.beginPath(); g.moveTo(p[i][0], p[i][1]); g.lineTo(p[j][0], p[j][1]); g.stroke();
      }
      for (const q of p) {
        if (q[2] < -0.1) continue;
        g.fillStyle = `rgba(0,160,160,${0.55 + q[2] * 0.45})`;
        g.beginPath(); g.arc(q[0], q[1], (1.6 + q[2] * 1.4) * dpr, 0, Math.PI * 2); g.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    const vis = () => { cancelAnimationFrame(raf); if (!document.hidden) raf = requestAnimationFrame(draw); };
    vis();
    document.addEventListener("visibilitychange", vis);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", vis); };
  }, [size]);

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <div className={`absolute inset-[-30%] rounded-full ${pulse ? "twin-core-pulse" : ""}`} style={{ background: "radial-gradient(circle, rgba(0,160,160,0.28) 0%, rgba(10,123,165,0.14) 35%, transparent 68%)" }} />
      <div className="absolute rounded-full" style={{ inset: "18%", background: "radial-gradient(circle at 34% 28%, #ffffff 0%, #9fe3ee 14%, #22b3c9 38%, #0a7ba5 62%, #23307a 100%)", boxShadow: "0 0 40px 6px rgba(0,160,160,0.45), inset -10px -14px 30px rgba(11,20,70,0.55)" }} />
      <canvas ref={ref} className="absolute inset-0 h-full w-full" />
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <div className="font-bold leading-none tracking-[0.06em] text-white drop-shadow-[0_2px_8px_rgba(11,53,88,0.85)]" style={{ fontSize: size * 0.105 }}>ELISTER</div>
        <div className="mt-1 font-semibold uppercase leading-none tracking-[0.45em] text-white/90 drop-shadow-[0_1px_4px_rgba(11,53,88,0.8)]" style={{ fontSize: size * 0.055, paddingLeft: "0.45em" }}>Med</div>
      </div>
    </div>
  );
}
