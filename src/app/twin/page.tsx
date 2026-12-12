import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { tenantCol } from "@/core/db";
import { requireCtx } from "@/lib/session";
import { DEPTS } from "@/modules/twin/departments";
import { canDept, twinOverview } from "@/modules/twin/service";
import { TwinStage } from "@/ui/twin/TwinStage";

export const metadata: Metadata = { title: "Healthcare Twin · Elister Med" };

const LEAD = ["owner", "super_admin", "admin", "org_admin", "director", "investor", "medical_director"];

/** Full-screen "Healthcare Twin": the clinic as one data core, every department around it with its own AI agents to talk to. */
export default async function TwinPage() {
  const ctx = await requireCtx();
  if (ctx.roles.includes("patient_portal_user")) redirect("/portal");
  const [org, initial] = await Promise.all([
    tenantCol<{ name: string }>(ctx.orgId, "orgs").findOne({ _id: ctx.orgId } as never),
    twinOverview(ctx),
  ]);
  const allowed = DEPTS.filter((d) => canDept(ctx, d.key)).map((d) => d.key);
  const viewer = ctx.roles.some((r) => LEAD.includes(r)) ? "Leadership" : (ctx.roles[0] ?? "staff").replaceAll("_", " ");
  return <TwinStage org={org?.name ?? "Elister Med"} viewer={viewer} allowed={allowed} initial={initial} />;
}
