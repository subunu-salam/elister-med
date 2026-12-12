"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Activity, ArrowLeft, Bot, ChevronDown, LayoutDashboard, Lock, Maximize2, Minimize2, Network, Phone, Play, Radio, Square, Zap } from "lucide-react";
import { CORE_SYSTEMS, DEPTS, agentCount, type DeptKey, type Snapshot } from "@/modules/twin/departments";
import { Globe } from "./Globe";
import { Platform } from "./Platform";
import { AgentPanel } from "./AgentPanel";
import { DeptIcon } from "./icons";

type Props = { org: string; viewer: string; allowed: DeptKey[]; initial: Snapshot[] };

const SCENARIOS: { id: string; label: string; depts: DeptKey[]; story: string }[] = [
  { id: "rush", label: "Monday morning rush", depts: ["access", "outpatient", "laboratory", "pharmacy"], story: "Bookings spike. Queue Pilot re-balances doctors, Sample Tracker pre-labels tubes, Rx Verifier fast-tracks repeat prescriptions." },
  { id: "denial", label: "Insurance denial spike", depts: ["insurance", "revenue", "finance"], story: "Rejections from one insurer jump. Denial Fighter groups them by reason, Charge Capture fixes coding, AI CFO re-forecasts cash." },
  { id: "stock", label: "Stock-out risk", depts: ["supply", "pharmacy", "finance"], story: "A fast-moving medicine drops below reorder level. Reorder Bot raises a purchase request, Rx Verifier suggests substitutes." },
  { id: "critical", label: "Critical lab value", depts: ["laboratory", "outpatient", "governance"], story: "A critical potassium result is released. Critical Value Alert pages the doctor and logs it until acknowledged." },
  { id: "audit", label: "DHA audit next week", depts: ["governance", "workforce", "pharmacy"], story: "Audit Readiness lists open checklist items, Licence Keeper checks every practitioner licence, controlled-drug logs are reconciled." },
];

const fmt = (v: number) => v.toLocaleString("en-US");

export function TwinStage({ org, viewer, allowed, initial }: Props) {
  const [snaps, setSnaps] = useState<Record<string, Snapshot>>(() => Object.fromEntries(initial.map((s) => [s.key, s])));
  const [open, setOpen] = useState<DeptKey | null>(null);
  const [hover, setHover] = useState<DeptKey | null>(null);
  const [scenario, setScenario] = useState<(typeof SCENARIOS)[number] | null>(null);
  const [tour, setTour] = useState(false);
  const [full, setFull] = useState(false);
  const [menu, setMenu] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const can = useMemo(() => new Set(allowed), [allowed]);

  // live figures
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) fetch("/api/twin").then((r) => (r.ok ? r.json() : null)).then((j) => j && setSnaps(Object.fromEntries((j.departments as Snapshot[]).map((s) => [s.key, s])))).catch(() => {}); }, 60000);
    return () => clearInterval(t);
  }, []);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // fly-through: visits every department the viewer can open, one after another
  useEffect(() => {
    if (!tour) return;
    const list = DEPTS.filter((d) => can.has(d.key)).map((d) => d.key);
    if (!list.length) return;
    let i = 0;
    const first = setTimeout(() => setOpen(list[0]), 0);
    const t = setInterval(() => { i = (i + 1) % list.length; setOpen(list[i]); }, 6000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [tour, can]);

  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  useEffect(() => { if (!scenario) return; const t = setTimeout(() => setScenario(null), 14000); return () => clearTimeout(t); }, [scenario]);

  const pick = useCallback((k: DeptKey) => { setTour(false); if (can.has(k)) setOpen(k); }, [can]);

  // geometry
  const { w, h } = box;
  // leave room on the left for the live counters and the activity feed
  const left = w >= 1000 ? 220 : 0;
  const cx = left + (w - left) / 2, cy = h * 0.5;
  const rx = Math.max(0, (w - left) / 2 - Math.min(110, w * 0.08)), ry = Math.max(0, h / 2 - Math.min(105, h * 0.14));
  const globe = Math.max(120, Math.min(w * 0.2, h * 0.34, 260));
  const plat = Math.max(64, Math.min(108, Math.min(w, h * 1.6) * 0.075));
  const nodes = DEPTS.map((d, i) => {
    const a = -Math.PI / 2 + (i / DEPTS.length) * Math.PI * 2;
    return { d, x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) + 10, a };
  });
  const lit = (k: DeptKey) => open === k || hover === k || !!scenario?.depts.includes(k);

  const all = Object.values(snaps);
  const tracked = all.reduce((s, x) => s + x.metrics.filter((m) => !m.money && !m.label.endsWith("%")).reduce((a, m) => a + m.value, 0), 0);
  const alerts = all.reduce((s, x) => s + x.alerts, 0);
  const feed = useMemo(() => DEPTS.flatMap((d) => {
    const s = snaps[d.key];
    if (!s) return [];
    return s.metrics.filter((m) => m.value > 0 && !m.money).slice(0, 2).map((m, i) => ({ k: `${d.key}${m.key}`, dept: d, agent: d.agents[i % d.agents.length].name, text: `${m.label.replace(" %", "")}: ${fmt(m.value)}${m.label.endsWith("%") ? "%" : ""}`, tone: m.tone }));
  }), [snaps]);

  return (
    <div className="twin-root fixed inset-0 flex overflow-hidden text-[#0c2238]">
      {/* backdrop: soft azure/lilac wash with a faint floor grid */}
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(80% 70% at 50% 45%, #f4f2ff 0%, #e9eefc 45%, #dfe7f6 100%)" }} />
      <div className="twin-grid pointer-events-none absolute inset-x-0 bottom-0 h-[55%] opacity-60" />

      {/* left rail */}
      <nav className="relative z-10 hidden w-[208px] shrink-0 flex-col border-r border-white/60 bg-white/55 px-3 py-4 backdrop-blur-md lg:flex">
        <div className="flex items-center gap-2 px-2">
          <img src="/brand/mark.png" alt="" className="size-7 rounded-lg" />
          <div className="leading-tight"><div className="text-sm font-semibold tracking-wide text-[#0b3558]">HEALTHCARE TWIN</div><div className="text-[10.5px] text-[#5f7488]">Elister Med · AI live</div></div>
        </div>
        <div className="mt-6 px-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#8aa0b3]">Twin</div>
        <a className="mt-1 flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-medium text-[#0b3558] shadow-sm ring-1 ring-[#e3e9ef]"><Network className="size-4 text-[#0a7ba5]" />Organisation twin</a>
        <Link href="/dashboard" className="mt-1 flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-[#5f7488] transition hover:bg-white/70 hover:text-[#0b3558]"><LayoutDashboard className="size-4" />Command centre</Link>
        <Link href="/ai/brief" className="mt-1 flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-[#5f7488] transition hover:bg-white/70 hover:text-[#0b3558]"><Phone className="size-4" />Personal assistant</Link>
        <div className="mt-6 px-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#8aa0b3]">Departments</div>
        <div className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {DEPTS.map((d) => (
            <button key={d.key} onClick={() => pick(d.key)} onMouseEnter={() => setHover(d.key)} onMouseLeave={() => setHover(null)} disabled={!can.has(d.key)} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition disabled:opacity-40 ${open === d.key ? "bg-[#0b3558] text-white" : "text-[#3d5469] hover:bg-white/70"}`}>
              <DeptIcon name={d.icon} className="size-3.5 shrink-0" /><span className="truncate">{d.name}</span>
              {!!snaps[d.key]?.alerts && <span className="ml-auto size-1.5 rounded-full bg-[#f0663a]" />}
            </button>
          ))}
        </div>
        <Link href="/dashboard" className="mt-3 flex items-center gap-1.5 px-2 text-xs text-[#5f7488] hover:text-[#0b3558]"><ArrowLeft className="size-3.5" />Back to Elister</Link>
      </nav>

      <main className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* top bar */}
        <header className="flex flex-wrap items-center gap-3 px-5 pt-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2"><h1 className="text-[15px] font-semibold uppercase tracking-[0.22em] text-[#0b3558]">The Healthcare Twin</h1><span className="rounded-full bg-[#0b3558] px-2.5 py-0.5 text-[11px] font-medium text-white">Organisation</span></div>
            <p className="text-xs text-[#5f7488]">Every department of {org}, its people, AI agents and systems, live in one place.</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
            <span className="flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 font-medium shadow-sm ring-1 ring-white"><span className="size-2 rounded-full bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.2)]" />{allowed.length} departments live</span>
            <span className="hidden rounded-full bg-white/80 px-3 py-1.5 shadow-sm ring-1 ring-white sm:inline">Viewing as: <b className="font-semibold capitalize">{viewer}</b></span>
            <button onClick={() => { setTour((t) => !t); if (tour) setOpen(null); }} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium shadow-sm ring-1 transition ${tour ? "bg-[#0b3558] text-white ring-[#0b3558]" : "bg-white/80 ring-white hover:bg-white"}`}>{tour ? <Square className="size-3" /> : <Play className="size-3" />}{tour ? "Stop fly-through" : "Fly-through"}</button>
            <button onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})} className="grid size-8 place-items-center rounded-full bg-white/80 shadow-sm ring-1 ring-white hover:bg-white" aria-label="Full screen">{full ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}</button>
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-2 px-5 pt-2.5">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[#8aa0b3]">Scenarios</span>
          {SCENARIOS.map((s) => (
            <button key={s.id} onClick={() => setScenario(scenario?.id === s.id ? null : s)} className={`rounded-full px-3 py-1 text-xs transition ${scenario?.id === s.id ? "bg-[#0a7ba5] text-white shadow" : "bg-white/70 text-[#3d5469] ring-1 ring-white hover:bg-white"}`}>{s.label}</button>
          ))}
        </div>

        {/* stage */}
        <div ref={stage} className="relative hidden min-h-0 flex-1 md:block">
          {w > 0 && (
            <>
              <svg className="absolute inset-0" width={w} height={h} aria-hidden>
                <defs>
                  <linearGradient id="twinLine" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#0a7ba5" stopOpacity="0.55" /><stop offset="1" stopColor="#7c6cf0" stopOpacity="0.45" /></linearGradient>
                  <radialGradient id="twinFloor"><stop offset="0" stopColor="#ffffff" stopOpacity="0.9" /><stop offset="1" stopColor="#ffffff" stopOpacity="0" /></radialGradient>
                </defs>
                <ellipse cx={cx} cy={cy + 10} rx={rx * 0.98} ry={ry * 0.98} fill="none" stroke="rgba(11,53,88,0.08)" strokeDasharray="2 6" />
                <ellipse cx={cx} cy={cy + 10} rx={rx * 0.55} ry={ry * 0.55} fill="url(#twinFloor)" />
                {nodes.map(({ d, x, y }, i) => {
                  const mx = (cx + x) / 2 + (y - cy) * 0.12, my = (cy + y) / 2 - (x - cx) * 0.08;
                  const path = `M${cx},${cy} Q${mx},${my} ${x},${y}`;
                  const on = lit(d.key), ok = can.has(d.key);
                  return (
                    <g key={d.key}>
                      <path d={path} fill="none" stroke={on ? "#0a7ba5" : "url(#twinLine)"} strokeWidth={on ? 2.2 : 1.2} opacity={ok ? 1 : 0.35} className="transition-all" />
                      {ok && [0, 1].map((n) => (
                        <circle key={n} r={on ? 3.2 : 2.2} fill={n ? "#7c6cf0" : "#00a0a0"}>
                          <animateMotion dur={`${(on ? 2.2 : 4.5) + (i % 4) * 0.4}s`} begin={`${n * 1.7 + i * 0.3}s`} repeatCount="indefinite" path={path} keyPoints={n ? "1;0" : "0;1"} keyTimes="0;1" calcMode="linear" />
                        </circle>
                      ))}
                    </g>
                  );
                })}
              </svg>

              {/* systems on the lines */}
              {nodes.map(({ d, x, y }, i) => {
                if (i % 2 === 1 && w < 1100) return null;
                const sys = d.systems[0] ?? CORE_SYSTEMS[i % CORE_SYSTEMS.length];
                const t = 0.66, mx = (cx + x) / 2 + (y - cy) * 0.12, my = (cy + y) / 2 - (x - cx) * 0.08;
                const px = (1 - t) ** 2 * cx + 2 * (1 - t) * t * mx + t * t * x, py = (1 - t) ** 2 * cy + 2 * (1 - t) * t * my + t * t * y;
                return <span key={`s${d.key}`} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-[#3d5469] shadow-sm ring-1 ring-[#e3e9ef]" style={{ left: px, top: py }}><span className="mr-1 inline-block size-1.5 rotate-45 bg-[#00a0a0]" />{sys}</span>;
              })}

              {/* core */}
              <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: cx, top: cy }}>
                <Globe size={globe} pulse={!!scenario} />
              </div>
              <div className="pointer-events-none absolute -translate-x-1/2 text-center text-[11px] font-semibold uppercase tracking-[0.3em] text-[#0b3558]/75" style={{ left: cx, top: cy + globe * 0.5 + 4 }}>One clinic · One data core</div>

              {/* departments */}
              {nodes.map(({ d, x, y }) => {
                const s = snaps[d.key], ok = can.has(d.key), on = lit(d.key), alert = !!s?.alerts;
                const below = y > cy + ry * 0.35;
                return (
                  <button key={d.key} onClick={() => pick(d.key)} onMouseEnter={() => setHover(d.key)} onMouseLeave={() => setHover(null)}
                    className={`group absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center outline-none transition-all duration-300 ${ok ? "cursor-pointer" : "cursor-not-allowed"} ${on ? "z-20 scale-[1.07]" : "z-10"} ${scenario && !on ? "opacity-45" : ""}`}
                    style={{ left: x, top: y }} aria-label={`${d.name}${ok ? "" : " (no access)"}`}>
                    {!below && <Label d={d} s={s} ok={ok} on={on} />}
                    <div className={`transition-transform duration-300 ${ok ? "group-hover:-translate-y-1.5" : ""}`}><Platform w={plat} agents={d.agents.length} alert={alert} locked={!ok} active={on} /></div>
                    {below && <Label d={d} s={s} ok={ok} on={on} />}
                  </button>
                );
              })}
            </>
          )}

          {/* live counters */}
          <div className="absolute left-4 top-3 w-[200px] rounded-2xl bg-white/80 p-3 shadow-[0_10px_30px_-12px_rgba(11,53,88,0.35)] ring-1 ring-white backdrop-blur">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#0a7ba5]"><Radio className="size-3" />Live today</div>
            <div className="mt-2 rounded-xl p-3 text-white" style={{ background: "linear-gradient(135deg,#0b3558,#3b3aa8)" }}>
              <div className="text-[10.5px] text-white/70">Live items tracked by agents</div>
              <div className="text-2xl font-semibold tabular-nums">{fmt(tracked)}</div>
              <svg viewBox="0 0 100 20" className="mt-1 h-4 w-full"><path d="M0 16 C15 14 22 9 35 11 S55 4 68 7 85 2 100 1" fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth="1.5" /></svg>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Tile icon={<Network className="size-3.5" />} v={allowed.length} l="Departments" />
              <Tile icon={<Bot className="size-3.5" />} v={agentCount} l="AI agents" />
              <Tile icon={<Zap className="size-3.5" />} v={alerts} l="Need attention" warn={alerts > 0} />
              <Tile icon={<Activity className="size-3.5" />} v={CORE_SYSTEMS.length} l="Systems linked" />
            </div>
          </div>

          {/* scenario card */}
          {scenario && (
            <div className="twin-in absolute left-1/2 top-2 z-30 w-[min(520px,70%)] -translate-x-1/2 rounded-2xl bg-white/90 px-4 py-3 text-sm shadow-[0_16px_40px_-16px_rgba(11,53,88,0.45)] ring-1 ring-white backdrop-blur">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#7c6cf0]">Scenario · {scenario.label}</div>
              <p className="mt-0.5 text-[#3d5469]">{scenario.story}</p>
            </div>
          )}

          {/* activity feed */}
          <div className="absolute bottom-3 left-4 w-[min(340px,30%)] rounded-2xl bg-white/80 shadow-[0_10px_30px_-12px_rgba(11,53,88,0.35)] ring-1 ring-white backdrop-blur">
            <button onClick={() => setMenu((m) => !m)} className="flex w-full items-center gap-1.5 px-3 py-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#0a7ba5]"><Activity className="size-3" />Agent activity<ChevronDown className={`ml-auto size-3.5 transition ${menu ? "" : "rotate-180"}`} /></button>
            {!menu && (
              <div className="twin-feed h-[112px] overflow-hidden px-3 pb-2">
                <div className="twin-feed-track space-y-1.5" style={{ animationDuration: `${Math.max(20, feed.length * 3)}s` }}>
                  {[...feed, ...feed].map((f, i) => (
                    <button key={`${f.k}${i}`} onClick={() => pick(f.dept.key)} className="flex w-full items-center gap-2 text-left text-[11.5px]">
                      <span className={`size-1.5 shrink-0 rounded-full ${f.tone === "danger" ? "bg-[#c23a2b]" : f.tone === "warn" ? "bg-[#f0663a]" : "bg-[#00a0a0]"}`} />
                      <b className="shrink-0 font-semibold text-[#0b3558]">{f.agent}</b><span className="truncate text-[#5f7488]">{f.text}</span>
                    </button>
                  ))}
                  {!feed.length && <p className="text-xs text-[#5f7488]">No activity yet today.</p>}
                </div>
              </div>
            )}
          </div>
          <p className="absolute bottom-3 right-4 hidden text-[11px] text-[#5f7488] xl:block">Click a department to talk to its AI agents · Esc to close</p>
        </div>

        {/* small screens: a list instead of the stage */}
        <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-4 sm:grid-cols-2 md:hidden">
          <div className="col-span-full mx-auto py-2"><Globe size={160} /></div>
          {DEPTS.map((d) => {
            const s = snaps[d.key], ok = can.has(d.key);
            return (
              <button key={d.key} onClick={() => pick(d.key)} disabled={!ok} className="flex items-center gap-3 rounded-2xl bg-white/85 p-3 text-left shadow-sm ring-1 ring-white disabled:opacity-50">
                <div className="grid size-10 place-items-center rounded-xl bg-[#e1eff7] text-[#0b3558]"><DeptIcon name={d.icon} className="size-4.5" /></div>
                <div className="min-w-0"><div className="text-sm font-semibold">{d.name}</div><div className="truncate text-xs text-[#5f7488]">{ok ? s?.headline ?? `${d.agents.length} AI agents` : "No access"}</div></div>
              </button>
            );
          })}
        </div>
      </main>

      {open && <AgentPanel key={open} dept={open} snap={snaps[open]} onClose={() => { setOpen(null); setTour(false); }} />}
    </div>
  );
}

function Label({ d, s, ok, on }: { d: (typeof DEPTS)[number]; s?: Snapshot; ok: boolean; on: boolean }) {
  return (
    <div className={`my-1 flex max-w-[200px] items-center gap-2 rounded-xl px-2.5 py-1.5 text-left shadow-[0_6px_18px_-8px_rgba(11,53,88,0.4)] ring-1 transition ${on ? "bg-[#0b3558] text-white ring-[#0b3558]" : "bg-white/92 ring-white"}`}>
      <div className={`grid size-6 shrink-0 place-items-center rounded-lg ${on ? "bg-white/15" : "bg-[#e1eff7] text-[#0b3558]"}`}>{ok ? <DeptIcon name={d.icon} className="size-3.5" /> : <Lock className="size-3" />}</div>
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[12px] font-semibold">{d.name}</div>
        <div className={`flex items-center gap-1 text-[10.5px] ${on ? "text-white/75" : "text-[#5f7488]"}`}>
          {d.agents.length} AI agents
          <span className="flex gap-0.5">{d.agents.map((_, i) => <span key={i} className="size-1.5 rounded-full" style={{ background: s?.alerts && i === d.agents.length - 1 ? "#f0663a" : i % 2 ? "#00a0a0" : "#1d4ed8" }} />)}</span>
        </div>
      </div>
    </div>
  );
}

function Tile({ icon, v, l, warn }: { icon: React.ReactNode; v: number; l: string; warn?: boolean }) {
  return (
    <div className="rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#e8eef4]">
      <div className={`flex items-center gap-1 ${warn ? "text-[#f0663a]" : "text-[#0a7ba5]"}`}>{icon}<span className="text-base font-semibold tabular-nums text-[#0c2238]">{fmt(v)}</span></div>
      <div className="text-[10.5px] text-[#5f7488]">{l}</div>
    </div>
  );
}
