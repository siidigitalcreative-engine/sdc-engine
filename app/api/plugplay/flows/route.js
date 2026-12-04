import { NextResponse } from "next/server";
import { getAuthenticatedMember } from "../../../lib/auth-token";
import { activeDept, canDeleteRecord, canManageDept } from "../../../lib/access";
import {
  appendEvent, createFlow, findFlowHome, mutateFlows, readFlowsState, reseedItems, updateFlow,
} from "../../../lib/flow-store";
import { canTouchFlow, flowsInvolving, protectItems, readOpenSections, redactFlows } from "../../../lib/flow-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body, status = 200, etag) {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate");
  if (etag) response.headers.set("ETag", etag);
  return response;
}

export async function GET(request) {
  try {
    const actor = await getAuthenticatedMember(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const dept = await activeDept(request, actor);

    /* What this person sees depends on the sections they have unlocked as well
       as on the stored copies, so the tag carries both. Entering a PIN changes
       the second half and the browser asks again instead of redrawing the copy
       it had before. */
    const opened = readOpenSections(request, actor);
    const openTag = [...opened].sort().join("|").slice(-120) || "0";
    const sent = String(request.headers.get("if-none-match") || "");

    const { flows, etag } = await flowsInvolving(dept);
    const tag = `${etag}~${openTag}`;

    if (sent && sent === tag) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: tag, "Cache-Control": "private, no-cache, no-store, must-revalidate" },
      });
    }

    return json({
      flows: redactFlows(flows, actor, opened),
      dept,
      canManage: canManageDept(actor, dept),
    }, 200, tag);
  } catch (error) {
    console.error("GET /api/plugplay/flows", error);
    return json({ error: `Playbooks: ${error?.message || error}` }, 500);
  }
}

// New playbook — empty, or a copy of an existing one (`from`).
export async function POST(request) {
  try {
    const actor = await getAuthenticatedMember(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const dept = await activeDept(request, actor);
    const body = await request.json();

    let items = Array.isArray(body.items) ? body.items : [];
    let tracksSkus = body.tracksSkus === true;
    let type = body.type === "guide" ? "guide" : "";
    if (body.from) {
      // The one being copied may belong to another department's file.
      const fromId = String(body.from);
      const home = await findFlowHome(fromId, String(body.fromHome || "") || dept);
      if (!home) return json({ error: "Playbook not found." }, 404);
      const { state } = await readFlowsState({ dept: home });
      const source = state.flows.find((flow) => flow.id === fromId);
      if (!source) return json({ error: "Playbook not found." }, 404);
      if (!canTouchFlow(actor, source, home)) {
        return json({ error: "That playbook does not involve your department." }, 403);
      }
      items = source.items;
      // A copy covers products if the original did, but starts with none of
      // its own: it is a fresh run, usually for a different product.
      if (source.tracksSkus) tracksSkus = true;
      // A copy is the same kind of playbook as the original.
      type = source.type === "guide" ? "guide" : "";
    }

    let flow = createFlow({
      name: body.name,
      desc: body.desc,
      depts: body.depts,
      items: reseedItems(items),
      createdBy: actor.id,
      // Making a pattern out of an existing playbook rather than a job.
      isTemplate: body.isTemplate === true,
      ...(tracksSkus ? { tracksSkus: true } : {}),
      // A guide is read, not run: there are no target dates to show.
      ...(type ? { type, hideDates: true } : {}),
      skus: Array.isArray(body.skus) ? body.skus : [],
    });
    flow = appendEvent(flow, {
      verb: flow.isTemplate ? "created the template" : "created the playbook", kind: "run",
    }, actor.id);

    await mutateFlows(dept, (flows) => [...flows, flow]);
    const opened = readOpenSections(request, actor);
    const { flows: visible } = await flowsInvolving(dept);
    const shown = redactFlows(visible, actor, opened);
    return json({ flows: shown, flow: shown.find((f) => f.id === flow.id) || null }, 201);
  } catch (error) {
    console.error("POST /api/plugplay/flows", error);
    return json({ error: `Creating a playbook: ${error?.message || error}` }, 500);
  }
}

// Every change comes through here, with an optional log entry describing it.
export async function PATCH(request) {
  try {
    const actor = await getAuthenticatedMember(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const dept = await activeDept(request, actor);
    const body = await request.json();
    const flowId = String(body.id || "");
    if (!flowId) return json({ error: "Playbook ID is required." }, 400);

    const { createdBy: _ignored, history: _h, ...changes } = body.data || {};
    const opened = readOpenSections(request, actor);

    /* The playbook may well live in another department's file: anyone on a
       playbook may work on it, wherever it was made. */
    const home = await findFlowHome(flowId, String(body.home || "") || dept);
    if (!home) return json({ error: "Playbook not found." }, 404);

    const { state: homeState } = await readFlowsState({ dept: home });
    const target = homeState.flows.find((flow) => flow.id === flowId);
    if (!target) return json({ error: "Playbook not found." }, 404);
    if (!canTouchFlow(actor, target, home)) {
      return json({ error: "This playbook does not involve your department." }, 403);
    }

    let updated = null;
    await mutateFlows(home, (flows) => {
      const index = flows.findIndex((flow) => flow.id === flowId);
      if (index < 0) throw new Error("Playbook not found.");
      /* Whoever saved this may have been shown only part of the playbook, so
         everything they could not see is put back before it is written. Built
         fresh each time round, since a clash makes this run again against a
         newer copy. */
      const safe = changes.items === undefined
        ? changes
        : { ...changes, items: protectItems(flows[index], changes.items, actor, opened) };
      updated = updateFlow(flows[index], safe);
      if (body.event) updated = appendEvent(updated, body.event, actor.id);
      const next = [...flows];
      next[index] = updated;
      return next;
    });

    // Sent back as this person may see it, the same as a read.
    const { flows: visible, etag } = await flowsInvolving(dept);
    const shown = redactFlows(visible, actor, opened);
    const openTag = [...opened].sort().join("|").slice(-120) || "0";
    return json({ flows: shown, flow: shown.find((f) => f.id === flowId) || null },
      200, `${etag}~${openTag}`);
  } catch (error) {
    console.error("PATCH /api/plugplay/flows", error);
    return json({ error: `Saving the playbook: ${error?.message || error}` }, 500);
  }
}

// Permanent removal, and only from Trash — moving to Trash is a PATCH.
export async function DELETE(request) {
  try {
    const actor = await getAuthenticatedMember(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const dept = await activeDept(request, actor);
    const body = await request.json();
    const flowId = String(body.id || "");
    if (!flowId) return json({ error: "Playbook ID is required." }, 400);

    const home = await findFlowHome(flowId, String(body.home || "") || dept);
    if (!home) return json({ error: "Playbook not found." }, 404);

    const { state } = await readFlowsState({ dept: home });
    const target = state.flows.find((flow) => flow.id === flowId);
    if (!target) return json({ error: "Playbook not found." }, 404);
    if (!target.deleted) return json({ error: "Move the playbook to Trash before deleting it for good." }, 400);
    if (!canDeleteRecord(actor, home, target)) {
      return json({ error: "Only the person who created this playbook, the department head or an admin can delete it." }, 403);
    }

    await mutateFlows(home, (flows) => flows.filter((flow) => flow.id !== flowId));
    const { flows: visible } = await flowsInvolving(dept);
    return json({ flows: redactFlows(visible, actor, readOpenSections(request, actor)) }, 200);
  } catch (error) {
    console.error("DELETE /api/plugplay/flows", error);
    return json({ error: `Deleting the playbook: ${error?.message || error}` }, 500);
  }
}
