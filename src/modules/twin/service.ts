import "server-only";
import type { Decimal128 } from "mongodb";
import { tenantCol } from "@/core/db";
import { fromDecimal128 } from "@/core/money";
import { dubaiDayRange, dubaiParts } from "@/core/time";
import { AppError } from "@/core/errors";
import type { Ctx } from "@/core/rbac/authorize";
import { askBrief, canBrief, getFacts } from "@/modules/ai/brief";
import { geminiKey } from "@/modules/ai/voice-provider";
import { think } from "./brain";
import { ensureTwinDemo } from "./demo";
import { DEPT, DEPTS, type DeptKey, type Metric, type Snapshot, type TwinAnswer } from "./departments";

/**
 * Figures and answers for the Healthcare Twin. Every department reads only its own collections, with the person's own permissions,
 * so a department they cannot open in the sidebar is locked here too. Only aggregate counts and totals are produced: no patient names.
 */
const DAY = 86400000;
const num = (x: unknown) => { try { return fromDecimal128(x as Decimal128).toNumber(); } catch { return 0; } };
const has = (ctx: Ctx, perm: string) => ctx.permissions.includes(perm as never);

export function canDept(ctx: Ctx, key: DeptKey) { return has(ctx, DEPT[key].perm); }
export function assertDept(ctx: Ctx, key: DeptKey) {
  if (!canDept(ctx, key)) throw new AppError("FORBIDDEN", `Your access does not include ${DEPT[key].name}`);
}

type Q = Record<string, unknown>;
function counter(ctx: Ctx) {
  return (col: string, filter: Q = {}) => tenantCol(ctx.orgId, col).count(filter as never).catch(() => 0);
}
const m = (key: string, label: string, value: number, tone?: Metric["tone"], money?: boolean): Metric => ({ key, label, value, tone, money });
const warnIf = (v: number, at = 1): Metric["tone"] => (v >= at ? "warn" : undefined);
const dangerIf = (v: number, at = 1): Metric["tone"] => (v >= at ? "danger" : undefined);

async function metricsFor(ctx: Ctx & { name?: string }, key: DeptKey, now: Date): Promise<Metric[]> {
  const c = counter(ctx);
  const { start, end } = dubaiDayRange(now);
  const today = { $gte: start, $lt: end };
  const ymd = dubaiParts(now).ymd;

  switch (key) {
    case "access": {
      const [booked, waiting, noShows, cancelled, newPts] = await Promise.all([
        c("appointments", { start: today, status: { $ne: "cancelled" } }),
        c("queue_tokens", { day: ymd, status: { $in: ["waiting", "called"] } }),
        c("appointments", { start: today, status: "no_show" }),
        c("appointments", { start: today, status: "cancelled" }),
        c("patients", { createdAt: today }),
      ]);
      return [m("booked", "Booked today", booked), m("waiting", "Waiting now", waiting, warnIf(waiting, 8)), m("noShows", "No-shows today", noShows, warnIf(noShows, 3)), m("cancelled", "Cancelled today", cancelled), m("newPatients", "New patients today", newPts)];
    }
    case "outpatient": {
      const [open, closedToday, inConsult, seen] = await Promise.all([
        c("encounters", { status: "open" }),
        c("encounters", { status: "completed", openedAt: today }),
        c("queue_tokens", { day: ymd, status: "in_consult" }),
        c("appointments", { start: today, status: { $in: ["completed", "checked_in", "in_consult"] } }),
      ]);
      return [m("seen", "Patients seen today", seen), m("inConsult", "In consultation now", inConsult), m("open", "Open encounters", open, warnIf(open, 15)), m("closed", "Encounters closed today", closedToday)];
    }
    case "emergency": {
      const [free, occupied, cleaning, admitted, erWaiting, surgeries] = await Promise.all([
        c("beds", { status: "free" }), c("beds", { status: "occupied" }), c("beds", { status: "cleaning" }),
        c("admissions", { status: "admitted" }), c("er_visits", { status: "waiting" }),
        c("surgeries", { start: today, status: { $ne: "cancelled" } }),
      ]);
      const total = free + occupied + cleaning;
      return [m("free", "Free beds", free, free === 0 && total > 0 ? "danger" : undefined), m("occupied", "Occupied beds", occupied), m("occupancy", "Occupancy %", total ? Math.round((occupied / total) * 100) : 0, warnIf(total ? occupied / total : 0, 0.9)), m("admitted", "Admitted patients", admitted), m("erWaiting", "Waiting in ER", erWaiting, warnIf(erWaiting, 3)), m("surgeries", "Surgeries today", surgeries)];
    }
    case "pharmacy": {
      const [toVerify, toDispense, dispensed, refills] = await Promise.all([
        c("prescriptions", { status: "signed" }),
        c("prescriptions", { status: { $in: ["verified", "partially_dispensed"] } }),
        c("dispensings", { at: today }),
        c("refill_requests", { status: "pending" }),
      ]);
      return [m("toVerify", "Waiting for verification", toVerify, warnIf(toVerify, 5)), m("toDispense", "Waiting to dispense", toDispense, warnIf(toDispense, 5)), m("dispensed", "Dispensed today", dispensed), m("refills", "Refill requests open", refills)];
    }
    case "laboratory": {
      const [pending, processing, toRelease, released, critical, stat] = await Promise.all([
        c("lab_orders", { status: { $in: ["ordered", "collected"] } }),
        c("lab_orders", { status: { $in: ["received", "processing"] } }),
        c("lab_orders", { status: { $in: ["resulted", "verified"] } }),
        c("lab_orders", { releasedAt: today }),
        c("lab_critical_alerts", { status: "open" }),
        c("lab_orders", { priority: "stat", status: { $nin: ["released", "cancelled"] } }),
      ]);
      return [m("pending", "Awaiting collection", pending), m("processing", "In process", processing), m("toRelease", "Results to release", toRelease, warnIf(toRelease, 5)), m("released", "Released today", released), m("critical", "Critical values open", critical, dangerIf(critical)), m("stat", "STAT orders open", stat, warnIf(stat))];
    }
    case "radiology": {
      const [ordered, scheduled, toReport, released] = await Promise.all([
        c("rad_orders", { status: "ordered" }), c("rad_orders", { status: "scheduled" }),
        c("rad_orders", { status: "performed" }), c("rad_orders", { releasedAt: today }),
      ]);
      return [m("ordered", "New orders", ordered), m("scheduled", "Scheduled studies", scheduled), m("toReport", "Waiting to be reported", toReport, warnIf(toReport, 4)), m("released", "Reports released today", released)];
    }
    case "revenue": {
      const inv = tenantCol<{ balance: Decimal128; total?: Decimal128; createdAt: Date }>(ctx.orgId, "invoices");
      const [open, todayInv, unbilled] = await Promise.all([
        inv.find({ status: { $in: ["finalized", "partially_paid"] } } as never, { projection: { balance: 1, createdAt: 1 }, limit: 50000 }).catch(() => []),
        inv.find({ createdAt: today, status: { $nin: ["void", "draft"] } } as never, { projection: { total: 1 }, limit: 20000 }).catch(() => []),
        c("charges", { status: "unbilled" }),
      ]);
      const owed = open.reduce((s, i) => s + num(i.balance), 0);
      const over30 = open.filter((i) => now.getTime() - new Date(i.createdAt).getTime() > 30 * DAY).reduce((s, i) => s + num(i.balance), 0);
      const billedToday = todayInv.reduce((s, i) => s + num(i.total), 0);
      return [m("billedToday", "Billed today (AED)", Math.round(billedToday), undefined, true), m("invoicesToday", "Invoices today", todayInv.length), m("unpaid", "Unpaid invoices", open.length), m("owed", "Owed by patients (AED)", Math.round(owed), undefined, true), m("over30", "Over 30 days (AED)", Math.round(over30), warnIf(over30, 1), true), m("unbilled", "Unbilled charges", unbilled, warnIf(unbilled, 10))];
    }
    case "insurance": {
      const [preauth, submitted, rejected, paid, drafts] = await Promise.all([
        c("preauths", { status: "requested" }), c("claims", { status: { $in: ["submitted", "accepted"] } }),
        c("claims", { status: "rejected" }), c("claims", { status: { $in: ["paid", "partially_paid"] } }),
        c("claims", { status: { $in: ["draft", "validated"] } }),
      ]);
      const decided = rejected + paid;
      return [m("preauth", "Pre-auths pending", preauth, warnIf(preauth, 5)), m("drafts", "Claims not yet sent", drafts, warnIf(drafts, 10)), m("submitted", "Claims with insurers", submitted), m("rejected", "Claims rejected", rejected, dangerIf(rejected, 5)), m("paid", "Claims paid", paid), m("denialRate", "Denial rate %", decided ? Math.round((rejected / decided) * 100) : 0, warnIf(decided ? rejected / decided : 0, 0.1))];
    }
    case "finance": {
      if (!canBrief(ctx)) return [];
      const { facts } = await getFacts(ctx);
      const out = [m("revenueDay", `Revenue ${facts.period} (AED)`, Math.round(facts.day.revenue), undefined, true), m("revenueMtd", "Revenue this month (AED)", Math.round(facts.mtd.revenue), undefined, true), m("profitMtd", "Net profit this month (AED)", Math.round(facts.mtd.netProfit), facts.mtd.netProfit < 0 ? "danger" : "ok", true), m("receivables", "Receivables (AED)", Math.round(facts.ar.patient + facts.ar.trade), undefined, true)];
      if (facts.cash) out.push(m("cash", "Cash balance (AED)", Math.round(facts.cash.balance), facts.cash.breachWeek ? "warn" : undefined, true), m("health", "Financial health score", facts.cash.score, facts.cash.score < 50 ? "warn" : "ok"));
      return out;
    }
    case "supply": {
      const soon = new Date(now.getTime() + 90 * DAY);
      const [expiring, expired, openPo, pendingPr] = await Promise.all([
        c("inv_batches", { expiry: { $gte: now, $lt: soon }, qtyOnHand: { $gt: 0 } }),
        c("inv_batches", { expiry: { $lt: now }, qtyOnHand: { $gt: 0 } }),
        c("purchase_orders", { status: { $in: ["issued", "partially_received"] } }),
        c("purchase_requests", { status: { $in: ["draft", "pending_approval"] } }),
      ]);
      const low = await lowStock(ctx);
      return [m("low", "Below reorder level", low, warnIf(low)), m("expiring", "Batches expiring in 90 days", expiring, warnIf(expiring)), m("expired", "Expired batches in stock", expired, dangerIf(expired)), m("openPo", "Open purchase orders", openPo), m("pendingPr", "Purchase requests to approve", pendingPr)];
    }
    case "workforce": {
      const soon = new Date(now.getTime() + 60 * DAY);
      const [active, leave, onShift, licences] = await Promise.all([
        c("employees", { status: "active" }), c("leave_requests", { status: "pending" }),
        c("shifts", { start: { $lte: now }, end: { $gt: now } }),
        c("employees", { status: "active", "licence.expiry": { $lt: soon } }),
      ]);
      return [m("active", "Active staff", active), m("onShift", "On shift now", onShift), m("leave", "Leave requests pending", leave, warnIf(leave, 3)), m("licences", "Licences expiring in 60 days", licences, warnIf(licences))];
    }
    case "experience": {
      const [enquiries, converted, followUps, complaints, feedback] = await Promise.all([
        c("enquiries", { status: { $in: ["new", "contacted"] } }), c("enquiries", { status: "converted" }),
        c("follow_ups", { status: "open", dueAt: { $lt: end } }), c("complaints", { status: { $in: ["open", "investigating"] } }),
        c("feedback", { at: { $gte: new Date(now.getTime() - 30 * DAY) } }),
      ]);
      return [m("enquiries", "Open enquiries", enquiries), m("converted", "Enquiries converted", converted, "ok"), m("followUps", "Follow-ups due", followUps, warnIf(followUps, 10)), m("complaints", "Complaints open", complaints, dangerIf(complaints)), m("feedback", "Feedback this month", feedback)];
    }
    case "governance": {
      const [incidents, critical, open, compliant] = await Promise.all([
        c("incidents", { status: { $in: ["open", "investigating"] } }), c("incidents", { status: { $ne: "closed" }, severity: { $in: ["high", "critical"] } }),
        c("compliance_checklist", { status: { $in: ["open", "in_progress"] } }), c("compliance_checklist", { status: "compliant" }),
      ]);
      const all = open + compliant;
      return [m("incidents", "Incidents open", incidents, warnIf(incidents)), m("critical", "High / critical incidents", critical, dangerIf(critical)), m("checklist", "Checklist items open", open), m("ready", "Audit readiness %", all ? Math.round((compliant / all) * 100) : 0, all && compliant / all < 0.8 ? "warn" : "ok")];
    }
  }
}

async function lowStock(ctx: Ctx): Promise<number> {
  const rows = await tenantCol(ctx.orgId, "inv_items").aggregate([
    { $match: { active: true } },
    { $lookup: { from: "inv_batches", let: { id: "$_id", org: "$orgId" }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$itemId", "$$id"] }, { $eq: ["$orgId", "$$org"] }] } } }, { $group: { _id: null, q: { $sum: "$qtyOnHand" } } }], as: "s" } },
    { $project: { reorderLevel: 1, q: { $ifNull: [{ $first: "$s.q" }, 0] } } },
    { $match: { $expr: { $lt: ["$q", "$reorderLevel"] } } },
    { $count: "n" },
  ] as never).catch(() => []);
  return (rows as { n: number }[])[0]?.n ?? 0;
}

const fmt = (x: Metric) => (x.money ? `AED ${x.value.toLocaleString("en-US")}` : x.value.toLocaleString("en-US"));
const plainLabel = (l: string) => l.replace(/\s*\((AED)\)/, "").replace(/ %$/, "");

function headline(key: DeptKey, ms: Metric[]): string {
  if (!ms.length) return "No figures yet";
  const flagged = ms.filter((x) => x.tone === "danger" || x.tone === "warn");
  const lead = flagged[0] ?? ms[0];
  return `${plainLabel(lead.label)}: ${fmt(lead)}${lead.label.endsWith("%") ? "%" : ""}`;
}

export async function deptSnapshot(ctx: Ctx & { name?: string }, key: DeptKey, now = new Date()): Promise<Snapshot> {
  assertDept(ctx, key);
  await ensureTwinDemo(ctx.orgId);
  const metrics = await metricsFor(ctx, key, now).catch((e) => { console.error("twin", key, e); return [] as Metric[]; });
  return { key, at: now.toISOString(), metrics, headline: headline(key, metrics), alerts: metrics.filter((x) => x.tone === "danger" || x.tone === "warn").length };
}

/** One line per department the person can open: drawn on the twin's nodes and in the live counters. */
export async function twinOverview(ctx: Ctx & { name?: string }) {
  const now = new Date();
  const rows = await Promise.all(DEPTS.map(async (d) => (canDept(ctx, d.key) ? deptSnapshot(ctx, d.key, now) : null)));
  return rows.filter(Boolean) as Snapshot[];
}

// ---------------------------------------------------------------- answers

const STOP = new Set(["how", "many", "much", "what", "is", "are", "the", "a", "an", "do", "we", "have", "our", "there", "any", "of", "in", "on", "me", "tell", "show", "give", "right", "now", "today", "s", "to", "for", "and", "this"]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ies)$/, "y").replace(/s$/, ""));

function ruleAnswer(key: DeptKey, q: string, snap: Snapshot): string | null {
  const ms = snap.metrics;
  if (!ms.length) return null;
  const ql = q.toLowerCase();
  if (/summary|overview|status|how are we|how is|update|brief|what.?s happening|attention|ready/.test(ql)) {
    const flagged = ms.filter((x) => x.tone === "danger" || x.tone === "warn");
    const body = ms.slice(0, 4).map((x) => `${plainLabel(x.label).toLowerCase()} ${fmt(x)}${x.label.endsWith("%") ? "%" : ""}`).join(", ");
    return `${DEPT[key].name}: ${body}.${flagged.length ? ` Needs attention: ${flagged.map((x) => plainLabel(x.label).toLowerCase()).join(", ")}.` : " Nothing needs attention right now."}`;
  }
  const qw = new Set(words(q));
  let best: { x: Metric; score: number } | null = null;
  for (const x of ms) {
    const score = words(x.label).filter((w) => qw.has(w)).length;
    if (score && (!best || score > best.score)) best = { x, score };
  }
  if (!best) return null;
  const x = best.x;
  return `${plainLabel(x.label)}: ${fmt(x)}${x.label.endsWith("%") ? "%" : ""}.${x.tone === "danger" ? " This needs attention now." : x.tone === "warn" ? " Worth a look." : ""}`;
}

async function modelAnswer(key: DeptKey, agentName: string, q: string, snap: Snapshot, history: { role: "user" | "agent"; text: string }[], computed: { answer: string; facts: Record<string, unknown>[] }): Promise<string | null> {
  // Only aggregate figures are sent (never patient data). ELISTER_TWIN_MODEL=0 keeps the agents fully on-premise.
  const k = geminiKey();
  if (!k || process.env.ELISTER_TWIN_MODEL === "0") return null;
  const d = DEPT[key];
  const sys = [
    `You are "${agentName}", an AI agent in the ${d.name} department of Elister Med, a UAE medical clinic. You look after ${d.scope}.`,
    "You are talking to the clinic's owner or a manager. Answer exactly what they asked, in a natural conversational way, not a template.",
    "Use ONLY the figures given (live department figures, and figures computed for this exact question). If they do not hold the answer, say so plainly and suggest a close question you can answer.",
    "Never give medical advice, never diagnose, never invent numbers. Amounts are in UAE dirhams (AED).",
    "Reply in plain English in at most three short sentences; it may be read aloud.",
  ].join(" ");
  const contents = [
    ...history.slice(-6).map((h) => ({ role: h.role === "user" ? "user" : "model", parts: [{ text: h.text }] })),
    { role: "user", parts: [{ text: `Live department figures:\n${JSON.stringify(snap.metrics)}\n\nComputed for this question:\n${JSON.stringify(computed.facts)}\n${computed.answer ? `Draft answer: ${computed.answer}\n` : ""}\nQuestion: ${q}` }] },
  ];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_TEXT_MODEL || "gemini-2.5-flash"}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": k },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { temperature: 0.2, maxOutputTokens: 300, thinkingConfig: { thinkingBudget: 0 } } }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim() || null;
  } catch { return null; }
}

export async function askDept(ctx: Ctx & { name?: string }, key: DeptKey, agentId: string | undefined, question: string, history: { role: "user" | "agent"; text: string }[] = []): Promise<TwinAnswer> {
  assertDept(ctx, key);
  const q = question.trim().slice(0, 400);
  if (!q) throw new AppError("VALIDATION", "Ask a question");
  const d = DEPT[key];
  const agent = d.agents.find((a) => a.id === agentId) ?? d.agents[0];
  const snap = await deptSnapshot(ctx, key);

  const brain = await think(ctx, key, q).catch((e) => { console.error("twin brain", e); return { handled: false, answer: "", facts: [] }; });

  const model = await modelAnswer(key, agent.name, q, snap, history, brain);
  if (model) return { answer: model, source: "model", agent: agent.name };
  if (brain.handled) return { answer: brain.answer, source: "figures", agent: agent.name };

  // Money questions the engine does not cover go to the personal assistant, which also reads the books.
  if (canBrief(ctx)) {
    const b = await askBrief(ctx, q, "en").catch(() => null);
    if (b?.handled) return { answer: b.answer.replace(/\s*Anything else\?$/, ""), source: "books", agent: agent.name };
  }
  const rule = ruleAnswer(key, q, snap);
  if (rule) return { answer: rule, source: "figures", agent: agent.name };
  const examples = d.prompts.slice(0, 2).map((p) => `"${p}"`).join(" or ");
  return { answer: `I couldn't match that to the clinic's data. I can answer about ${d.scope}, and clinic-wide figures like revenue, profit, patients seen, bookings, claims and stock, for any period (today, yesterday, last 7 days, last month). For example ${examples}.`, source: "none", agent: agent.name };
}
