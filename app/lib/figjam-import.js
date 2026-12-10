import "server-only";

import { arrange } from "./flow-graph";

/* Reading a FigJam board and turning it into a guide.

   A board is shapes with words in them and arrows between them, which is the
   same thing a guide is: cards in an order, with a decision now and then that
   splits into answers. So the shapes become cards, the diamonds become
   decisions, the arrows decide what follows what, and a FigJam section becomes
   a section of the guide.

   Everything here works on the file as Figma's API hands it over. Fetching is
   one function at the bottom; the rest is arithmetic on the drawing, which is
   what makes it testable without a board or a token. */

const TEXT_TYPES = new Set(["STICKY", "SHAPE_WITH_TEXT", "TEXT"]);
const NEAR = 420;          // how far from a card a picture may sit and still belong to it

/* The board's key, from any of the addresses Figma hands out. */
export function fileKeyFromUrl(url) {
  const match = String(url || "").match(/figma\.com\/(?:file|board|design|proto)\/([A-Za-z0-9]+)/i);
  return match ? match[1] : "";
}

/* Figma writes a node in an address as 1-2 and in the file as 1:2. */
export function nodeIdFromUrl(url) {
  const match = String(url || "").match(/[?&]node-id=([^&]+)/i);
  if (!match) return "";
  return decodeURIComponent(match[1]).replace(/-/g, ":");
}

const box = (node) => node?.absoluteBoundingBox || null;
const midX = (b) => b.x + b.width / 2;
const midY = (b) => b.y + b.height / 2;
const inside = (b, outer) => !!b && !!outer
  && b.x >= outer.x - 1 && b.y >= outer.y - 1
  && b.x + b.width <= outer.x + outer.width + 1
  && b.y + b.height <= outer.y + outer.height + 1;

/* The gap between two boxes, zero when they overlap. */
function gap(a, b) {
  const dx = Math.max(0, Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width)));
  const dy = Math.max(0, Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height)));
  return Math.hypot(dx, dy);
}

const words = (node) => String(node?.characters ?? "").replace(/\r/g, "").trim();

/* A card's words: the first line names it, the rest describes it. */
function split(text) {
  const lines = text.split("\n").map((line) => line.trim());
  const first = lines.findIndex((line) => line);
  if (first < 0) return { title: "", desc: "" };
  return { title: lines[first].slice(0, 160), desc: lines.slice(first + 1).join("\n").trim() };
}

const hasImageFill = (node) =>
  (Array.isArray(node?.fills) ? node.fills : []).some((fill) => fill?.type === "IMAGE" && fill?.visible !== false);

/* Everything on one page of the board, sorted into the parts we use. */
function collect(page) {
  const cards = [];
  const connectors = [];
  const sections = [];
  const pictures = [];

  const walk = (node) => {
    if (!node || node.visible === false) return;
    if (node.type === "SECTION" && box(node)) sections.push(node);
    else if (node.type === "CONNECTOR") connectors.push(node);
    else if (TEXT_TYPES.has(node.type) && box(node)) cards.push(node);
    else if (box(node) && (node.type === "IMAGE" || hasImageFill(node))) pictures.push(node);
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child);
  };
  walk(page);

  return { cards, connectors, sections, pictures };
}

/* Anything on the page with this id, however deep. */
function findNode(root, id) {
  if (!root || !id) return null;
  if (root.id === id) return root;
  for (const child of Array.isArray(root.children) ? root.children : []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/* Which page to read: the one the address points at, else the busiest. */
function pickPage(file, nodeId) {
  const pages = (file?.document?.children || []).filter((p) => p.type === "CANVAS");
  if (!pages.length) return null;
  if (nodeId) {
    const named = pages.find((p) => p.id === nodeId);
    if (named) return named;
    const holder = pages.find((p) => JSON.stringify(p).includes(`"${nodeId}"`));
    if (holder) return holder;
  }
  return pages
    .map((page) => ({ page, count: collect(page).cards.length }))
    .sort((a, b) => b.count - a.count)[0].page;
}

/* Reading the drawing in order: the same reader the board itself uses, told
   how to read a FigJam node. Cards are taken in reading order down the page,
   and the answers to a question left to right, which is how the board is laid
   out by the person who drew it. */
function plan(cards, edges, warnings = []) {
  const place = new Map(cards.map((c) => [c.id, c]));
  return arrange(cards, edges, {
    titleOf: (node) => clean(split(words(node)).title),
    decisionOf: (node) => node.shapeType === "DIAMOND",
    siblingKey: (node) => midX(box(node)),
    readingKey: (node) => midY(box(node)) * 100000 + midX(box(node)),
    warnings,
  }).map((entry) => (entry.heading !== undefined ? entry : { ...entry, node: place.get(entry.node.id) || entry.node }));
}

/* Turn one page of a board into the items a guide is made of. */
export function boardToFlow(file, { nodeId = "", name = "" } = {}) {
  const page = pickPage(file, nodeId);
  if (!page) return { name: name || clean(file?.name) || "Imported board", items: [], pictures: [], warnings: ["That file has no pages."] };

  /* A board usually holds several flows side by side. Copying the link to a
     selected section in FigJam brings in that one flow rather than the lot:
     the cards come from inside it, while the arrows are read from the whole
     page, since FigJam keeps them beside the section rather than in it. */
  const chosen = nodeId ? findNode(page, nodeId) : null;
  const area = chosen && Array.isArray(chosen.children) && chosen.children.length ? chosen : page;
  const { cards, sections: within, pictures } = collect(area);
  const { connectors } = collect(page);
  const sections = within.filter((s) => s.id !== area.id);
  const warnings = [];
  if (!cards.length) {
    warnings.push(area === page
      ? "No stickies or shapes were found on that board."
      : "Nothing was found inside the part of the board that link points at.");
  }

  /* A connector can carry a word of its own in FigJam - the Yes or the No on
     a branch - and that word is the name of the route here. */
  const edges = connectors.map((c) => ({
    from: c?.connectorStart?.endpointNodeId || "",
    to: c?.connectorEnd?.endpointNodeId || "",
    label: clean(c?.text?.characters || "").slice(0, 40),
  })).filter((e) => e.from && e.to);
  if (cards.length > 1 && !edges.length) warnings.push("Nothing was joined up, so the cards are in the order they are drawn.");

  const planned = plan(cards, edges, warnings);

  /* Which section a card sits in. The smallest section that holds it wins,
     so a section inside a section still reads correctly. */
  const ordered = [...sections].sort((a, b) => (box(a).width * box(a).height) - (box(b).width * box(b).height));
  const sectionOf = (node) => ordered.find((s) => inside(box(node), box(s))) || null;

  /* A picture belongs to the card it sits in or nearest to. */
  const imagesFor = new Map();           // card id -> [picture nodes]
  for (const picture of pictures) {
    let best = null;
    let bestGap = NEAR;
    for (const card of cards) {
      const distance = gap(box(picture), box(card));
      if (distance <= bestGap) { best = card; bestGap = distance; }
    }
    if (!best) { warnings.push("A picture sat too far from any card to place, so it was left out."); continue; }
    if (!imagesFor.has(best.id)) imagesFor.set(best.id, []);
    imagesFor.get(best.id).push(picture);
  }

  const items = [];
  const wanted = [];                     // the pictures to fetch, with where each one goes
  const landed = new Map();              // board node id -> where its card went
  let openSection = null;
  let inLanes = false;

  for (const entry of planned) {
    /* A heading the walk asked for: the name of a branch, or the point where
       the branches meet again. */
    if (entry.heading) {
      items.push({ kind: "section", label: entry.heading, ...(entry.alongside ? { alongside: true } : {}) });
      inLanes = true;
      openSection = null;
      continue;
    }

    const node = entry.node;
    /* A FigJam section of its own, when we are not already inside the lanes
       of a decision: two headings in a row would read as two empty lanes. */
    if (!inLanes && !entry.beside) {
      const section = sectionOf(node);
      if ((section?.id || "") !== (openSection?.id || "")) {
        openSection = section;
        if (section) items.push({ kind: "section", label: clean(section.name) || "Section" });
      }
    }

    const { title, desc } = split(words(node));
    items.push({
      kind: "step",
      title: title || (entry.decision ? "Decision" : "Step"),
      desc,
      ...(entry.decision ? { decision: true } : {}),
      ...(entry.beside ? { beside: true } : {}),
      images: [],
    });
    /* Held as the card itself, not its place in the list: a heading dropped
        further down would shift every number after it. */
    landed.set(node.id, items[items.length - 1]);
    for (const picture of imagesFor.get(node.id) || []) {
      wanted.push({ nodeId: picture.id, card: items[items.length - 1] });
    }
  }

  /* A heading the walk opened but nothing landed under: drop it, and if it was
     the one holding a band of lanes open, let the next lane take its place. */
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i].kind !== "section") continue;
    const next = items[i + 1];
    if (next && next.kind !== "section") continue;
    if (!items[i].alongside && next?.kind === "section" && next.alongside) delete next.alongside;
    items.splice(i, 1);
  }

  /* The board's own layout comes across: a card lands where it was drawn,
     scaled so a FigJam sticky and a guide card are the same size, and moved
     so the top left of the drawing sits at the origin. */
  if (cards.length) {
    const widths = cards.map((c) => box(c).width || 200).sort((a, b) => a - b);
    const middle = widths[Math.floor(widths.length / 2)] || 200;
    const scale = Math.max(0.2, Math.min(3, 260 / middle));
    const left = Math.min(...cards.map((c) => box(c).x));
    const top = Math.min(...cards.map((c) => box(c).y));
    for (const [nodeId, card] of landed) {
      const node = cards.find((c) => c.id === nodeId);
      if (!node || !card) continue;
      card.x = Math.round((box(node).x - left) * scale);
      card.y = Math.round((box(node).y - top) * scale);
    }
  }

  /* Where every card ended up, now that the empty headings are gone. */
  const place = new Map();
  for (const [nodeId, card] of landed) {
    const at = items.indexOf(card);
    if (at >= 0) place.set(nodeId, at);
  }
  for (const want of wanted) { want.item = items.indexOf(want.card); delete want.card; }

  /* The arrows themselves travel with the guide, so an imported board can be
     carried on with by drawing more lines rather than by moving cards about.
     Given as places in the list, since the cards have no ids until saved. */
  const lines = [];
  for (const { from, to, label } of edges) {
    const a = place.get(from);
    const b = place.get(to);
    if (a === undefined || b === undefined || a === b) continue;
    if (lines.some((l) => l.from === a && l.to === b)) continue;
    lines.push(label ? { from: a, to: b, label } : { from: a, to: b });
  }

  return {
    /* A link to one section names the guide after that section; a link to the
       whole board names it after the board. */
    name: name || (area === page ? "" : clean(area.name)) || clean(file?.name) || clean(page.name) || "Imported board",
    items,
    lines,
    pictures: wanted.filter((w) => w.item >= 0),
    warnings: [...new Set(warnings)],      // the same thing twice helps nobody
  };
}

const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 120);

/* ---- talking to Figma ---- */

/* Figma says why it refused, and that reason is worth passing on: a token
   without the right scope and a board nobody shared both read as "no", and
   they are fixed in different places. */
/* How long Figma asked us to wait, in seconds, and in words a person can act
   on. The header is on every refusal of this kind. */
const waitOf = (res) => {
  const seconds = Number(res.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
};

function inWords(seconds) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} minute${Math.round(seconds / 60) === 1 ? "" : "s"}`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} hour${Math.round(seconds / 3600) === 1 ? "" : "s"}`;
  return `${Math.round(seconds / 86400)} day${Math.round(seconds / 86400) === 1 ? "" : "s"}`;
}

/* Reading a board costs three of Figma's strictest calls, and they are counted
   against the token rather than the board: ten a minute on Pro, fifteen on
   Org, twenty on Enterprise. So a refusal says how long Figma asked for, and
   says plainly when the wait is long enough to mean the limit is a monthly
   one, which is what a View or Collab seat gets. */
function tooMany(res, said) {
  const seconds = waitOf(res);
  const seat = String(res.headers.get("x-figma-rate-limit-type") || "").toLowerCase();
  const plan = String(res.headers.get("x-figma-plan-tier") || "").trim();

  if (seat === "low" || seconds > 3600) {
    return "Figma is holding these requests back, and the wait it asked for"
      + (seconds ? ` is ${inWords(seconds)}` : " is a long one")
      + ". That is the monthly allowance, which is what a View or Collab seat gets:"
      + " the account behind FIGMA_TOKEN needs a Full or Dev seat to import boards.";
  }
  return `Figma is turning these requests away for a moment${plan ? ` on this ${plan} plan` : ""}.`
    + (seconds
      ? ` It asked for ${inWords(seconds)}, so try again after that.`
      : " Try again in a minute.")
    + (said ? ` Figma said: ${said}` : "");
}

const once = async (path, token) => fetch(`https://api.figma.com/v1/${path}`, {
  headers: { "X-Figma-Token": token },
  cache: "no-store",
});

const api = async (path, token) => {
  let res = await once(path, token);

  /* A short wait is simply waited out here rather than handed back as an
     error, since a board import makes its calls one after another and often
     only just crosses the line. */
  if (res.status === 429) {
    const seconds = waitOf(res);
    if (seconds > 0 && seconds <= 8) {
      await new Promise((done) => { setTimeout(done, seconds * 1000 + 250); });
      res = await once(path, token);
    }
  }
  if (res.ok) return res.json();

  let said = "";
  try {
    const body = await res.json();
    said = String(body?.err || body?.message || "").trim().slice(0, 200);
  } catch { /* some answers carry no body */ }

  const message =
    res.status === 401 ? `Figma did not accept the token${said ? `: ${said}` : ""}. Check FIGMA_TOKEN was copied whole and has not expired.`
      : res.status === 403 ? `Figma refused that board${said ? `: ${said}` : ""}. The token's account has to be able to open it, and the token needs the file_content:read scope.`
        : res.status === 404 ? "No board was found at that link."
          : res.status === 429 ? tooMany(res, said)
            : `Figma answered ${res.status}${said ? `: ${said}` : ""}.`;

  const error = new Error(message);
  error.status = res.status;
  if (res.status === 429) error.retryAfter = waitOf(res);
  throw error;
};

/* A board that was just read is held for a few minutes, so importing the same
   link twice, or importing it again after fixing something on this side, does
   not spend another of those scarce calls. The copy is only ever a few
   minutes old, and the cache is per running instance rather than shared. */
const held = new Map();
const HOLD_MS = 5 * 60 * 1000;
const HOLD_MAX = 4;                   // a FigJam file is large; a few is plenty

export const fetchBoard = async (key, token) => {
  const now = Date.now();
  for (const [at, kept] of held) if (now - kept.at > HOLD_MS) held.delete(at);

  const found = held.get(key);
  if (found) return found.file;

  const file = await api(`files/${encodeURIComponent(key)}`, token);
  held.set(key, { at: now, file });
  while (held.size > HOLD_MAX) held.delete(held.keys().next().value);
  return file;
};

/* Taking a board out of the hold, for when the import is meant to pick up a
   change somebody just made on the FigJam board itself. */
export const forgetBoard = (key) => { held.delete(key); };

/* Pictures are rendered by Figma and handed back as links that expire, which
   is why the caller copies them somewhere of its own straight away. */
export async function renderPictures(key, nodeIds, token) {
  const found = {};
  for (let i = 0; i < nodeIds.length; i += 40) {          // a batch at a time
    const batch = nodeIds.slice(i, i + 40);
    const body = await api(`images/${encodeURIComponent(key)}?ids=${encodeURIComponent(batch.join(","))}&format=png&scale=2`, token);
    Object.assign(found, body?.images || {});
  }
  return found;
}
