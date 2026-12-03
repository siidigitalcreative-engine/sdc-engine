import { NextResponse } from "next/server";
import { getAuthenticatedMember } from "../../../../lib/auth-token";
import { activeDept } from "../../../../lib/access";
import { hashPin, verifyPin } from "../../../../lib/member-store";
import { appendEvent, findFlowHome, mutateFlows, readFlowsState } from "../../../../lib/flow-store";
import {
  canManageSection, canSeeSection, canTouchFlow, flowsInvolving, readOpenSections, redactFlows, writeOpenSections,
} from "../../../../lib/flow-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body, status = 200) => {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate");
  return response;
};

const cleanPin = (value) => String(value ?? "").trim();

/* Everything about who may see a section, and the PIN that holds it shut.

   Kept apart from the ordinary save on purpose: a board can send its items
   freely, but the viewer list and the lock only ever change here, where the
   person asking is checked against the section they are changing. */
export async function POST(request) {
  try {
    const actor = await getAuthenticatedMember(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const dept = await activeDept(request, actor);
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "");
    const flowId = String(body.flowId || "");
    const sectionId = String(body.sectionId || "");
    if (!flowId || !sectionId) return json({ error: "Playbook and section are required." }, 400);

    // The playbook may live in another department's file; anyone on it may ask.
    const home = await findFlowHome(flowId, String(body.home || "") || dept);
    if (!home) return json({ error: "Playbook not found." }, 404);

    const { state } = await readFlowsState({ dept: home });
    const flow = state.flows.find((f) => f.id === flowId);
    if (!flow) return json({ error: "Playbook not found." }, 404);
    if (!canTouchFlow(actor, flow, home)) {
      return json({ error: "This playbook does not involve your department." }, 403);
    }
    const section = (flow.items || []).find((item) => item.kind === "section" && item.id === sectionId);
    if (!section) return json({ error: "Section not found." }, 404);

    const opened = readOpenSections(request, actor);
    const manager = canManageSection(actor, section, flow.depts?.[0]);
    const key = `${flowId}:${sectionId}`;

    /* Opening a locked section. Anyone who may not see the section at all is
       told the same thing as someone with the wrong PIN, so the lock gives
       nothing away. */
    if (action === "open") {
      const wrong = () => json({ error: "That PIN does not open this section." }, 403);
      if (!canSeeSection(actor, section)) return wrong();
      if (!section.lock) return json({ error: "This section is not locked." }, 400);
      if (!verifyPin(cleanPin(body.pin), section.lock.pin)) return wrong();

      const next = new Set(opened);
      next.add(key);
      const { flows: visible } = await flowsInvolving(dept);
      return writeOpenSections(json({ flows: redactFlows(visible, actor, next), opened: true }), actor, next);
    }

    // Closing it again on this screen, which needs no permission at all.
    if (action === "close") {
      const next = new Set(opened);
      next.delete(key);
      const { flows: visible } = await flowsInvolving(dept);
      return writeOpenSections(json({ flows: redactFlows(visible, actor, next), opened: false }), actor, next);
    }

    if (!manager) {
      return json({ error: "Only an admin or the head of this section's department can change this." }, 403);
    }

    let event = null;
    let patch = null;

    if (action === "access") {
      patch = {
        access: {
          mode: body.mode === "chosen" ? "chosen" : "all",
          depts: Array.isArray(body.depts) ? body.depts : [],
          people: Array.isArray(body.people) ? body.people : [],
        },
      };
      event = {
        verb: body.mode === "chosen" ? "limited who can see a section" : "opened a section to everyone",
        subject: section.label, kind: "edit",
      };
    } else if (action === "lock") {
      const pin = cleanPin(body.pin);
      if (!/^\d{4,12}$/.test(pin)) return json({ error: "The PIN must be 4 to 12 digits." }, 400);
      patch = { lock: { pin: hashPin(pin), by: actor.id, at: Date.now() } };
      event = { verb: section.lock ? "changed a section's PIN" : "locked a section", subject: section.label, kind: "edit" };
    } else if (action === "unlock") {
      patch = { lock: null };
      event = { verb: "took the lock off a section", subject: section.label, kind: "edit" };
    } else {
      return json({ error: "Unknown action." }, 400);
    }

    let updatedFlow = null;
    await mutateFlows(home, (flows) => {
      const index = flows.findIndex((f) => f.id === flowId);
      if (index < 0) throw new Error("Playbook not found.");
      // A null lock normalizes away, which is how the lock comes off.
      const items = (flows[index].items || []).map((item) => (
        item.kind === "section" && item.id === sectionId ? { ...item, ...patch } : item
      ));
      updatedFlow = { ...flows[index], items, updatedAt: Date.now() };
      if (event) updatedFlow = appendEvent(updatedFlow, event, actor.id);
      const next = [...flows];
      next[index] = updatedFlow;
      return next;
    });

    /* Taking the lock off clears anyone's remembered entry for it, so the
       section simply opens from now on. */
    const nextOpen = action === "unlock" ? new Set([...opened].filter((k) => k !== key)) : opened;
    const { flows: fresh } = await flowsInvolving(dept);
    const response = json({ flows: redactFlows(fresh, actor, nextOpen) });
    return action === "unlock" ? writeOpenSections(response, actor, nextOpen) : response;
  } catch (error) {
    console.error("POST /api/plugplay/flows/section", error);
    return json({ error: `Section access: ${error?.message || error}` }, 500);
  }
}

/* Nothing about a section's lock is readable on its own: a PIN is checked by
   sending it, never by asking what it is. */
export async function GET() {
  return json({ error: "Not available." }, 405);
}
