import { arrange } from "./flow-graph";

/* Where the cards of a guide sit on its board, and how the lines between them
   are drawn.

   A guide is a board: cards at a place of their own, with lines between them.
   This file holds the geometry both the live board and the exported picture
   work from, so what you arrange is what comes out of the picture. */

export const CARD_W = 260;            // every card is the same width
export const CARD_MIN_H = 76;         // a card with nothing but a title
export const GRID = 10;               // what a dragged card snaps to
export const COL_GAP = 40;            // between columns when laid out for you
export const ROW_GAP = 70;            // between rows when laid out for you

/* How tall a card is. Worked out rather than measured, and the card is then
   drawn at exactly this height, so a line always meets its edge and the board
   on screen and the exported picture agree to the pixel. */
export function cardHeight(step) {
  const title = Math.min(3, Math.max(1, Math.ceil(String(step?.title || "").length / 28)));
  const desc = String(step?.desc || "").trim();
  const descLines = desc ? Math.min(3, Math.ceil(desc.length / 36)) : 0;
  const marks = (step?.images || []).length || step?.tools || step?.subtasks ? 22 : 0;
  return CARD_MIN_H + (title - 1) * 19 + (descLines ? 4 + descLines * 17 : 0) + marks;
}

/* The old name, kept so nothing has to change twice. */
export const guessHeight = cardHeight;

/* Cards that have never been placed get a place: the guide is read the way it
   always was, and the shape that reading gives becomes the starting layout.
   Everything already placed stays where it is. */
export function placeCards(items, lines, { heightOf = guessHeight } = {}) {
  const steps = (items || []).filter((x) => x.kind === "step");
  const unplaced = steps.filter((s) => !Number.isFinite(Number(s.x)) || !Number.isFinite(Number(s.y)));
  if (!unplaced.length) return items;

  const place = new Map(steps.map((s, i) => [s.id, i]));
  const drawn = arrange(steps, lines, {
    titleOf: (s) => String(s.title || "").trim(),
    decisionOf: (s) => !!s.decision,
    siblingKey: (s) => place.get(s.id) ?? 0,
    readingKey: (s) => place.get(s.id) ?? 0,
  });

  /* The reading gives rows and columns; here they become real places. A
     heading opens a column, a card beside another shares its row. */
  const at = new Map();
  let column = 0;                     // which column the next card goes in
  let columns = 1;                    // how many columns this band has
  let y = 0;
  let rowTall = 0;
  const newRow = () => { y += rowTall + ROW_GAP; rowTall = 0; };

  for (const entry of drawn) {
    if (entry.heading !== undefined) {
      if (entry.alongside) { column += 1; columns = Math.max(columns, column + 1); }
      else { if (rowTall) newRow(); column = 0; columns = 1; }
      continue;
    }
    if (!entry.beside && rowTall) newRow();
    const beside = entry.beside ? 1 : 0;
    at.set(entry.node.id, { col: column, beside, y });
    rowTall = Math.max(rowTall, heightOf(entry.node));
  }

  /* Columns are laid out side by side, and a card drawn beside another is
     nudged along by its own width so the two do not sit on top of each other. */
  const wide = CARD_W + COL_GAP;
  const busy = new Map();             // column, row -> how many are already there
  let foot = y + rowTall + ROW_GAP;   // under everything the reading placed
  return (items || []).map((item) => {
    if (item.kind !== "step") return item;
    if (Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y))) return item;
    const spot = at.get(item.id);
    /* A card the reading never reached still gets a place of its own, under
       the rest: every card must end up placed, or the board would work it out
       again on every change and shift under the hand using it. */
    if (!spot) {
      const where = { x: 0, y: foot };
      foot += heightOf(item) + ROW_GAP;
      return { ...item, ...where };
    }
    const key = `${spot.col}:${spot.y}`;
    const nth = busy.get(key) || 0;
    busy.set(key, nth + 1);
    return { ...item, x: spot.col * wide + nth * wide, y: spot.y };
  });
}

/* Whether every card on a board has been given a place. */
export const allPlaced = (items) => (items || [])
  .filter((x) => x.kind === "step")
  .every((x) => Number.isFinite(Number(x.x)) && Number.isFinite(Number(x.y)));

/* The box every card sits inside, so the board knows how big it is and the
   picture knows how much paper it needs. */
export function boardBounds(steps, sizes = {}) {
  let right = 0;
  let bottom = 0;
  for (const step of steps) {
    const x = Number(step.x) || 0;
    const y = Number(step.y) || 0;
    right = Math.max(right, x + CARD_W);
    bottom = Math.max(bottom, y + (sizes[step.id] || guessHeight(step)));
  }
  return { width: Math.max(CARD_W, right), height: Math.max(CARD_MIN_H, bottom) };
}

/* The line from one card to another, as the straight runs that draw it.

   A line leaves the bottom of the card it comes from and arrives at the top of
   the card it points at, turning at right angles in between, which is how a
   board like this is read. Where the second card is level with or above the
   first, the line goes out of the side instead and round. Every run is a plain
   rectangle, so the same numbers draw it on screen and in the picture. */
export function routeLine(from, to, sizes = {}) {
  const fh = sizes[from.id] || guessHeight(from);
  const th = sizes[to.id] || guessHeight(to);
  const fx = (Number(from.x) || 0) + CARD_W / 2;
  const fy = (Number(from.y) || 0) + fh;
  const tx = (Number(to.x) || 0) + CARD_W / 2;
  const ty = Number(to.y) || 0;
  const bars = [];
  const h = (x1, x2, y) => bars.push({ x: Math.min(x1, x2), y: y - 1, w: Math.abs(x2 - x1) + 2, h: 2 });
  const v = (x, y1, y2) => bars.push({ x: x - 1, y: Math.min(y1, y2), w: 2, h: Math.abs(y2 - y1) });

  if (ty >= fy + 24) {
    /* Down, across, and down onto the top of the card. */
    const mid = Math.round((fy + ty) / 2);
    v(fx, fy, mid);
    if (Math.abs(tx - fx) > 1) h(fx, tx, mid);
    v(tx, mid, ty);
    return { bars, arrow: { x: tx, y: ty, dir: "down" } };
  }

  /* The card it points at is level with it or above: out of the side, round
     the outside of both, and in at the top. */
  const right = tx >= fx;
  const sideY = Math.round((Number(from.y) || 0) + fh / 2);
  const sideX = (Number(from.x) || 0) + (right ? CARD_W : 0);
  const lane = right
    ? Math.max(sideX, (Number(to.x) || 0) + CARD_W) + COL_GAP / 2
    : Math.min(sideX, Number(to.x) || 0) - COL_GAP / 2;
  const above = Math.min(ty - 30, sideY);
  h(sideX, lane, sideY);
  v(lane, sideY, above);
  h(lane, tx, above);
  v(tx, above, ty);
  return { bars, arrow: { x: tx, y: ty, dir: "down" } };
}
