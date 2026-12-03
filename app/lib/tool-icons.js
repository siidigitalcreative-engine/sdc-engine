import "server-only";

/* Tool icons for the exported picture.

   The renderer cannot go and fetch anything while it draws, so every icon is
   pulled here first and handed over as image data. An icon that cannot be
   fetched is simply dropped, and the card falls back to the tool's first
   letter rather than failing the whole export. */

const TIMEOUT_MS = 4000;
const MAX_BYTES = 200_000;

// Satori draws these; anything else is not worth the risk of a broken render.
const DRAWABLE = /^image\/(png|jpeg|jpg|gif|svg\+xml)$/i;

// Icons change rarely and a board repeats the same few, so one fetch per
// address per process is plenty. "" is cached too: a site without an icon
// should not be retried on every card.
const CACHE = new Map();

async function iconData(url) {
  if (CACHE.has(url)) return CACHE.get(url);

  let out = "";
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim();
    if (res.ok && DRAWABLE.test(type)) {
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length && bytes.length <= MAX_BYTES) {
        out = `data:${type};base64,${bytes.toString("base64")}`;
      }
    }
  } catch {
    out = "";
  }

  CACHE.set(url, out);
  return out;
}

/* Replaces every tool icon address in the payload with the image itself.
   Fetched once per distinct address, all at the same time. */
export async function inlineToolIcons(payload = {}) {
  const steps = [];
  for (const stage of payload.flow?.stages || []) {
    for (const lane of stage.lanes || []) {
      for (const row of lane.rows || []) {
        for (const step of row || []) if (step?.tools?.length) steps.push(step);
      }
    }
  }
  if (!steps.length) return payload;

  const wanted = [...new Set(steps.flatMap((s) => s.tools.map((t) => t.icon).filter(Boolean)))];
  const resolved = new Map(
    await Promise.all(wanted.map(async (url) => [url, await iconData(url)]))
  );

  steps.forEach((step) => {
    step.tools = step.tools.map((tool) => ({ ...tool, icon: resolved.get(tool.icon) || "" }));
  });
  return payload;
}
