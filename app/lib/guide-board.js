import { arrange } from "./flow-graph";

/* Where the cards of a guide sit on its board, and how the lines between them
   are drawn.

   A guide is a board: cards at a place of their own, with lines between them.
   This file holds the geometry both the live board and the exported picture
   work from, so what you arrange is what comes out of the picture. */

export const CARD_W = 260;            // every card is the same width
export const CARD_MIN_H = 76;         // a card with nothing but a title
export const CARD_PAD = 14;           // the room inside a card, left and right
export const GRID = 10;               // what a dragged card snaps to
export const COL_GAP = 40;            // between columns when laid out for you
export const ROW_GAP = 70;            // between rows when laid out for you

/* A picture on a card is drawn the full width a card has inside it, and as
   tall as its own proportions make it, to a ceiling so one very tall picture
   cannot turn a card into a column. */
export const PIC_W = CARD_W - CARD_PAD * 2;
export const PIC_MAX_H = 220;
const PIC_UNKNOWN = 0.72;             // the shape assumed of a picture not measured yet

export function pictureHeight(step) {
  const pic = (step?.images || [])[0];
  if (!pic) return 0;
  const w = Number(pic.w) || 0;
  const h = Number(pic.h) || 0;
  const tall = w > 0 && h > 0 ? Math.round(PIC_W * (h / w)) : Math.round(PIC_W * PIC_UNKNOWN);
  return Math.max(56, Math.min(PIC_MAX_H, tall));
}

/* How many lines a piece of text takes when it is allowed to wrap, counted by
   words rather than by dividing the length, so a title of several short words
   is not reckoned taller than it is. A word longer than the line breaks. */
function wrapped(text, perLine) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  let lines = 1;
  let room = perLine;
  for (const word of words) {
    let left = word.length;
    while (left > perLine) { lines += 1; left -= perLine; }
    if (left > room) { lines += 1; room = perLine - left; }
    else room -= left + 1;
  }
  return lines;
}

/* How tall a card is reckoned to be before anything is drawn: what the first
   arrangement works from, and what the exported picture is built to. On the
   board itself every card is measured once it is on the screen, so a title
   that wraps further than this or a picture of its own shape still has its
   lines meeting its edges exactly. */
/* How many lines the title and the description take on a card, so the picture
   drawn for an export is built to the same shape as the card on the board. */
export const cardLines = (step) => ({
  title: Math.max(1, Math.min(8, wrapped(step?.title, 26))),
  desc: Math.min(2, wrapped(step?.desc, 36)),
});

export function cardHeight(step) {
  const { title, desc: descLines } = cardLines(step);
  const pic = pictureHeight(step);
  /* A card carries its tools and its subtasks as a list of its own, and a
     board card carries only how many of each there are. */
  const many = (v) => (Array.isArray(v) ? v.length : Number(v) || 0);
  const marks = many(step?.tools) || many(step?.subtasks) ? 22 : 0;
  const total = 12 + 22 + 6                       // padding, the label row, and the gap under it
    + title * 19
    + (descLines ? 4 + descLines * 16 : 0)
    + (pic ? 8 + pic : 0)
    + marks
    + 14;                                         // padding at the foot, and the border
  return Math.max(CARD_MIN_H, total);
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
const TURN = 30;                      // how far under a card its lines turn

/* The head of an arrow: one solid triangle rather than two strokes laid across
   each other, which left a notch at the tip and a stub of line showing through
   it. The board draws it from an element's own borders, which needs nothing to
   load; the exported picture cannot do that, so it uses the same triangle as a
   small drawing of its own, at the same size. */
export const ARROW_W = 11;
export const ARROW_H = 9;
export const arrowHead = (colour) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${ARROW_W}" height="${ARROW_H}" viewBox="0 0 ${ARROW_W} ${ARROW_H}">`
  + `<path d="M0 0 L${ARROW_W / 2} ${ARROW_H} L${ARROW_W} 0 Z" fill="${colour}"/></svg>`
)}`;

/* The line stops where the head begins, with two pixels of overlap so the
   join cannot show a gap at any zoom. */
const upTo = (from, to) => Math.max(from, to - ARROW_H + 2);

/* Where a route's name sits: on its last run, the one coming into the card it
   points at, since that piece of line belongs to this route alone. Several
   routes out of one card share the run across, so a name there would be read
   as belonging to all of them. A route too short for that falls back to its
   longest run. */
const middleOf = (bar) => ({ x: Math.round(bar.x + bar.w / 2), y: Math.round(bar.y + bar.h / 2) });

function labelSpot(bars) {
  if (!bars.length) return { x: 0, y: 0 };
  const last = bars[bars.length - 1];
  if (Math.max(last.w, last.h) >= 26) return middleOf(last);
  let best = bars[0];
  for (const bar of bars) if (Math.max(bar.w, bar.h) > Math.max(best.w, best.h)) best = bar;
  return middleOf(best);
}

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
    /* Down, across, and down onto the top of the card. The turn is taken at a
       fixed distance under the card the line leaves, so every line out of the
       same card turns on the same level and the routes read as one tidy fan
       rather than a ladder of steps at different heights. */
    const mid = ty - fy >= TURN * 2 ? fy + TURN : Math.round((fy + ty) / 2);
    v(fx, fy, mid);
    if (Math.abs(tx - fx) > 1) h(fx, tx, mid);
    v(tx, mid, upTo(mid, ty));
    return { bars, arrow: { x: tx, y: ty, dir: "down" }, at: labelSpot(bars) };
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
  v(tx, above, upTo(above, ty));
  return { bars, arrow: { x: tx, y: ty, dir: "down" }, at: labelSpot(bars) };
}
