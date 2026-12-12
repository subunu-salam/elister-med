import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { twoFactor } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { getDbLazy } from "../db/client";
import { getDb } from "../db/client";
import { permissionsFor, type RoleKey } from "../rbac/roles";
import { restrictToModules } from "../rbac/modules";
import { setCtxResolver, type Ctx } from "../rbac/authorize";
import { applyDemoDefaults } from "../demo-env";

/**
 * Sites allowed to sign in: TRUSTED_ORIGINS, plus the deployment's own Vercel or Render addresses (set by Vercel itself, never by a visitor),
 * so preview links for branches and pull requests can sign in without editing settings for each one.
 */
function trustedOrigins(): string[] {
  const own = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL].filter(Boolean).map((h) => `https://${h}`);
  // Render sets RENDER_EXTERNAL_URL to the service's own https address
  if (process.env.RENDER_EXTERNAL_URL) own.push(process.env.RENDER_EXTERNAL_URL.replace(/\/$/, ""));
  return [...(process.env.TRUSTED_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean), ...own];
}

function build() {
  applyDemoDefaults();
  return betterAuth({
    database: mongodbAdapter(getDbLazy()),
    secret: process.env.AUTH_SECRET,
    trustedOrigins: trustedOrigins(),
    emailAndPassword: { enabled: true, minPasswordLength: 12, autoSignIn: true },
    // Signed session cookie cached for 5 minutes: pages and API calls stop doing a database round trip for the session on every request.
    session: { expiresIn: 60 * 60 * 8, updateAge: 60 * 15, cookieCache: { enabled: true, maxAge: 5 * 60 } },
    // better-auth's own limiter keys on the visitor's IP. Behind Vercel / Render / nginx it often cannot read a trustworthy IP and then
    // puts EVERY visitor in one shared bucket, so normal sign-ins were refused with "Too many requests". Brute-force protection is
    // done per account instead (hooks below): 10 wrong passwords in 15 minutes locks that one account for 15 minutes.
    rateLimit: { enabled: false },
    hooks: {
      before: createAuthMiddleware(async (c) => {
        if (c.path !== "/sign-in/email") return;
        const email = String((c.body as { email?: unknown } | undefined)?.email ?? "").trim().toLowerCase();
        if (email && (await failures(email)) >= MAX_FAILS) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "Too many wrong passwords for this account. Please wait 15 minutes, or ask an administrator to reset it." });
        }
      }),
      after: createAuthMiddleware(async (c) => {
        if (c.path !== "/sign-in/email") return;
        const email = String((c.body as { email?: unknown } | undefined)?.email ?? "").trim().toLowerCase();
        if (!email) return;
        const r = c.context.returned as { status?: unknown; statusCode?: number } | undefined;
        const failed = r instanceof APIError || (typeof r?.statusCode === "number" && r.statusCode >= 400) || r instanceof Error;
        await recordAttempt(email, failed).catch(() => {});
      }),
    },
    plugins: [twoFactor({ issuer: "Elister Med" }), nextCookies()],
  });
}

const MAX_FAILS = 10, LOCK_MS = 15 * 60_000;
type Attempts = { _id: string; fails: Date[] };
async function failures(email: string): Promise<number> {
  const row = await (await getDb()).collection<Attempts>("login_attempts").findOne({ _id: email }).catch(() => null);
  const since = Date.now() - LOCK_MS;
  return (row?.fails ?? []).filter((d) => new Date(d).getTime() > since).length;
}
async function recordAttempt(email: string, failed: boolean) {
  const c = (await getDb()).collection<Attempts>("login_attempts");
  if (!failed) { await c.deleteOne({ _id: email }); return; }
  await c.updateOne({ _id: email }, { $push: { fails: { $each: [new Date()], $slice: -MAX_FAILS } } }, { upsert: true });
}

type Auth = ReturnType<typeof build>;
let instance: Auth | undefined;
export function getAuth(): Auth {
  return (instance ??= build());
}

/** modules: business modules the super admin has given this person (see rbac/modules.ts). Absent = everything their role allows. */
export type Membership = { userId: string; orgId: string; branchId: string; roles: RoleKey[]; active: boolean; patientId?: string; modules?: string[] | null };

/** Display names for user ids (user records are global, not per organisation). Unknown or malformed ids are simply absent. */
export async function userNames(ids: string[]): Promise<Map<string, string>> {
  const { ObjectId } = await import("mongodb");
  const oids = ids.filter((i) => ObjectId.isValid(i)).map((i) => new ObjectId(i));
  if (!oids.length) return new Map();
  const rows = await (await getDb()).collection("user").find({ _id: { $in: oids } } as never, { projection: { name: 1 } }).toArray();
  return new Map(rows.map((u) => [String(u._id), String((u as { name?: string }).name ?? "")]));
}

export async function loadCtx(userId: string): Promise<Ctx | null> {
  const db = await getDb();
  const m = await db.collection<Membership>("memberships").findOne({ userId, active: true });
  if (!m) return null;
  return { userId, orgId: m.orgId, branchId: m.branchId, roles: m.roles, permissions: restrictToModules(permissionsFor(m.roles), m.modules), ...(m.patientId ? { patientId: m.patientId } : {}) };
}

setCtxResolver(async () => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session?.user) return null;
  return loadCtx(session.user.id);
});
