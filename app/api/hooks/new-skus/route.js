import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import {
  appendEvent, createFlow, mutateFlows, readFlowsEverywhere, reseedItems,
} from "../../../lib/flow-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/* The mailbox the SKU app posts to when a container is announced.

   Re-Order sends the lines someone tagged NEW ITEMS, with the container they
   arrived on. This takes the template marked for new SKUs, makes a fresh copy
   of it, and fills its SKU list in.

   It is not a person asking, so there is no sign-in: the shared secret is the
   whole of the check. And Re-Order gives up after six seconds, so this does
   the least it can and answers. */

const json = (body, status = 200) => {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
};

// Compared without leaking how much of it matched.
function secretMatches(sent, expected) {
  const a = Buffer.from(String(sent || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

const clean = (value, max) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/* "Oct 14" from whatever the SKU app sent, which may be a date or nothing. */
function etaLabel(eta) {
  if (!eta) return "";
  const when = new Date(eta);
  if (Number.isNaN(when.getTime())) return clean(eta, 40);
  return when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export async function POST(request) {
  try {
    const expected = (process.env.NEW_PRODUCT_WEBHOOK_SECRET || "").trim();
    if (!expected) {
      return json({ error: "This workspace has no hand-off secret set." }, 503);
    }

    const sent = String(request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!secretMatches(sent, expected)) return json({ error: "Not allowed." }, 401);

    const body = await request.json().catch(() => ({}));
    const newSkus = (Array.isArray(body.newSkus) ? body.newSkus : [])
      .map((line) => ({
        sku: clean(line?.sku, 60),
        /* The SKU app may send either or both: its name is the product's
           name, its description the line about it. */
        name: clean(line?.name ?? line?.title, 160),
        desc: clean(line?.description ?? line?.desc, 240),
        ...(Number(line?.qty) > 0 ? { qty: Math.round(Number(line.qty)) } : {}),
        via: "sku-app",
      }))
      .filter((line) => line.sku);

    // A container of repeats only is a perfectly good announcement; there is
    // simply nothing to launch, so say so rather than failing.
    if (!newSkus.length) return json({ ok: true, created: 0, reason: "no new SKUs in this announcement" });

    const containerNo = clean(body.containerNo, 60);
    const key = clean(body.containerKey, 120) || containerNo;
    const everywhere = await readFlowsEverywhere();

    /* The same announcement sent twice makes one playbook, not two. Someone
       re-sending a briefing is correcting the message, not asking for the work
       to be set up again. */
    if (key) {
      for (const { flows } of everywhere) {
        const already = flows.find((f) => f.source?.app === "reorder" && f.source.key === key && !f.deleted);
        if (already) {
          return json({ ok: true, created: 0, reason: "this container already has a playbook", playbook: { id: already.id, name: already.name } });
        }
      }
    }

    /* The template to copy, and the department whose file it lives in: the new
       playbook is kept beside it. The most recently edited one wins if more
       than one is marked. */
    let template = null;
    let home = null;
    for (const { dept, flows } of everywhere) {
      for (const flow of flows) {
        if (!flow.skuTemplate || !flow.isTemplate || flow.deleted) continue;
        if (!template || (flow.updatedAt || 0) > (template.updatedAt || 0)) { template = flow; home = dept; }
      }
    }
    if (!template) {
      return json({
        error: "No template is marked for new SKUs. Open the playbook you want copied, go to Playbook details, "
          + "mark it as a template and tick 'Use this one for new SKUs from the SKU app'.",
      }, 409);
    }

    const eta = etaLabel(body.eta);
    const refs = (Array.isArray(body.orderRefs) ? body.orderRefs : []).map((r) => clean(r, 40)).filter(Boolean);
    const first = newSkus[0];

    const name = newSkus.length === 1
      ? (first.name || first.desc || first.sku)
      : `${newSkus.length} new SKUs${containerNo ? ` · ${containerNo}` : ""}`;

    const desc = [
      containerNo ? `Container ${containerNo}` : "New items from the SKU app",
      eta ? `ETA ${eta}` : "",
      refs.length ? `Orders ${refs.join(", ")}` : "",
      clean(body.sentBy, 40) ? `Announced by ${clean(body.sentBy, 40)}` : "",
    ].filter(Boolean).join(" · ");

    let flow = createFlow({
      name,
      desc: [desc, clean(body.note, 400)].filter(Boolean).join("\n"),
      depts: template.depts,
      items: reseedItems(template.items),
      createdBy: "sku-app",
      tracksSkus: true,
      skus: newSkus,
      source: {
        app: "reorder",
        key,
        label: containerNo ? `from container ${containerNo}` : "from the SKU app",
      },
    });

    flow = appendEvent(flow, {
      verb: "created from the SKU app",
      subject: containerNo ? `container ${containerNo}` : "",
      kind: "run",
    }, "sku-app");

    await mutateFlows(home, (flows) => [...flows, flow]);

    const origin = request.headers.get("origin") || `https://${request.headers.get("host") || "sdc-engine.vercel.app"}`;
    return json({
      ok: true,
      created: 1,
      playbook: { id: flow.id, name: flow.name, skus: newSkus.length, url: `${origin}/plugplay?flow=${flow.id}` },
    }, 201);
  } catch (error) {
    console.error("POST /api/hooks/new-skus", error);
    return json({ error: `New SKUs: ${error?.message || error}` }, 500);
  }
}

// Nothing to read here: the hand-off only ever posts.
export async function GET() {
  return json({ error: "Not available." }, 405);
}
