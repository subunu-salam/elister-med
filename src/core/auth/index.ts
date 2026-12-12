import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { twoFactor } from "better-auth/plugins";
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
    advanced: {
      // Vercel and Render put a proxy chain in x-forwarded-for, which better-auth refuses to trust, so every visitor fell into ONE shared
      // rate-limit bucket ("Too many requests" for everybody after 3 sign-ins in 10 s). Use the single-value client IP headers they set.
      ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-real-ip", "cf-connecting-ip", "true-client-ip", "x-forwarded-for"] },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 300,
      // per person (IP): 10 sign-in attempts a minute is still brute-force safe; session checks are never throttled
      customRules: { "/sign-in/*": { window: 60, max: 10 }, "/two-factor/*": { window: 60, max: 10 }, "/get-session": false },
    },
    plugins: [twoFactor({ issuer: "Elister Med" }), nextCookies()],
  });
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
