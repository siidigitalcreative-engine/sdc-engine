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

export default function BranchConnector({ count }) {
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
  const card = (width - (n - 1) * BRANCH_GAP) / n;
  const centre = (k) => Math.round(k * (card + BRANCH_GAP) + card / 2) - skew;
  const mid = BRANCH_H / 2 - 1;
  const bar = { position: "absolute", background: BRANCH_COLOR, borderRadius: 1 };

  return (
    <div ref={box} aria-hidden="true" className="tp-branch"
      style={{ height: BRANCH_H, marginLeft: BRANCH_RAIL, width: `calc(100% - ${BRANCH_RAIL}px)` }}>
      {width > 0 && (
        <>
          {/* down from the decision card, which fills this width on its own */}
          <span className="tp-branch-trunk"
            style={{ ...bar, left: Math.round(width / 2) - 1 - skew, top: 0, height: mid + 2, width: 2 }} />
          {/* across, from the first answer's centre to the last */}
          <span className="tp-branch-fan"
            style={{ ...bar, top: mid, height: 2, left: centre(0) - 1, width: centre(n - 1) - centre(0) + 2 }} />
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
