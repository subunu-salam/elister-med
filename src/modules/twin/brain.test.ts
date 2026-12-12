import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/core/db", () => ({ tenantCol: () => ({ count: async (f: Record<string, unknown>) => (JSON.stringify(f).includes("no_show") ? 3 : 12), aggregate: async () => [{ _id: "d1", c: 9, s: 0 }], find: async () => [{ _id: "d1", name: "Dr Asha" }] }) }));
vi.mock("@/modules/reports/pnl", () => ({ pnl: async (_c: unknown, p: { from: Date; to: Date }) => { const d = (p.to.getTime() - p.from.getTime()) / 864e5; const n = (v: number) => ({ toNumber: () => v }); return { income: n(1500 * d), expense: n(900 * d), net: n(600 * d) }; } }));
vi.mock("@/modules/reports/revenueBy", () => ({ revenueBy: async () => ({ rows: [{ key: "d1", amount: { toNumber: () => 8000 } }] }) }));
vi.mock("@/modules/books/service", () => ({ booksSummary: async () => ({ cash: { toNumber: () => 42000 }, receivables: { toNumber: () => 114916 } }) }));
import { parsePeriod, think } from "./brain";

const ctx = { userId: "u", orgId: "o", branchId: "b", roles: ["owner"], permissions: ["reports:view", "ledger:view", "appointments:view", "patients:view", "billing:view", "insurance:view", "inventory:view", "crm:view"] } as never;
const now = new Date("2026-12-12T10:00:00Z");
const Q = [
  "Can you tell us the net worth of like past two to three days?",
  "how much revenue did we make yesterday",
  "compare revenue this week with last week",
  "which doctor brought the most revenue this month",
  "no-shows day by day for the last 5 days",
  "how many new patients in November",
  "what's our cash position",
  "revenue and profit last month",
  "how are we doing?",
  "hello",
  "what is the weather in dubai",
];
describe("twin brain", () => {
  it("parses periods", () => {
    expect(parsePeriod("past two to three days", now, "today").days).toBe(3);
    expect(parsePeriod("last week", now, "today").days).toBe(7);
    expect(parsePeriod("in november", now, "today").label).toContain("November");
  });
  it("answers varied questions differently", async () => {
    const out: string[] = [];
    for (const q of Q) { const r = await think(ctx, "finance", q, now); out.push(`Q: ${q}\nA: ${r.answer || "(not handled)"}`); }
    console.log(out.join("\n\n"));
    expect(new Set(out).size).toBe(Q.length);
  });
});
