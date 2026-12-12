import { apiCtx, jsonBody, respond } from "@/lib/api";
import { AppError } from "@/core/errors";
import { isDept } from "@/modules/twin/departments";
import { askDept, deptSnapshot } from "@/modules/twin/service";

type P = { params: Promise<{ dept: string }> };
const key = async (params: P["params"]) => {
  const k = (await params).dept;
  if (!isDept(k)) throw new AppError("NOT_FOUND", "No such department");
  return k;
};

/** GET → this department's live figures. */
export const GET = (_req: Request, { params }: P) => respond(async () => {
  const ctx = await apiCtx();
  return Response.json(await deptSnapshot(ctx, await key(params)), { headers: { "Cache-Control": "no-store" } });
});

/** POST {q, agent, history} → the department agent's answer, from that department's own figures. */
export const POST = (req: Request, { params }: P) => respond(async () => {
  const ctx = await apiCtx();
  const k = await key(params);
  const b = await jsonBody<{ q?: string; agent?: string; history?: { role: "user" | "agent"; text: string }[] }>(req);
  if (typeof b.q !== "string" || !b.q.trim()) throw new AppError("VALIDATION", "Ask a question");
  const history = Array.isArray(b.history) ? b.history.filter((h) => h && typeof h.text === "string" && (h.role === "user" || h.role === "agent")).slice(-6).map((h) => ({ role: h.role, text: h.text.slice(0, 600) })) : [];
  return Response.json(await askDept(ctx, k, typeof b.agent === "string" ? b.agent : undefined, b.q, history));
});
