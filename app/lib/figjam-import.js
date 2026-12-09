import "server-only";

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

/* Reading the drawing in order.

   A chain of arrows is a column of cards. Where a card splits, the answers
   become lanes that sit side by side, each carrying its own chain, which is
   how the board draws two routes through the same process. A split whose
   answers go nowhere stays one row of cards instead, so a plain yes/no keeps
   the connector drawn under it rather than becoming two empty lanes.

   A route that splits again adds its answers to the same band, so two routes
   with another two inside one of them come out as four columns, each named
   after the way through it: "Yes", "No", "No > Return it", "No > Keep it".
   Nothing is drawn twice: the route that splits ends at its own question and
   its answers carry on beside it.

   Where the routes meet again — a card several arrows point at — the lanes
   close and the guide carries on in one column. A route can also meet itself
   again before that: two answers inside it joining back up while the other
   routes carry on. That one belongs to the route, so the route continues in a
   column of its own, and only the meeting everything feeds closes the band.
   Which is which is settled by where the arrows into the card come from, not
   by the order the board is walked in. */
const MAX_LANES = 8;             // columns in one band before it reads as a row

function plan(cards, edges, warnings = []) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const out = new Map();
  const into = new Map();                 // what points at a card, by id
  for (const { from, to } of edges) {
    if (!byId.has(from) || !byId.has(to) || from === to) continue;
    if (!out.has(from)) out.set(from, []);
    if (!out.get(from).includes(to)) out.get(from).push(to);
    if (!into.has(to)) into.set(to, []);
    if (!into.get(to).includes(from)) into.get(to).push(from);
  }
  for (const list of out.values()) {
    list.sort((a, b) => midX(box(byId.get(a))) - midX(box(byId.get(b))));
  }

  const reading = [...cards].sort((a, b) => (midY(box(a)) - midY(box(b))) || (midX(box(a)) - midX(box(b))));
  const seen = new Set();
  const steps = [];                       // what the guide is made of, in order

  const nextOf = (card) => (out.get(card.id) || []).map((id) => byId.get(id)).filter(Boolean);
  const meets = (card) => (into.get(card.id) || []).length > 1;   // several arrows point at it

  /* Everything the arrows can reach from a card. A route's own stretch of the
     board, which is how a meeting inside it is told from the one that ends the
     whole band: the band's meeting is fed from outside the route as well. */
  const reach = (start) => {
    const found = new Set([start.id]);
    const queue = [start.id];
    while (queue.length) {
      for (const to of out.get(queue.pop()) || []) {
        if (!found.has(to)) { found.add(to); queue.push(to); }
      }
    }
    return found;
  };
  const ours = (node, scope) => !!scope && (into.get(node.id) || []).every((id) => scope.has(id));

  const card = (node, { beside = false, decision = false } = {}) => {
    steps.push({ node, beside, decision: decision || node.shapeType === "DIAMOND" });
  };
  let banded = false;                     // a band of lanes is open
  let lanesOpen = 0;                      // columns in the band being built
  const heading = (label, alongside) => {
    steps.push({ heading: label, alongside });
    banded = !!alongside;                 // a plain heading closes the band
    lanesOpen = alongside ? lanesOpen + 1 : 1;
  };

  /* One column of cards, stopping where the routes meet again. Returns the
     card they meet at, so the caller can carry on from there.

     A split inside a route opens its answers as further columns of the same
     band, since a guide has stages, then lanes, then rows, and no room for a
     lane inside a lane. Once the band is as wide as it can be read, a split
     reads as a row of answers with their chains following on underneath. */
  const run = (from, { lane = false, depth = 0, label = "", scope = null } = {}) => {
    let here = from;
    let join = null;
    let resumed = false;                  // carrying on past this route's own meeting
    while (here && !seen.has(here.id)) {
      if (lane && here !== from && !resumed && meets(here)) { join = here; break; }
      resumed = false;
      seen.add(here.id);
      const next = nextOf(here).filter((c) => !seen.has(c.id));
      const branching = next.length > 1;
      card(here, { decision: branching });

      if (!branching) { here = next[0] || null; continue; }

      /* Each answer becomes a lane when it carries a chain of its own and
         there is still room for lanes. Otherwise the answers read as one row
         and their chains follow underneath. */
      const carries = next.some((c) => nextOf(c).some((onward) => !seen.has(onward.id)));
      const room = (depth === 0 ? next.length : lanesOpen + next.length) <= MAX_LANES;
      if (carries && !room) {
        warnings.push("A question inside a route split further than fits side by side, so its answers are drawn as a row.");
      }
      if (!carries || !room) {
        next.forEach((answer, i) => { seen.add(answer.id); card(answer, { beside: i > 0 }); });
        let meeting = null;
        for (const answer of next) {
          for (const onward of nextOf(answer).filter((c) => !seen.has(c.id))) {
            const end = run(onward, { lane, depth, label, scope });
            if (end && !meeting) meeting = end;
          }
        }
        /* The row's own meeting carries on here; the band's is handed up. */
        if (meeting && lane && !ours(meeting, scope)) { join = meeting; break; }
        resumed = !!meeting;
        here = meeting;
        continue;
      }

      const after = clean(split(words(here)).title) || "the decision";
      let meeting = null;
      next.forEach((answer, i) => {
        const name = clean(split(words(answer)).title) || `Answer ${i + 1}`;
        /* The name carries the way in, so a column deeper in the board still
           says which answers led to it. */
        const route = (label ? `${label} > ${name}` : name).slice(0, 80);
        heading(route, depth > 0 || i > 0);
        const end = run(answer, { lane: true, depth: depth + 1, label: route, scope: reach(answer) });
        if (end && !meeting) meeting = end;
      });
      /* Where the answers inside a route meet again and nothing outside the
         route feeds that card, the route carries on in a column of its own
         rather than inside one of its answers. A meeting the other routes feed
         too is the band's, so it is handed up to close the band once. */
      if (depth > 0) {
        if (!meeting) return null;
        if (!ours(meeting, scope)) { join = meeting; break; }
        /* Named for the route it carries on, unless the question it came out
           of is the route itself, which would read as "No after No". */
        const tail = label ? label.split(" > ").pop() : "";
        const carryOn = tail.toLowerCase() === after.toLowerCase()
          ? `${label} continued`
          : `${label ? `${label} ` : ""}after ${after}`;
        heading(carryOn.slice(0, 80), true);
        resumed = true;
        here = meeting;
        continue;
      }
      if (meeting) {
        heading(`After ${after}`, false);
        here = meeting;
      } else {
        here = null;
      }
    }
    return join;
  };

  /* Whatever comes next after a band of lanes starts a column of its own,
     rather than dropping into whichever lane happened to be last. */
  const start = (from) => {
    if (seen.has(from.id)) return;
    if (banded) heading("Also on this board", false);
    run(from);
  };

  const roots = reading.filter((c) => !into.get(c.id));
  for (const root of roots) start(root);
  for (const card of reading) start(card);          // islands, and anything in a loop
  return steps;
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

  const edges = connectors.map((c) => ({
    from: c?.connectorStart?.endpointNodeId || "",
    to: c?.connectorEnd?.endpointNodeId || "",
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
    for (const picture of imagesFor.get(node.id) || []) {
      wanted.push({ nodeId: picture.id, item: items.length - 1 });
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

  return {
    /* A link to one section names the guide after that section; a link to the
       whole board names it after the board. */
    name: name || (area === page ? "" : clean(area.name)) || clean(file?.name) || clean(page.name) || "Imported board",
    items,
    pictures: wanted,
    warnings: [...new Set(warnings)],      // the same thing twice helps nobody
  };
}

const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 120);

/* ---- talking to Figma ---- */

/* Figma says why it refused, and that reason is worth passing on: a token
   without the right scope and a board nobody shared both read as "no", and
   they are fixed in different places. */
const api = async (path, token) => {
  const res = await fetch(`https://api.figma.com/v1/${path}`, {
    headers: { "X-Figma-Token": token },
    cache: "no-store",
  });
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
          : res.status === 429 ? "Figma is turning these requests away for a moment. Try again shortly."
            : `Figma answered ${res.status}${said ? `: ${said}` : ""}.`;

  const error = new Error(message);
  error.status = res.status;
  throw error;
};

export const fetchBoard = (key, token) => api(`files/${encodeURIComponent(key)}`, token);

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
