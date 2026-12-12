/**
 * One department, drawn as an isometric hexagonal platform with a few staff figures and one coloured cube per AI agent
 * (navy / teal, orange when that department has something needing attention). Pure SVG, no images.
 */
export function Platform({ w, agents, alert, locked, active }: { w: number; agents: number; alert: boolean; locked?: boolean; active?: boolean }) {
  const h = w * 0.78, cx = w / 2, cy = h * 0.42, rx = w * 0.46, ry = rx * 0.52, depth = w * 0.13;
  const pts = Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 3) * i + Math.PI / 6; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
  const top = pts.map((p) => p.join(",")).join(" ");
  // the three front-facing side walls
  const side = (i: number, j: number) => `${pts[i][0]},${pts[i][1]} ${pts[j][0]},${pts[j][1]} ${pts[j][0]},${pts[j][1] + depth} ${pts[i][0]},${pts[i][1] + depth}`;
  const id = `pf${w}${agents}${alert ? 1 : 0}${locked ? 1 : 0}`;
  const people = [[-0.2, -0.05], [0.18, -0.12], [0.02, 0.16], [0.26, 0.12]].slice(0, locked ? 2 : 4);
  const cubeCols = Array.from({ length: agents }, (_, i) => (alert && i === agents - 1 ? "#f0663a" : i % 2 ? "#00a0a0" : "#1d4ed8"));
  const cubeAt = [[-0.3, -0.32], [0.05, -0.38], [0.33, -0.26]];
  return (
    <svg width={w} height={h + depth} viewBox={`0 0 ${w} ${h + depth}`} className="overflow-visible" aria-hidden>
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={locked ? "#eef1f5" : "#ffffff"} /><stop offset="1" stopColor={locked ? "#dfe5ec" : "#eaf3fb"} /></linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={locked ? "#cfd7e0" : "#d7e3f1"} /><stop offset="1" stopColor={locked ? "#b9c3ce" : "#b8c9de"} /></linearGradient>
      </defs>
      <ellipse cx={cx} cy={cy + depth + ry * 0.55} rx={rx * 0.95} ry={ry * 0.5} fill="rgba(11,53,88,0.13)" />
      <polygon points={side(0, 1)} fill={`url(#${id}s)`} />
      <polygon points={side(1, 2)} fill="#c9d7e8" opacity={locked ? 0.7 : 1} />
      <polygon points={side(2, 3)} fill={`url(#${id}s)`} />
      <polygon points={top} fill={`url(#${id}t)`} stroke={active ? "#0a7ba5" : "rgba(11,53,88,0.18)"} strokeWidth={active ? 2 : 1} />
      {people.map(([dx, dy], i) => {
        const x = cx + dx * w, y = cy + dy * w * 0.6, s = w * 0.035;
        return (
          <g key={i} opacity={locked ? 0.5 : 1}>
            <ellipse cx={x} cy={y + s * 2.6} rx={s * 1.1} ry={s * 0.45} fill="rgba(11,53,88,0.15)" />
            <path d={`M${x - s} ${y + s * 2.6} Q${x - s} ${y + s * 0.6} ${x} ${y + s * 0.6} Q${x + s} ${y + s * 0.6} ${x + s} ${y + s * 2.6} Z`} fill="#ffffff" stroke="rgba(11,53,88,0.25)" strokeWidth={0.8} />
            <circle cx={x} cy={y - s * 0.2} r={s * 0.7} fill="#ffffff" stroke="rgba(11,53,88,0.3)" strokeWidth={0.8} />
          </g>
        );
      })}
      {!locked && cubeCols.map((col, i) => {
        const [dx, dy] = cubeAt[i % 3], x = cx + dx * w, y = cy + dy * w * 0.6 - w * 0.06, s = w * 0.05;
        return (
          <g key={`c${i}`} className="twin-float" style={{ animationDelay: `${i * 0.7}s` }}>
            <polygon points={`${x},${y - s} ${x + s},${y - s * 0.5} ${x},${y} ${x - s},${y - s * 0.5}`} fill={col} opacity={0.75} />
            <polygon points={`${x - s},${y - s * 0.5} ${x},${y} ${x},${y + s} ${x - s},${y + s * 0.5}`} fill={col} />
            <polygon points={`${x + s},${y - s * 0.5} ${x},${y} ${x},${y + s} ${x + s},${y + s * 0.5}`} fill={col} opacity={0.85} />
          </g>
        );
      })}
    </svg>
  );
}
