"use client";

import { useEffect, useRef, useState } from "react";

/* The connector between a decision card and the answers below it.

   Shared by the board and by a playbook's public link, so both draw exactly
   the shape the exported picture draws: a stem from the middle of the decision
   card, a rail across, and a drop onto the top edge of each answer.

   The positions are worked out from the measured width rather than left to
   calc(), because a card width of 489.6px puts a line on half a pixel and the
   browser then draws one drop crisp and the next one soft. Everything here
   lands on a whole pixel, so every line carries the same weight. */

export const BRANCH_GAP = 18;   // the gap between cards in a row
export const BRANCH_H = 36;     // the room the connector takes
export const BRANCH_RAIL = 44;  // the 30px marker plus the 14px gutter before a card
export const BRANCH_COLOR = "#E0A93C";

/* gap, pad and rail let the same piece serve two places: under a decision in
   a column of cards, and over a band of routes that has padding of its own.

   `from` says which column above the stem comes down from, for a question that
   sits inside a column rather than across the whole width: pass the column's
   index and how many columns that band had, and the stem lands on its centre
   so the routes read as coming out of that card. */
export default function BranchConnector({ count, gap = BRANCH_GAP, pad = 0, rail = BRANCH_RAIL, from = null }) {
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  /* How far the connector itself sits off a whole pixel. Taking it off every
     line keeps them on the screen's own grid, not just on this box's. */
  const [skew, setSkew] = useState(0);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const read = () => {
      const rect = el.getBoundingClientRect();
      setWidth(rect.width);
      setSkew(rect.left - Math.round(rect.left));
    };
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [count]);

  const n = Math.max(1, count);
  const card = (width - pad * 2 - (n - 1) * gap) / n;
  const centre = (k) => Math.round(pad + k * (card + gap) + card / 2) - skew;
  const mid = BRANCH_H / 2 - 1;
  const bar = { position: "absolute", background: BRANCH_COLOR, borderRadius: 1 };

  /* The stem comes down the middle, unless the question sits in a column of
     the band above, in which case it comes down that column. */
  const stem = (() => {
    if (!from || !(from.count > 1)) return Math.round(width / 2) - skew;
    const m = Math.max(1, from.count);
    const p = from.pad || 0;
    const g = from.gap ?? gap;
    const w = (width - p * 2 - (m - 1) * g) / m;
    return Math.round(p + Math.max(0, from.index) * (w + g) + w / 2) - skew;
  })();
  const left = Math.min(centre(0), stem);
  const right = Math.max(centre(n - 1), stem);

  return (
    <div ref={box} aria-hidden="true" className="tp-branch"
      style={{ height: BRANCH_H, marginLeft: rail, width: rail ? `calc(100% - ${rail}px)` : "100%" }}>
      {width > 0 && (
        <>
          {/* down from the card the routes come out of */}
          <span className="tp-branch-trunk"
            style={{ ...bar, left: stem - 1, top: 0, height: mid + 2, width: 2 }} />
          {/* across, reaching from the stem to every answer */}
          <span className="tp-branch-fan"
            style={{ ...bar, top: mid, height: 2, left: left - 1, width: right - left + 2 }} />
          {/* and down onto the top edge of each one */}
          {Array.from({ length: n }, (_, k) => (
            <span key={k} className="tp-branch-fan"
              style={{ ...bar, top: mid, bottom: 0, width: 2, left: centre(k) - 1 }} />
          ))}
        </>
      )}
    </div>
  );
}
