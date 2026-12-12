"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Loader2, Mic, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { DEPT, type DeptKey, type Snapshot, type TwinAnswer } from "@/modules/twin/departments";
import { DeptIcon } from "./icons";

type Msg = { role: "user" | "agent"; text: string; agent?: string; source?: TwinAnswer["source"] };
type SR = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };

const SOURCE: Record<TwinAnswer["source"], string> = { figures: "From live figures", books: "From the books", model: "AI · grounded in live figures", none: "" };
const money = (v: number) => `AED ${v.toLocaleString("en-US")}`;

/** The department's chat, opened on the right half of the screen when a platform is clicked. */
export function AgentPanel({ dept, snap, onClose }: { dept: DeptKey; snap?: Snapshot; onClose: () => void }) {
  const d = DEPT[dept];
  const [agent, setAgent] = useState(d.agents[0].id);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const [live, setLive] = useState<Snapshot | undefined>(snap);
  const end = useRef<HTMLDivElement>(null);
  const rec = useRef<SR | null>(null);

  useEffect(() => {
    fetch(`/api/twin/${dept}`).then((r) => (r.ok ? r.json() : null)).then((s) => s && setLive(s)).catch(() => {});
    const r = rec.current;
    return () => { window.speechSynthesis?.cancel(); r?.stop(); };
  }, [dept]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs, busy]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);

  const a = d.agents.find((x) => x.id === agent) ?? d.agents[0];

  function speak(text: string) {
    const s = window.speechSynthesis;
    if (!s) return;
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-GB"; u.rate = 1.02;
    u.onstart = () => setSpeaking(true);
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    const v = s.getVoices().find((x) => /en-(GB|US)/.test(x.lang) && /female|samantha|google uk english female|serena|libby/i.test(x.name)) ?? s.getVoices().find((x) => x.lang.startsWith("en"));
    if (v) u.voice = v;
    s.speak(u);
  }

  /** Stop the agent: silence it and drop any answer still on its way, so the person can talk again straight away. */
  function interrupt() {
    window.speechSynthesis?.cancel();
    setSpeaking(false);
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
  }

  async function ask(text: string, spoken = false) {
    const t = text.trim();
    if (!t) return;
    interrupt();
    const ac = new AbortController();
    pending.current = ac;
    const history = msgs.map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: "user", text: t }]);
    setQ(""); setBusy(true);
    try {
      const r = await fetch(`/api/twin/${dept}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: t, agent, history }), signal: ac.signal });
      const j = (await r.json()) as TwinAnswer & { error?: string };
      const text2 = r.ok ? j.answer : j.error ?? "Something went wrong";
      if (ac.signal.aborted) return;
      setMsgs((m) => [...m, { role: "agent", text: text2, agent: j.agent ?? a.name, source: r.ok ? j.source : "none" }]);
      if (voice || spoken) speak(text2);
    } catch {
      if (ac.signal.aborted) return; // interrupted on purpose
      setMsgs((m) => [...m, { role: "agent", text: "I couldn't reach Elister just now. Check the connection and try again.", agent: a.name, source: "none" }]);
    } finally { if (pending.current === ac) { pending.current = null; setBusy(false); } }
  }

  function listen() {
    const W = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Ctor) { setMsgs((m) => [...m, { role: "agent", text: "Voice input needs Chrome, Edge or Safari. You can type your question instead.", agent: a.name, source: "none" }]); return; }
    if (listening) { rec.current?.stop(); return; } // tap again while listening = done talking, send it
    interrupt(); // tap while the agent is talking or thinking = stop it and listen
    const r = new Ctor();
    r.lang = "en-US"; r.interimResults = true; r.continuous = false;
    let said = "";
    r.onresult = (e) => { said = Array.from(e.results).map((x) => x[0].transcript).join(" "); setQ(said); };
    r.onend = () => { setListening(false); if (said.trim()) ask(said, true); };
    r.onerror = () => setListening(false);
    rec.current = r; setListening(true); r.start();
  }

  const metrics = live?.metrics ?? [];
  return (
    <aside className="twin-panel fixed inset-y-3 right-3 z-40 flex w-[min(560px,calc(100vw-24px))] flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/90 shadow-[0_30px_80px_-20px_rgba(11,53,88,0.45)] backdrop-blur-xl lg:w-[46vw] lg:max-w-[640px]" role="dialog" aria-label={`${d.name} agents`}>
      <header className="relative overflow-hidden px-5 pb-4 pt-5 text-white" style={{ background: "var(--grad-hero)" }}>
        <div className="flex items-start gap-3">
          <div className="grid size-11 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25"><DeptIcon name={d.icon} className="size-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/70">Elister Med · Department twin</div>
            <h2 className="truncate text-xl font-semibold">{d.name}</h2>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-white/80"><span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-300 opacity-70" /><span className="relative inline-flex size-2 rounded-full bg-emerald-300" /></span>{d.agents.length} AI agents live · {d.scope}</div>
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white" aria-label="Close"><X className="size-5" /></button>
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto pb-0.5">
          {d.agents.map((x, i) => (
            <button key={x.id} onClick={() => setAgent(x.id)} title={x.does} className={`flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium transition ${x.id === agent ? "bg-white text-[#0b3558] shadow" : "bg-white/12 text-white/90 ring-1 ring-white/20 hover:bg-white/20"}`}>
              <span className="size-2.5 rotate-45 rounded-[2px]" style={{ background: i % 2 ? "#00a0a0" : "#1d4ed8" }} />{x.name}
            </button>
          ))}
        </div>
      </header>

      {metrics.length > 0 && (
        <div className="grid grid-cols-3 gap-2 border-b border-[#e3e9ef] bg-[#f6f9fc] px-4 py-3">
          {metrics.slice(0, 6).map((x) => (
            <div key={x.key} className="rounded-xl bg-white px-3 py-2 ring-1 ring-[#e3e9ef]">
              <div className="truncate text-[10.5px] font-medium text-[#5f7488]" title={x.label}>{x.label.replace(" (AED)", "")}</div>
              <div className={`text-base font-semibold tabular-nums ${x.tone === "danger" ? "text-[#c23a2b]" : x.tone === "warn" ? "text-[#b25f07]" : "text-[#0c2238]"}`}>{x.money ? money(x.value) : x.value.toLocaleString("en-US")}{x.label.endsWith("%") ? "%" : ""}</div>
            </div>
          ))}
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
        <div className="flex gap-2.5">
          <AgentDot i={d.agents.indexOf(a)} />
          <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-[#eef5fb] px-3.5 py-2.5 text-sm text-[#0c2238]">
            <div className="mb-0.5 text-[11px] font-semibold text-[#0a7ba5]">{a.name}</div>
            Hi, I&apos;m the {a.name}. {a.does}. {live?.headline && live.headline !== "No figures yet" ? <>Right now: <b>{live.headline}</b>. </> : null}Ask me anything about {d.scope}.
          </div>
        </div>
        {msgs.map((m, i) => m.role === "user" ? (
          <div key={i} className="flex justify-end"><div className="max-w-[85%] rounded-2xl rounded-tr-md bg-[#0b3558] px-3.5 py-2.5 text-sm text-white">{m.text}</div></div>
        ) : (
          <div key={i} className="twin-in flex gap-2.5">
            <AgentDot i={Math.max(0, d.agents.findIndex((x) => x.name === m.agent))} />
            <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-[#eef5fb] px-3.5 py-2.5 text-sm text-[#0c2238]">
              <div className="mb-0.5 flex items-center gap-2 text-[11px] font-semibold text-[#0a7ba5]">{m.agent}<button onClick={() => speak(m.text)} className="text-[#5f7488] hover:text-[#0a7ba5]" aria-label="Read aloud"><Volume2 className="size-3.5" /></button></div>
              {m.text}
              {m.source && SOURCE[m.source] && <div className="mt-1 text-[10.5px] text-[#5f7488]">{SOURCE[m.source]}</div>}
            </div>
          </div>
        ))}
        {busy && <div className="flex items-center gap-2 pl-10 text-xs text-[#5f7488]"><Loader2 className="size-3.5 animate-spin" />{a.name} is checking the live figures… <button onClick={interrupt} className="text-[#0a7ba5] hover:underline">Stop</button></div>}
        {speaking && <div className="flex items-center gap-2 pl-10 text-xs text-[#0a7ba5]"><Volume2 className="size-3.5" />{a.name} is speaking · tap the mic to interrupt</div>}
        <div ref={end} />
      </div>

      <div className="border-t border-[#e3e9ef] bg-white px-4 pb-4 pt-3">
        {msgs.length < 2 && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {d.prompts.map((p) => <button key={p} onClick={() => ask(p)} className="rounded-full border border-[#d6e2ec] bg-[#f6f9fc] px-3 py-1 text-xs text-[#0b3558] transition hover:border-[#0a7ba5] hover:bg-[#e1eff7]">{p}</button>)}
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex items-center gap-2">
          <button type="button" onClick={listen} title={listening ? "Tap when you've finished speaking" : speaking || busy ? "Stop the agent and speak" : "Ask by voice"} className={`grid size-10 shrink-0 place-items-center rounded-full transition ${listening ? "twin-listen bg-[#c23a2b] text-white" : speaking ? "bg-[#0a7ba5] text-white ring-4 ring-[#0a7ba5]/20" : "bg-[#e1eff7] text-[#0b3558] hover:bg-[#cfe5f2]"}`} aria-label={listening ? "Finish speaking" : speaking || busy ? "Stop the agent and speak" : "Ask by voice"}>{speaking ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4.5" />}</button>
          <input value={q} onChange={(e) => { setQ(e.target.value); if (speaking) interrupt(); }} placeholder={listening ? "Listening…" : `Ask ${a.name}…`} className="h-10 min-w-0 flex-1 rounded-full border border-[#d6e2ec] bg-[#f6f9fc] px-4 text-sm text-[#0c2238] outline-none transition focus:border-[#0a7ba5] focus:bg-white" />
          <button type="button" onClick={() => { setVoice((v) => !v); window.speechSynthesis?.cancel(); }} className="grid size-10 shrink-0 place-items-center rounded-full text-[#5f7488] transition hover:bg-[#f0f4f8]" aria-label={voice ? "Turn spoken replies off" : "Speak replies"} title={voice ? "Spoken replies on" : "Spoken replies off"}>{voice ? <Volume2 className="size-4.5 text-[#0a7ba5]" /> : <VolumeX className="size-4.5" />}</button>
          <button disabled={!q.trim()} className="grid size-10 shrink-0 place-items-center rounded-full bg-[#0b3558] text-white transition hover:bg-[#0a7ba5] disabled:opacity-40" aria-label="Send"><Send className="size-4" /></button>
        </form>
        <div className="mt-2 flex items-center justify-between text-[11px] text-[#5f7488]">
          <span>Aggregate figures only · no clinical advice</span>
          <a href={d.href} className="inline-flex items-center gap-0.5 font-medium text-[#0a7ba5] hover:underline">Open {d.name}<ArrowUpRight className="size-3" /></a>
        </div>
      </div>
    </aside>
  );
}

function AgentDot({ i }: { i: number }) {
  return <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl" style={{ background: i % 2 ? "linear-gradient(135deg,#00a0a0,#0a7ba5)" : "linear-gradient(135deg,#1d4ed8,#0b3558)" }}><span className="size-3 rotate-45 rounded-[3px] bg-white/90" /></div>;
}
