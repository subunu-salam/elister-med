import { apiCtx, respond } from "@/lib/api";
import { AppError } from "@/core/errors";
import { twinOverview } from "@/modules/twin/service";

/** GET → one snapshot per department this person can open (the twin's live figures). */
export const GET = () => respond(async () => {
  const ctx = await apiCtx();
  if (ctx.roles.includes("patient_portal_user")) throw new AppError("FORBIDDEN", "Staff only");
  return Response.json({ departments: await twinOverview(ctx) }, { headers: { "Cache-Control": "no-store" } });
});
