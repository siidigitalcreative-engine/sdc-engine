import "server-only";
import { get } from "@vercel/blob";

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

/* ---- Pictures on a guide's cards ----

   Uploaded images live in private Blob storage and are served through
   /api/attachments. They are read straight from storage here rather than by
   fetching the address in the payload, so only this app's own uploads can ever
   be pulled in, whatever a payload says. An image comes back as image data
   with its pixel size, which the layout needs before it draws anything. */

const IMAGE_MAX_BYTES = 8_000_000;
const IMAGE_LIMIT = 60;          // pictures in one export, so a render stays quick
const IMG_CACHE = new Map();     // address -> { src, w, h } | null, per process

// Satori draws these three. WebP and the rest are left out rather than risked.
const IMG_TYPES = /^image\/(png|jpeg|jpg|gif)$/i;

function sizeOfImage(bytes, type) {
  try {
    if (/png/i.test(type)) return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
    if (/gif/i.test(type)) return { w: bytes.readUInt16LE(6), h: bytes.readUInt16LE(8) };
    // JPEG: walk the segments until a start-of-frame marker.
    let i = 2;
    while (i < bytes.length - 9) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { h: bytes.readUInt16BE(i + 5), w: bytes.readUInt16BE(i + 7) };
      }
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  } catch { /* fall through */ }
  return null;
}

async function imageData(url) {
  if (IMG_CACHE.has(url)) return IMG_CACHE.get(url);
  let out = null;
  try {
    const path = new URL(url).pathname;
    const marker = "/api/attachments/";
    const at = path.indexOf(marker);
    const pathname = at >= 0 ? decodeURIComponent(path.slice(at + marker.length)) : "";
    if (pathname.startsWith("sdc/attachments/")) {
      const result = await get(pathname, { access: "private", useCache: false });
      const type = String(result?.blob?.contentType || "").split(";")[0].trim();
      if (result?.stream && IMG_TYPES.test(type)) {
        const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
        const size = bytes.length && bytes.length <= IMAGE_MAX_BYTES ? sizeOfImage(bytes, type) : null;
        if (size?.w > 0 && size?.h > 0) out = { src: `data:${type};base64,${bytes.toString("base64")}`, w: size.w, h: size.h };
      }
    }
  } catch {
    out = null;
  }
  IMG_CACHE.set(url, out);
  return out;
}

/* Replaces each picture address on a guide card with the image and its size.
   One that cannot be read is kept as { src: "" } so the card draws a plain
   "unavailable" box instead of leaving a hole or failing the export. */
export async function inlineStepImages(payload = {}) {
  const steps = [];
  for (const stage of payload.flow?.stages || []) {
    for (const lane of stage.lanes || []) {
      for (const row of lane.rows || []) {
        for (const step of row || []) if (step?.guide && step.images?.length) steps.push(step);
      }
    }
  }
  /* A guide drawn as a board carries its cards here instead, and a card shows
     the first of its pictures, so only that one is worth reading. */
  for (const card of payload.flow?.board?.cards || []) {
    if (!card?.images?.length) continue;
    card.images = card.images.slice(0, 1);
    steps.push(card);
  }
  if (!steps.length) return payload;

  let budget = IMAGE_LIMIT;
  steps.forEach((step) => { step.images = step.images.slice(0, Math.max(0, budget)); budget -= step.images.length; });

  const wanted = [...new Set(steps.flatMap((s) => s.images.map((im) => im.url)))];
  const resolved = new Map(await Promise.all(wanted.map(async (url) => [url, await imageData(url)])));

  steps.forEach((step) => {
    step.images = step.images.map((im) => {
      const data = resolved.get(im.url);
      return { caption: im.caption || "", src: data?.src || "", w: data?.w || 0, h: data?.h || 0 };
    });
  });
  return payload;
}
