import { NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { getAuthenticatedMember } from "../../../../lib/auth-token";
import { activeDept } from "../../../../lib/access";
import { appendEvent, createFlow, mutateFlows, reseedItems } from "../../../../lib/flow-store";
import { flowsInvolving, readOpenSections, redactFlows } from "../../../../lib/flow-access";
import { boardToFlow, fetchBoard, fileKeyFromUrl, forgetBoard, nodeIdFromUrl, renderPictures } from "../../../../lib/figjam-import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;        // a board with pictures takes a moment

function json(body, status = 200) {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate");
  return response;
}

/* Figma's rendered pictures are links that expire within the month, so each
   one is copied into our own storage while the import runs. A picture that
   will not come across is left out rather than failing the whole board. */
async function keepPictures(key, wanted, token, origin) {
  if (!wanted.length) return { urls: new Map(), missed: 0 };
  const rendered = await renderPictures(key, wanted.map((p) => p.nodeId), token);
  const urls = new Map();
  let missed = 0;
  for (const { nodeId } of wanted) {
    const from = rendered[nodeId];
    if (!from) { missed += 1; continue; }
    try {
      const res = await fetch(from, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.byteLength > 15 * 1024 * 1024) throw new Error("too large");
      const name = `sdc/attachments/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-figjam.png`;
      const blob = await put(name, bytes, { access: "private", contentType: "image/png" });
      urls.set(nodeId, `${origin}/api/attachments/${blob.pathname}`);
    } catch {
      missed += 1;
    }
  }
  return { urls, missed };
}

export async function POST(request) {
  try {
    const actor = await getAuthenticatedMember(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const token = process.env.FIGMA_TOKEN;
    if (!token) {
      return json({ error: "No Figma token is set here yet. Add FIGMA_TOKEN to the project and try again." }, 501);
    }

    const dept = await activeDept(request, actor);
    const body = await request.json();
    const link = String(body.url || "").trim();
    const key = fileKeyFromUrl(link);
    if (!key) return json({ error: "That does not look like a FigJam link." }, 400);

    /* A board read in the last few minutes is reused rather than asked for
       again, since Figma counts these calls strictly. "Read it again" on the
       import skips that, for a board somebody has just changed. */
    if (body.fresh) forgetBoard(key);
    const file = await fetchBoard(key, token);
    const board = boardToFlow(file, { nodeId: nodeIdFromUrl(link), name: String(body.name || "").trim() });
    if (!board.items.some((item) => item.kind === "step")) {
      return json({ error: "Nothing on that board could be read as a step." }, 422);
    }

    const origin = new URL(request.url).origin;
    const { urls, missed } = body.withPictures === false
      ? { urls: new Map(), missed: 0 }
      : await keepPictures(key, board.pictures, token, origin);

    const items = board.items.map((item) => ({ ...item }));
    for (const { nodeId, item } of board.pictures) {
      const url = urls.get(nodeId);
      if (url && items[item]) items[item].images = [...(items[item].images || []), { url, caption: "" }];
    }

    /* The arrows come across as lines between the cards, so the guide arrives
       as a flowchart that can be carried on with by drawing more of them. The
       board's own arrows are places in the list until the cards are given
       their ids here. */
    const seeded = reseedItems(items);
    const lines = (board.lines || [])
      .map(({ from, to, label }) => ({
        from: seeded[from]?.id, to: seeded[to]?.id,
        ...(label ? { label } : {}),       // the word written on the arrow
      }))
      .filter((line) => line.from && line.to);

    let flow = createFlow({
      name: board.name,
      desc: "",
      depts: [dept],
      items: lines.length ? seeded.filter((x) => x.kind !== "section") : seeded,
      lines,
      createdBy: actor.id,
      type: "guide",
      hideDates: true,
      source: { app: "figjam", key: `${key}:${nodeIdFromUrl(link) || "page"}`, label: board.name },
    });
    flow = appendEvent(flow, { verb: "built this guide from a FigJam board", kind: "run" }, actor.id);

    await mutateFlows(dept, (flows) => [...flows, flow]);

    const opened = readOpenSections(request, actor);
    const { flows: visible } = await flowsInvolving(dept);
    const shown = redactFlows(visible, actor, opened);
    const warnings = [...board.warnings];
    if (missed) warnings.push(`${missed} picture${missed === 1 ? "" : "s"} could not be brought across.`);

    return json({
      flows: shown,
      flow: shown.find((f) => f.id === flow.id) || null,
      warnings,
    }, 201);
  } catch (error) {
    console.error("POST /api/plugplay/import/figjam", error);
    /* Figma's own refusals are passed through with their status, so the
       browser console says the same thing the screen does. */
    const status = Number(error?.status);
    return json(
      { error: error?.message || "That board could not be read." },
      status >= 400 && status < 600 ? status : 500,
    );
  }
}
