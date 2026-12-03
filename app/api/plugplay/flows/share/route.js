import { NextResponse } from "next/server";
import { getAuthenticatedMember } from "../../../../lib/auth-token";
import { activeDept, isAdmin, isHod } from "../../../../lib/access";
import { appendEvent, findFlowHome, mutateFlows, readFlowsState } from "../../../../lib/flow-store";
import { canTouchFlow, flowsInvolving, readOpenSections, redactFlows } from "../../../../lib/flow-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body, status = 200) => {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate");
  return response;
};

/* The public link for one playbook: switching it on and off, and choosing
   which board it shows.

   Handing a playbook to anyone with the link is not an ordinary edit, so it
   is kept to an admin or a head of department, and it is logged. */
export async function POST(request) {
  try {
    const actor = await getAuthenticatedMember(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);
    if (!isAdmin(actor) && !isHod(actor)) {
      return json({ error: "Only an admin or a head of department can share a playbook." }, 403);
    }

    const dept = await activeDept(request, actor);
    const body = await request.json().catch(() => ({}));
    const flowId = String(body.flowId || "");
    if (!flowId) return json({ error: "Playbook ID is required." }, 400);

    const home = await findFlowHome(flowId, String(body.home || "") || dept);
    if (!home) return json({ error: "Playbook not found." }, 404);

    const { state } = await readFlowsState({ dept: home });
    const target = state.flows.find((flow) => flow.id === flowId);
    if (!target) return json({ error: "Playbook not found." }, 404);
    if (!canTouchFlow(actor, target, home)) {
      return json({ error: "This playbook does not involve your department." }, 403);
    }

    const was = target.share || {};
    const enabled = body.enabled === undefined ? !!was.enabled : body.enabled === true;
    const mode = body.mode === "screen" ? "screen" : body.mode === "all" ? "all" : (was.mode || "all");
    /* The sections the person sharing it has folded away, sent from their own
       board, so a link made from the board as it looks keeps that shape. */
    const folded = Array.isArray(body.folded) ? body.folded : (was.folded || []);
    /* Putting the limited and PIN-held sections in the public page as well.
       Only ever set from here, by someone who may share, so an address can
       never ask for them. */
    const includeClosed = body.includeClosed === undefined
      ? Boolean(was.includeClosed) : body.includeClosed === true;

    let updated = null;
    await mutateFlows(home, (flows) => {
      const index = flows.findIndex((flow) => flow.id === flowId);
      if (index < 0) throw new Error("Playbook not found.");
      const share = { ...flows[index].share, enabled, mode, folded, includeClosed };
      updated = { ...flows[index], share, updatedAt: Date.now() };

      const verb = enabled !== !!was.enabled
        ? (enabled ? "turned on the public link" : "turned off the public link")
        : includeClosed !== Boolean(was.includeClosed)
          ? (includeClosed ? "put the limited and locked sections on the public link" : "took the limited and locked sections off the public link")
          : "changed what the public link shows";
      updated = appendEvent(updated, { verb, subject: updated.name, kind: "edit" }, actor.id);

      const next = [...flows];
      next[index] = updated;
      return next;
    });

    const opened = readOpenSections(request, actor);
    const { flows: visible } = await flowsInvolving(dept);
    return json({ flows: redactFlows(visible, actor, opened) });
  } catch (error) {
    console.error("POST /api/plugplay/flows/share", error);
    return json({ error: `Public link: ${error?.message || error}` }, 500);
  }
}
