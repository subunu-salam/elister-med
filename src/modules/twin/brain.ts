import "server-only";
import type { Decimal128 } from "mongodb";
import { tenantCol } from "@/core/db";
import { fromDecimal128 } from "@/core/money";
import type { Ctx } from "@/core/rbac/authorize";
import { pnl } from "@/modules/reports/pnl";
import { revenueBy } from "@/modules/reports/revenueBy";
import { booksSummary } from "@/modules/books/service";
import { DEPT, DEPTS, type DeptKey } from "./departments";

/**
 * The department agents' question engine. Works out WHAT is being asked (a measure: revenue, no-shows, rejected claims…), FOR WHICH
 * PERIOD ("yesterday", "past 2 to 3 days", "last month", "in November"), and IN WHAT SHAPE (a figure, a comparison with the period
 * before, a day-by-day trend, or a ranking such as top doctors), then runs that query live against the clinic's own data.
 * Every measure checks the person's own permission, so an agent never answers beyond what that person may see.
 * Only aggregate figures and staff / insurer / item names are produced: never patient names.
 */

const DAY = 86400000;
const OFF = 4 * 3600000; // Asia/Dubai, no daylight saving
const num = (x: unknown) => { try { return fromDecimal128(x as Decimal128).toNumber(); } catch { return 0; } };
const has = (ctx: Ctx, p: string) => ctx.permissions.includes(p as never);

// ---------------------------------------------------------------- periods

export type Period = { from: Date; to: Date; label: string; days: number; explicit: boolean };
const dubaiMidnight = (d: Date) => { const l = new Date(d.getTime() + OFF); return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - OFF); };
const monthStart = (d: Date, back = 0) => { const l = new Date(d.getTime() + OFF); return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth() - back, 1) - OFF); };
const dstr = (d: Date) => new Date(d.getTime() + OFF).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WORDNUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, a: 1, an: 1, couple: 2, few: 3, several: 5 };
const n = (s: string) => (/^\d+$/.test(s) ? Number(s) : WORDNUM[s] ?? NaN);

export function parsePeriod(q: string, now: Date, fallback: "today" | "month"): Period {
  const t = q.toLowerCase();
  const today = dubaiMidnight(now), tomorrow = new Date(today.getTime() + DAY);
  const mk = (from: Date, to: Date, label: string): Period => ({ from, to, label, days: Math.max(1, Math.round((to.getTime() - from.getTime()) / DAY)), explicit: true });

  // "past 2 to 3 days", "last 7 days", "last two weeks", "past few days", "last couple of months"
  const range = t.match(/\b(?:last|past|previous|recent|over the last|in the last)\s+(?:(\w+)\s*(?:to|-|or)\s*)?(\w+)?\s*(?:of\s+)?(day|days|week|weeks|month|months)\b/);
  if (range && (n(range[2] ?? "") || n(range[1] ?? ""))) {
    const k = Math.min(366, Math.max(1, n(range[2] ?? "") || n(range[1] ?? "") || 1));
    const unit = range[3].startsWith("day") ? 1 : range[3].startsWith("week") ? 7 : 30;
    const span = k * unit;
    return mk(new Date(tomorrow.getTime() - span * DAY), tomorrow, `the last ${span} days (${dstr(new Date(tomorrow.getTime() - span * DAY))} to ${dstr(today)})`);
  }
  const ago = t.match(/\b(\w+)\s+days?\s+ago\b/);
  if (ago && n(ago[1])) { const d = new Date(today.getTime() - n(ago[1]) * DAY); return mk(d, new Date(d.getTime() + DAY), dstr(d)); }
  if (/\b(day before yesterday)\b/.test(t)) { const d = new Date(today.getTime() - 2 * DAY); return mk(d, new Date(d.getTime() + DAY), dstr(d)); }
  if (/\byesterday\b/.test(t)) return mk(new Date(today.getTime() - DAY), today, `yesterday (${dstr(new Date(today.getTime() - DAY))})`);
  if (/\btomorrow\b/.test(t)) return mk(tomorrow, new Date(tomorrow.getTime() + DAY), `tomorrow (${dstr(tomorrow)})`);
  if (/\b(today|right now|so far today|this morning|tonight)\b/.test(t)) return mk(today, tomorrow, "today");
  const dow = (new Date(today.getTime() + OFF).getUTCDay() + 6) % 7; // Monday = 0
  if (/\b(this week|week to date|wtd)\b/.test(t)) return mk(new Date(today.getTime() - dow * DAY), tomorrow, "this week");
  if (/\blast week\b/.test(t)) { const s = new Date(today.getTime() - (dow + 7) * DAY); return mk(s, new Date(s.getTime() + 7 * DAY), `last week (${dstr(s)} to ${dstr(new Date(s.getTime() + 6 * DAY))})`); }
  if (/\b(this month|month to date|mtd|so far this month)\b/.test(t)) return mk(monthStart(now), tomorrow, "this month so far");
  if (/\b(last|previous) month\b/.test(t)) { const s = monthStart(now, 1); return mk(s, monthStart(now), new Date(s.getTime() + OFF).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })); }
  if (/\b(this year|year to date|ytd|so far this year)\b/.test(t)) { const l = new Date(now.getTime() + OFF); return mk(new Date(Date.UTC(l.getUTCFullYear(), 0, 1) - OFF), tomorrow, "this year so far"); }
  if (/\blast year\b/.test(t)) { const y = new Date(now.getTime() + OFF).getUTCFullYear() - 1; return mk(new Date(Date.UTC(y, 0, 1) - OFF), new Date(Date.UTC(y + 1, 0, 1) - OFF), String(y)); }
  if (/\b(this quarter|last 3 months|last quarter)\b/.test(t)) return mk(new Date(tomorrow.getTime() - 90 * DAY), tomorrow, "the last 90 days");
  const mon = MONTHS.findIndex((m) => new RegExp(`\\b(in |for |during )?${m}\\b`).test(t) || new RegExp(`\\b${m.slice(0, 3)}\\b`).test(t));
  if (mon >= 0 && !/\bmay i\b|\bmay we\b/.test(t)) {
    const l = new Date(now.getTime() + OFF);
    const y = mon > l.getUTCMonth() ? l.getUTCFullYear() - 1 : l.getUTCFullYear();
    const s = new Date(Date.UTC(y, mon, 1) - OFF), e = new Date(Date.UTC(y, mon + 1, 1) - OFF);
    return mk(s, e < tomorrow ? e : tomorrow, `${MONTHS[mon][0].toUpperCase()}${MONTHS[mon].slice(1)} ${y}`);
  }
  if (fallback === "month") return { ...mk(monthStart(now), tomorrow, "this month so far"), explicit: false };
  return { ...mk(today, tomorrow, "today"), explicit: false };
}

const previous = (p: Period): Period => ({ from: new Date(p.from.getTime() - (p.to.getTime() - p.from.getTime())), to: p.from, label: "the period before", days: p.days, explicit: true });

// ---------------------------------------------------------------- measures

type Unit = "money" | "count" | "pct";
type Rank = (ctx: Ctx, p: Period) => Promise<{ name: string; value: number }[]>;
type Measure = {
  id: string; dept: DeptKey; label: string; unit: Unit; perm: string;
  /** words or phrases that point at this measure; longer phrases count more */
  words: string[];
  /** a figure for a period, or (now = true) a current position that has no period */
  value: (ctx: Ctx, p: Period) => Promise<number>;
  now?: boolean;
  defaultPeriod?: "today" | "month";
  rank?: { label: string; run: Rank };
  /** "up is good" for money/visits, "down is good" for no-shows, rejections… */
  goodWhen?: "up" | "down";
};

const count = (col: string, field: string, extra: Record<string, unknown> = {}) => (ctx: Ctx, p: Period) =>
  tenantCol(ctx.orgId, col).count({ ...extra, [field]: { $gte: p.from, $lt: p.to } } as never).catch(() => 0);
const countNow = (col: string, filter: Record<string, unknown>) => (ctx: Ctx) => tenantCol(ctx.orgId, col).count(filter as never).catch(() => 0);
const sumField = (col: string, field: string, sum: string, extra: Record<string, unknown> = {}) => async (ctx: Ctx, p: Period) => {
  const r = await tenantCol(ctx.orgId, col).aggregate([{ $match: { ...extra, [field]: { $gte: p.from, $lt: p.to } } }, { $group: { _id: null, s: { $sum: `$${sum}` } } }] as never).catch(() => []);
  return num((r as { s: unknown }[])[0]?.s);
};
const names = async (ctx: Ctx, col: string, ids: string[]) => {
  const rows = await tenantCol<{ _id: string; name: string }>(ctx.orgId, col).find({ _id: { $in: ids } } as never, { projection: { name: 1 } }).catch(() => []);
  return new Map(rows.map((r) => [r._id, r.name]));
};
const groupCount = (col: string, field: string, key: string, nameCol: string, extra: Record<string, unknown> = {}): Rank => async (ctx, p) => {
  const r = (await tenantCol(ctx.orgId, col).aggregate([{ $match: { ...extra, [field]: { $gte: p.from, $lt: p.to } } }, { $group: { _id: `$${key}`, c: { $sum: 1 } } }, { $sort: { c: -1 } }, { $limit: 5 }] as never).catch(() => [])) as { _id: string; c: number }[];
  const nm = await names(ctx, nameCol, r.map((x) => x._id).filter(Boolean));
  return r.map((x) => ({ name: nm.get(x._id) ?? "Unassigned", value: x.c }));
};

const MEASURES: Measure[] = [
  // ----- money (books)
  { id: "revenue", dept: "finance", label: "Revenue", unit: "money", perm: "reports:view", defaultPeriod: "month", goodWhen: "up",
    words: ["revenue", "income", "sales", "earning", "earned", "turnover", "takings", "collection", "made", "make", "generate", "generated", "business", "money come"],
    value: async (ctx, p) => (await pnl(ctx, p)).income.toNumber(),
    rank: { label: "doctor", run: async (ctx, p) => {
      const r = await revenueBy(ctx, { ...p, by: "doctor" });
      const nm = await names(ctx, "staff", r.rows.map((x) => x.key));
      return r.rows.filter((x) => x.key !== "unassigned").map((x) => ({ name: nm.get(x.key) ?? "A doctor", value: x.amount.toNumber() })).sort((a, b) => b.value - a.value).slice(0, 5);
    } } },
  { id: "profit", dept: "finance", label: "Net profit", unit: "money", perm: "reports:view", defaultPeriod: "month", goodWhen: "up",
    words: ["profit", "net", "net worth", "bottom line", "margin", "loss", "earnings after", "surplus", "made after expenses"],
    value: async (ctx, p) => (await pnl(ctx, p)).net.toNumber() },
  { id: "expenses", dept: "finance", label: "Expenses", unit: "money", perm: "reports:view", defaultPeriod: "month", goodWhen: "down",
    words: ["expense", "expenses", "spend", "spent", "spending", "cost", "costs", "outgoing", "paid out"],
    value: async (ctx, p) => (await pnl(ctx, p)).expense.toNumber() },
  { id: "cash", dept: "finance", label: "Cash in bank and hand", unit: "money", perm: "ledger:view", now: true, goodWhen: "up",
    words: ["cash", "bank balance", "balance in bank", "money in the bank", "liquidity", "cash position", "funds"],
    value: async (ctx) => (await booksSummary(ctx)).cash.toNumber() },
  { id: "receivables", dept: "finance", label: "Money owed to us (receivables)", unit: "money", perm: "ledger:view", now: true, goodWhen: "down",
    words: ["receivable", "receivables", "owed", "owe us", "outstanding", "to collect", "pending payment", "dues", "debtors"],
    value: async (ctx) => (await booksSummary(ctx)).receivables.toNumber() },

  // ----- billing
  { id: "billed", dept: "revenue", label: "Amount invoiced", unit: "money", perm: "billing:view", goodWhen: "up",
    words: ["billed", "invoiced", "billing", "invoice value", "bills raised"], value: sumField("invoices", "createdAt", "total", { status: { $nin: ["void", "draft"] } }) },
  { id: "invoices", dept: "revenue", label: "Invoices raised", unit: "count", perm: "billing:view", goodWhen: "up",
    words: ["invoices", "invoice", "bills"], value: count("invoices", "createdAt", { status: { $nin: ["void", "draft"] } }) },
  { id: "unpaid", dept: "revenue", label: "Patient balances still unpaid", unit: "money", perm: "billing:view", now: true, goodWhen: "down",
    words: ["unpaid", "not paid", "patient balance", "patient dues", "pending bills", "unpaid invoices"],
    value: async (ctx) => { const r = (await tenantCol(ctx.orgId, "invoices").aggregate([{ $match: { status: { $in: ["finalized", "partially_paid"] } } }, { $group: { _id: null, s: { $sum: "$balance" } } }] as never).catch(() => [])) as { s: unknown }[]; return num(r[0]?.s); } },
  { id: "unbilled", dept: "revenue", label: "Charges not yet billed", unit: "count", perm: "billing:view", now: true, goodWhen: "down",
    words: ["unbilled", "not billed", "missed charges", "leakage"], value: countNow("charges", { status: "unbilled" }) },

  // ----- patient access / outpatient
  { id: "appointments", dept: "access", label: "Appointments booked", unit: "count", perm: "appointments:view", goodWhen: "up",
    words: ["appointment", "appointments", "booking", "bookings", "booked", "scheduled", "slots"],
    value: count("appointments", "start", { status: { $ne: "cancelled" } }),
    rank: { label: "doctor", run: groupCount("appointments", "start", "doctorId", "staff", { status: { $ne: "cancelled" } }) } },
  { id: "seen", dept: "outpatient", label: "Patients seen", unit: "count", perm: "appointments:view", goodWhen: "up",
    words: ["seen", "visits", "visit", "patients came", "footfall", "consultations", "consults", "attended", "patients", "how busy", "patient volume"],
    value: count("appointments", "start", { status: { $in: ["completed", "checked_in", "in_consult"] } }),
    rank: { label: "doctor", run: groupCount("appointments", "start", "doctorId", "staff", { status: { $in: ["completed", "checked_in", "in_consult"] } }) } },
  { id: "noshows", dept: "access", label: "No-shows", unit: "count", perm: "appointments:view", goodWhen: "down",
    words: ["no show", "no-show", "no shows", "no-shows", "didn't come", "did not come", "missed appointment", "missed"],
    value: count("appointments", "start", { status: "no_show" }), rank: { label: "doctor", run: groupCount("appointments", "start", "doctorId", "staff", { status: "no_show" }) } },
  { id: "cancelled", dept: "access", label: "Cancellations", unit: "count", perm: "appointments:view", goodWhen: "down",
    words: ["cancel", "cancelled", "cancellation", "cancellations"], value: count("appointments", "start", { status: "cancelled" }) },
  { id: "newpatients", dept: "access", label: "New patients registered", unit: "count", perm: "patients:view", goodWhen: "up",
    words: ["new patient", "new patients", "registered", "registrations", "new registrations", "first time"], value: count("patients", "createdAt") },
  { id: "waiting", dept: "access", label: "Patients waiting in the queue now", unit: "count", perm: "queue:view", now: true, goodWhen: "down",
    words: ["waiting", "queue", "in line", "wait"], value: async (ctx) => { const l = new Date(Date.now() + OFF); const ymd = l.toISOString().slice(0, 10); return countNow("queue_tokens", { day: ymd, status: { $in: ["waiting", "called"] } })(ctx); } },
  { id: "openenc", dept: "outpatient", label: "Open encounters (notes not closed)", unit: "count", perm: "emr:view", now: true, goodWhen: "down",
    words: ["open encounter", "encounters", "unsigned", "notes pending", "open notes"], value: countNow("encounters", { status: "open" }) },

  // ----- inpatient / ER
  { id: "freebeds", dept: "emergency", label: "Free beds", unit: "count", perm: "hospital:view", now: true, goodWhen: "up", words: ["free bed", "free beds", "beds available", "available beds", "empty beds", "vacant"], value: countNow("beds", { status: "free" }) },
  { id: "occupancy", dept: "emergency", label: "Bed occupancy", unit: "pct", perm: "hospital:view", now: true, words: ["occupancy", "occupied", "beds full", "bed"],
    value: async (ctx) => { const [o, a] = await Promise.all([countNow("beds", { status: "occupied" })(ctx), countNow("beds", {})(ctx)]); return a ? Math.round((o / a) * 100) : 0; } },
  { id: "admissions", dept: "emergency", label: "Admissions", unit: "count", perm: "hospital:view", goodWhen: "up", words: ["admission", "admissions", "admitted", "inpatient", "inpatients"], value: count("admissions", "admittedAt") },
  { id: "discharges", dept: "emergency", label: "Discharges", unit: "count", perm: "hospital:view", words: ["discharge", "discharges", "discharged"], value: count("admissions", "dischargedAt") },
  { id: "er", dept: "emergency", label: "ER arrivals", unit: "count", perm: "hospital:view", words: ["er", "emergency", "a&e", "casualty", "er visits", "er arrivals"], value: count("er_visits", "arrivalAt") },
  { id: "surgeries", dept: "emergency", label: "Surgeries", unit: "count", perm: "hospital:view", goodWhen: "up", words: ["surgery", "surgeries", "operation", "operations", "theatre", "ot"], value: count("surgeries", "start", { status: { $ne: "cancelled" } }) },

  // ----- pharmacy
  { id: "rx", dept: "pharmacy", label: "Prescriptions written", unit: "count", perm: "pharmacy:view", words: ["prescription", "prescriptions", "rx", "scripts"], value: count("prescriptions", "createdAt", { status: { $ne: "cancelled" } }) },
  { id: "dispensed", dept: "pharmacy", label: "Prescriptions dispensed", unit: "count", perm: "pharmacy:view", goodWhen: "up", words: ["dispensed", "dispense", "dispensing", "issued medicine", "medicines given"], value: count("dispensings", "at") },
  { id: "rxwaiting", dept: "pharmacy", label: "Prescriptions waiting (verify or dispense)", unit: "count", perm: "pharmacy:view", now: true, goodWhen: "down",
    words: ["waiting prescription", "pending prescription", "prescriptions waiting", "to verify", "verification", "to dispense", "pharmacy queue"], value: countNow("prescriptions", { status: { $in: ["signed", "verified", "partially_dispensed"] } }) },
  { id: "refills", dept: "pharmacy", label: "Refill requests open", unit: "count", perm: "pharmacy:view", now: true, words: ["refill", "refills"], value: countNow("refill_requests", { status: "pending" }) },

  // ----- lab / radiology
  { id: "labs", dept: "laboratory", label: "Lab orders", unit: "count", perm: "laboratory:view", goodWhen: "up", words: ["lab", "labs", "lab order", "lab orders", "tests", "blood test", "samples", "investigations"], value: count("lab_orders", "orderedAt", { status: { $ne: "cancelled" } }) },
  { id: "labreleased", dept: "laboratory", label: "Lab results released", unit: "count", perm: "laboratory:view", words: ["results released", "reports released", "lab results", "results"], value: count("lab_orders", "releasedAt") },
  { id: "labpending", dept: "laboratory", label: "Lab orders not yet released", unit: "count", perm: "laboratory:view", now: true, goodWhen: "down", words: ["pending lab", "lab pending", "pending tests", "tat", "turnaround", "not released", "backlog"], value: countNow("lab_orders", { status: { $nin: ["released", "cancelled"] } }) },
  { id: "critical", dept: "laboratory", label: "Critical lab values not acknowledged", unit: "count", perm: "laboratory:view", now: true, goodWhen: "down", words: ["critical", "critical value", "panic value", "abnormal"], value: countNow("lab_critical_alerts", { status: "open" }) },
  { id: "rad", dept: "radiology", label: "Imaging orders", unit: "count", perm: "radiology:view", goodWhen: "up", words: ["radiology", "imaging", "scan", "scans", "x-ray", "xray", "ultrasound", "mri", "ct", "studies"], value: count("rad_orders", "orderedAt", { status: { $ne: "cancelled" } }) },
  { id: "radpending", dept: "radiology", label: "Scans waiting to be reported", unit: "count", perm: "radiology:view", now: true, goodWhen: "down", words: ["to report", "unreported", "not reported", "waiting report", "pending report"], value: countNow("rad_orders", { status: "performed" }) },

  // ----- insurance
  { id: "claims", dept: "insurance", label: "Insurance claims", unit: "count", perm: "insurance:view", words: ["claim", "claims", "insurance"], value: count("claims", "serviceDate") },
  { id: "rejected", dept: "insurance", label: "Claims rejected", unit: "count", perm: "insurance:view", goodWhen: "down", words: ["rejected", "rejection", "rejections", "denied", "denial", "denials", "declined"],
    value: count("claims", "serviceDate", { status: "rejected" }), rank: { label: "insurer", run: groupCount("claims", "serviceDate", "payerId", "payers", { status: "rejected" }) } },
  { id: "claimvalue", dept: "insurance", label: "Value claimed from insurers", unit: "money", perm: "insurance:view", words: ["claim value", "claimed", "insurance revenue", "amount claimed"], value: sumField("claims", "serviceDate", "total") },
  { id: "insout", dept: "insurance", label: "Still owed by insurers", unit: "money", perm: "insurance:view", now: true, goodWhen: "down", words: ["insurer owe", "insurance outstanding", "owed by insurance", "insurance dues", "pending from insurance"],
    value: async (ctx) => { const r = (await tenantCol(ctx.orgId, "claims").aggregate([{ $match: { status: { $in: ["submitted", "accepted", "partially_paid"] } } }, { $group: { _id: null, s: { $sum: "$outstanding" } } }] as never).catch(() => [])) as { s: unknown }[]; return num(r[0]?.s); } },
  { id: "preauth", dept: "insurance", label: "Pre-approvals still pending", unit: "count", perm: "insurance:view", now: true, goodWhen: "down", words: ["pre-auth", "preauth", "pre auth", "approval", "approvals", "pre-approval"], value: countNow("preauths", { status: "requested" }) },

  // ----- supply
  { id: "expiring", dept: "supply", label: "Stock batches expiring within 90 days", unit: "count", perm: "inventory:view", now: true, goodWhen: "down", words: ["expiry", "expiring", "expire", "expired", "near expiry", "short dated"],
    value: async (ctx) => countNow("inv_batches", { expiry: { $gte: new Date(), $lt: new Date(Date.now() + 90 * DAY) }, qtyOnHand: { $gt: 0 } })(ctx),
    rank: { label: "item", run: async (ctx) => {
      const b = await tenantCol<{ itemId: string; expiry: Date; qtyOnHand: number }>(ctx.orgId, "inv_batches").find({ expiry: { $gte: new Date(), $lt: new Date(Date.now() + 90 * DAY) }, qtyOnHand: { $gt: 0 } } as never, { sort: { expiry: 1 }, limit: 5 }).catch(() => []);
      const nm = await names(ctx, "inv_items", b.map((x) => x.itemId));
      return b.map((x) => ({ name: `${nm.get(x.itemId) ?? "Item"} (${dstr(x.expiry)})`, value: x.qtyOnHand }));
    } } },
  { id: "lowstock", dept: "supply", label: "Items below reorder level", unit: "count", perm: "inventory:view", now: true, goodWhen: "down", words: ["low stock", "stock", "reorder", "running out", "out of stock", "shortage", "inventory"],
    value: async (ctx) => (await lowStockItems(ctx)).length, rank: { label: "item", run: async (ctx) => (await lowStockItems(ctx)).slice(0, 5) } },
  { id: "pos", dept: "supply", label: "Purchase orders raised", unit: "count", perm: "procurement:view", words: ["purchase order", "purchase orders", "po", "pos", "procurement", "ordered from suppliers"], value: count("purchase_orders", "createdAt") },

  // ----- workforce
  { id: "staff", dept: "workforce", label: "Active staff", unit: "count", perm: "hr:view", now: true, words: ["staff", "employees", "headcount", "team size", "doctors and nurses", "workforce"], value: countNow("employees", { status: "active" }) },
  { id: "leave", dept: "workforce", label: "Leave requests pending", unit: "count", perm: "hr:view", now: true, goodWhen: "down", words: ["leave", "leaves", "time off", "vacation", "absent"], value: countNow("leave_requests", { status: "pending" }) },
  { id: "licences", dept: "workforce", label: "Licences expiring within 60 days", unit: "count", perm: "hr:view", now: true, goodWhen: "down", words: ["licence", "license", "licences", "licenses", "dha licence", "renewal"], value: countNow("employees", { status: "active", "licence.expiry": { $lt: new Date(Date.now() + 60 * DAY) } }) },

  // ----- patient experience
  { id: "enquiries", dept: "experience", label: "New enquiries (leads)", unit: "count", perm: "crm:view", goodWhen: "up", words: ["enquiry", "enquiries", "inquiry", "inquiries", "lead", "leads", "calls", "whatsapp"], value: count("enquiries", "createdAt") },
  { id: "complaints", dept: "experience", label: "Complaints received", unit: "count", perm: "crm:view", goodWhen: "down", words: ["complaint", "complaints", "unhappy", "grievance"], value: count("complaints", "openedAt") },
  { id: "rating", dept: "experience", label: "Average patient rating (out of 5)", unit: "count", perm: "crm:view", defaultPeriod: "month", goodWhen: "up", words: ["rating", "ratings", "feedback", "satisfaction", "reviews", "nps", "happy"],
    value: async (ctx, p) => { const r = (await tenantCol(ctx.orgId, "feedback").aggregate([{ $match: { at: { $gte: p.from, $lt: p.to } } }, { $group: { _id: null, a: { $avg: "$rating" } } }] as never).catch(() => [])) as { a: number }[]; return Math.round((r[0]?.a ?? 0) * 10) / 10; } },
  { id: "followups", dept: "experience", label: "Follow-ups due and not done", unit: "count", perm: "crm:view", now: true, goodWhen: "down", words: ["follow up", "follow-up", "follow ups", "recall", "recalls"], value: countNow("follow_ups", { status: "open", dueAt: { $lt: new Date(Date.now() + DAY) } }) },

  // ----- governance
  { id: "incidents", dept: "governance", label: "Incidents reported", unit: "count", perm: "compliance:view", goodWhen: "down", words: ["incident", "incidents", "safety event", "adverse"], value: count("incidents", "at") },
  { id: "audit", dept: "governance", label: "Audit readiness (checklist complete)", unit: "pct", perm: "compliance:view", now: true, goodWhen: "up", words: ["audit", "ready", "readiness", "compliance", "jci", "dha inspection", "inspection"],
    value: async (ctx) => { const [d, a] = await Promise.all([countNow("compliance_checklist", { status: "compliant" })(ctx), countNow("compliance_checklist", { status: { $ne: "not_applicable" } })(ctx)]); return a ? Math.round((d / a) * 100) : 0; } },
];

async function lowStockItems(ctx: Ctx) {
  const rows = (await tenantCol(ctx.orgId, "inv_items").aggregate([
    { $match: { active: true } },
    { $lookup: { from: "inv_batches", let: { id: "$_id", org: "$orgId" }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$itemId", "$$id"] }, { $eq: ["$orgId", "$$org"] }] } } }, { $group: { _id: null, q: { $sum: "$qtyOnHand" } } }], as: "s" } },
    { $project: { name: 1, reorderLevel: 1, q: { $ifNull: [{ $first: "$s.q" }, 0] } } },
    { $match: { $expr: { $lt: ["$q", "$reorderLevel"] } } }, { $sort: { q: 1 } }, { $limit: 50 },
  ] as never).catch(() => [])) as { name: string; q: number }[];
  return rows.map((r) => ({ name: r.name, value: r.q }));
}

// ---------------------------------------------------------------- understanding the question

const norm = (s: string) => ` ${s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9&' -]/g, " ").replace(/\s+/g, " ").trim()} `;
function score(m: Measure, q: string, home: DeptKey): number {
  let s = 0;
  for (const w of m.words) if (q.includes(` ${w} `) || (w.length > 4 && q.includes(w))) s = Math.max(s, w.split(" ").length + (w.length > 6 ? 0.5 : 0));
  return s ? s + (m.dept === home ? 0.6 : 0) : 0;
}

type Shape = "value" | "compare" | "trend" | "rank";
function shapeOf(q: string): Shape {
  if (/\b(top|best|highest|most|busiest|which doctor|which doctors|who (made|earned|brought|saw|had)|by doctor|per doctor|each doctor|which insurer|by insurer|which items?|list|worst|lowest)\b/.test(q)) return "rank";
  if (/\b(trend|day by day|daily|each day|per day|every day|breakdown|day wise|daywise)\b/.test(q)) return "trend";
  if (/\b(compare|compared|vs|versus|than|growth|grow|grew|increase|decrease|up or down|better or worse|change|improv|declin|drop)\b/.test(q)) return "compare";
  return "value";
}

const fmt = (v: number, u: Unit) => (u === "money" ? `AED ${Math.round(v).toLocaleString("en-US")}` : u === "pct" ? `${v}%` : v.toLocaleString("en-US"));
const pctChange = (a: number, b: number) => (b === 0 ? null : Math.round(((a - b) / Math.abs(b)) * 100));

export type BrainResult = { answer: string; handled: boolean; facts: Record<string, unknown>[] };

async function answerMeasure(ctx: Ctx, m: Measure, q: string, shape: Shape, now: Date, brief = false): Promise<{ text: string; fact: Record<string, unknown> }> {
  const p = parsePeriod(q, now, m.defaultPeriod ?? "today");
  if (brief) { const v = await m.value(ctx, p); return { text: `${m.label}${m.now ? "" : ` ${p.label}`}: ${fmt(v, m.unit)}.`, fact: { measure: m.label, period: m.now ? "now" : p.label, value: v } }; }
  if (m.now) {
    if (shape === "rank" && m.rank) {
      const rows = await m.rank.run(ctx, p);
      return { text: rows.length ? `${m.label}: ${rows.map((r, i) => `${i + 1}. ${r.name}${m.unit === "money" ? ` ${fmt(r.value, "money")}` : ` (${r.value} in stock)`}`).join("; ")}.` : `${m.label}: none right now.`, fact: { measure: m.label, list: rows } };
    }
    const v = await m.value(ctx, p);
    const note = p.explicit && p.label !== "today" ? ` (this is the position right now; I don't keep a history of it for ${p.label})` : "";
    return { text: `${m.label}: ${fmt(v, m.unit)}${note}.`, fact: { measure: m.label, now: v } };
  }
  if (shape === "rank" && m.rank) {
    const rows = await m.rank.run(ctx, p);
    if (!rows.length) return { text: `No ${m.label.toLowerCase()} to rank for ${p.label}.`, fact: { measure: m.label, period: p.label, ranking: [] } };
    return { text: `${m.label} by ${m.rank.label}, ${p.label}: ${rows.map((r, i) => `${i + 1}. ${r.name} ${fmt(r.value, m.unit)}`).join("; ")}.`, fact: { measure: m.label, period: p.label, ranking: rows } };
  }
  if (shape === "trend") {
    const days = Math.min(14, Math.max(2, p.explicit ? p.days : 7));
    const end = p.explicit ? p.to : new Date(dubaiMidnight(now).getTime() + DAY);
    const pts = await Promise.all(Array.from({ length: days }, (_, i) => { const from = new Date(end.getTime() - (days - i) * DAY); return m.value(ctx, { from, to: new Date(from.getTime() + DAY), label: "", days: 1, explicit: true }).then((v) => ({ d: dstr(from), v })); }));
    const total = pts.reduce((s, x) => s + x.v, 0), best = [...pts].sort((a, b) => b.v - a.v)[0];
    return { text: `${m.label}, day by day: ${pts.map((x) => `${x.d} ${fmt(x.v, m.unit)}`).join(", ")}. Total ${fmt(total, m.unit)}; highest on ${best.d}.`, fact: { measure: m.label, daily: pts } };
  }
  const [v, prev] = await Promise.all([m.value(ctx, p), m.value(ctx, previous(p))]);
  const ch = pctChange(v, prev);
  const dir = ch === null ? "" : ch === 0 ? "the same as" : ch > 0 ? `up ${ch}% on` : `down ${Math.abs(ch)}% on`;
  const verdict = ch === null || ch === 0 || !m.goodWhen ? "" : (ch > 0) === (m.goodWhen === "up") ? " That's a good sign." : " Worth keeping an eye on.";
  const span = p.days === 1 ? "the day before" : `the previous ${p.days} days`;
  const cmp = ch === null ? (shape === "compare" ? ` There was nothing to compare with in ${span}.` : "") : ` That's ${dir} ${span} (${fmt(prev, m.unit)}).${shape === "compare" ? verdict : ""}`;
  const avg = p.days > 1 && m.unit !== "pct" ? ` About ${fmt(v / p.days, m.unit)} a day.` : "";
  return { text: `${m.label} for ${p.label}: ${fmt(v, m.unit)}.${cmp}${avg}`, fact: { measure: m.label, period: p.label, value: v, previousPeriod: prev } };
}

/** Questions like "how are we doing" get the owner's headline view across the departments they can see. */
async function overview(ctx: Ctx, now: Date) {
  const want = ["revenue", "profit", "seen", "appointments", "noshows", "receivables", "rejected", "lowstock"];
  const ms = want.map((id) => MEASURES.find((m) => m.id === id)!).filter((m) => has(ctx, m.perm));
  const parts = await Promise.all(ms.map((m) => answerMeasure(ctx, m, m.unit === "money" && !m.now ? "this month" : "today", "value", now, true).catch(() => null)));
  return parts.filter(Boolean) as { text: string; fact: Record<string, unknown> }[];
}

export async function think(ctx: Ctx, home: DeptKey, question: string, now = new Date()): Promise<BrainResult> {
  const q = norm(question);
  if (/^ (hi|hello|hey|salam|good (morning|afternoon|evening))\b/.test(q) && q.split(" ").length < 6) return { handled: true, facts: [], answer: `Hello! Ask me anything about ${DEPT[home].scope}, or about the clinic as a whole: revenue, profit, patients, bookings, claims, stock and more, for any period.` };
  if (/\b(thank|thanks|great|perfect|ok thanks)\b/.test(q) && q.split(" ").length < 6) return { handled: true, facts: [], answer: "You're welcome. Anything else?" };
  if (/\b(what can you|what do you|help me|how do i use|what should i ask)\b/.test(q)) {
    return { handled: true, facts: [], answer: `I answer from the clinic's live data. Try: "${DEPT[home].prompts[0]}", "Compare this week with last week", "Revenue for the past 3 days", "Top doctors by revenue this month" or "No-shows day by day".` };
  }

  const shape = shapeOf(q);
  const scored = MEASURES.map((m) => ({ m, s: score(m, q, home) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const allowed = scored.filter((x) => has(ctx, x.m.perm));

  if (!scored.length) {
    if (/\b(how are we|how is (the )?(business|clinic)|how's (business|the clinic|it going)|overall|summary|overview|status|update|anything (i should|to) know|what.?s happening|any (issues|problems|concerns)|brief me|performance)\b/.test(q)) {
      const parts = await overview(ctx, now);
      return { handled: !!parts.length, facts: parts.map((x) => x.fact), answer: parts.length ? `Here's where things stand. ${parts.map((x) => x.text).join(" ")}` : "I can't see any departments' figures with your access." };
    }
    return { handled: false, facts: [], answer: "" };
  }
  if (!allowed.length) return { handled: true, facts: [], answer: `Your access doesn't include ${scored[0].m.label.toLowerCase()}. Ask an administrator if you need it.` };

  // answer every measure the question clearly names (up to three), e.g. "revenue and profit yesterday"
  const top = allowed[0].s;
  const picks = allowed.filter((x, i) => i === 0 || (x.s >= top - 0.6 && x.s >= 1 && q.includes(" and "))).slice(0, 3).map((x) => x.m);
  const parts = await Promise.all(picks.map((m) => answerMeasure(ctx, m, q, shape === "rank" && !m.rank ? "value" : shape, now)));
  return { handled: true, facts: parts.map((x) => x.fact), answer: parts.map((x) => x.text).join(" ") };
}

/** Department's own measures the person can see (for the model's context and for "what can I ask"). */
export const measuresFor = (ctx: Ctx, key: DeptKey) => MEASURES.filter((m) => m.dept === key && has(ctx, m.perm)).map((m) => m.label);
export const knownDepts = DEPTS.map((d) => d.key);
