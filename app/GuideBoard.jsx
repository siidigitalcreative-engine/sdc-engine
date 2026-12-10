"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CARD_W, GRID, boardBounds, cardHeight, routeLine } from "./lib/guide-board";
import { BRANCH_COLOR } from "./BranchConnector";

/* A guide drawn as a board.

   Cards sit where they are put, lines are drawn from one to another, and the
   whole thing pans and zooms. The same piece draws the public link, with
   everything that changes anything turned off.

   Everything on the board is placed in board coordinates inside one layer that
   is panned and scaled as a whole, so a card never has to know about the zoom,
   and the lines are plain rectangles rather than drawings that would have to be
   kept in step with it. */

const DOT = 12;                   // the dot a line is pulled out of
const GRAB = 28;                  // and the square around it that takes the press

/* One on each side of a card, placed from the card's own height. */
const HANDLES = [
  { name: "bottom", at: (h) => ({ left: CARD_W / 2 - GRAB / 2, top: h - GRAB / 2 }) },
  { name: "top", at: () => ({ left: CARD_W / 2 - GRAB / 2, top: -GRAB / 2 }) },
  { name: "left", at: (h) => ({ left: -GRAB / 2, top: h / 2 - GRAB / 2 }) },
  { name: "right", at: (h) => ({ left: CARD_W - GRAB / 2, top: h / 2 - GRAB / 2 }) },
];
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.8;
const snap = (n) => Math.round(n / GRID) * GRID;

export default function GuideBoard({
  steps,
  lines = [],
  editable = false,
  renderCard,
  onMove,
  onConnect,
  onDisconnect,
  onAddAt,
  height = 620,
}) {
  const frame = useRef(null);
  const [view, setView] = useState({ x: 40, y: 40, z: 1 });
  const [moving, setMoving] = useState(null);     // { id, dx, dy, x, y }
  const [wire, setWire] = useState(null);         // { from, x, y, over }
  const [chosen, setChosen] = useState(null);     // the line a click picked out
  const pan = useRef(null);

  const byId = new Map(steps.map((s) => [s.id, s]));
  const place = (step) => {
    if (moving && moving.id === step.id) return { ...step, x: moving.x, y: moving.y };
    return step;
  };
  const placed = steps.map(place);
  const bounds = boardBounds(placed);

  /* Board coordinates from a pointer, so dropping a card and pulling a line
     both land where the pointer actually is, whatever the zoom. */
  const atPointer = useCallback((event) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    return {
      x: (event.clientX - box.left - view.x) / view.z,
      y: (event.clientY - box.top - view.y) / view.z,
    };
  }, [view]);

  /* Dragging a card, and pulling a line out of one, both follow the pointer
     on the window so they keep working past the edge of a card. */
  useEffect(() => {
    if (!moving && !wire && !pan.current) return undefined;
    const move = (event) => {
      /* Read once, here: React runs the update below later, by which time the
         pan may already have been let go of. */
      const grab = pan.current;
      if (grab) {
        const x = grab.vx + (event.clientX - grab.sx);
        const y = grab.vy + (event.clientY - grab.sy);
        setView((v) => ({ ...v, x, y }));
        return;
      }
      const at = atPointer(event);
      if (moving) setMoving((m) => (m ? { ...m, x: snap(at.x - m.dx), y: snap(at.y - m.dy) } : m));
      else if (wire) setWire((w) => (w ? { ...w, x: at.x, y: at.y } : w));
    };
    const up = (event) => {
      if (pan.current) { pan.current = null; return; }
      if (moving) {
        const done = moving;
        setMoving(null);
        if (done.x !== done.was.x || done.y !== done.was.y) onMove?.(done.id, done.x, done.y);
        return;
      }
      if (wire) {
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-card]");
        const to = target?.getAttribute("data-card");
        setWire(null);
        if (to && to !== wire.from) onConnect?.(wire.from, to);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [moving, wire, atPointer, onMove, onConnect]);

  /* The wheel zooms about the pointer, so the board grows around what is being
     looked at rather than around its own corner. */
  const onWheel = (event) => {
    if (!event.ctrlKey && !event.metaKey && !event.altKey) return;   // plain scrolling still scrolls the page
    event.preventDefault();
    touched.current = true;
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    const px = event.clientX - box.left;
    const py = event.clientY - box.top;
    setView((v) => {
      const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z * (event.deltaY < 0 ? 1.08 : 1 / 1.08)));
      return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
    });
  };

  const zoomBy = (factor) => { touched.current = true; return setView((v) => {
    const box = frame.current?.getBoundingClientRect();
    const px = (box?.width || 0) / 2;
    const py = (box?.height || 0) / 2;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z * factor));
    return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
  }); };

  /* Everything in view at once, which is how the board is opened and what the
     "fit" button goes back to. */
  const fit = useCallback(() => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || !steps.length) return;
    if (box.width < 80 || box.height < 80) return;
    touched.current = false;
    const z = Math.max(MIN_ZOOM, Math.min(1, Math.min((box.width - 80) / bounds.width, (box.height - 80) / bounds.height)));
    setView({ z, x: Math.max(20, (box.width - bounds.width * z) / 2), y: 30 });
  }, [steps.length, bounds.width, bounds.height]);

  /* The board fits itself when it opens, and again when the space it has
     changes — putting the plug library away, say — until the view is moved by
     hand, after which it is left alone. */
  const first = useRef(true);
  const touched = useRef(false);
  useLayoutEffect(() => {
    if (!first.current || !steps.length) return;
    first.current = false;
    fit();
  }, [fit, steps.length]);
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => { if (!touched.current) fit(); });
    watch.observe(el);
    return () => watch.disconnect();
  }, [fit]);

  const drawn = [];
  for (const line of lines) {
    const from = byId.get(line.from);
    const to = byId.get(line.to);
    if (!from || !to) continue;
    const route = routeLine(place(from), place(to));
    drawn.push({ line, route });
  }

  const picked = (line) => chosen && chosen.from === line.from && chosen.to === line.to;

  return (
    <div className="relative rounded-2xl overflow-hidden"
      style={{ height, minHeight: 440, border: "1px solid var(--border)", background: "var(--col)" }}>
      <div ref={frame} className="absolute inset-0"
        style={{ cursor: pan.current ? "grabbing" : "default", touchAction: "none" }}
        onWheel={onWheel}
        onPointerDown={(event) => {
          if (event.target.closest("[data-card],[data-ui]")) return;
          setChosen(null);
          touched.current = true;
          pan.current = { sx: event.clientX, sy: event.clientY, vx: view.x, vy: view.y };
          setView((v) => ({ ...v }));            // a render, so the move handler is listening
        }}
        onDoubleClick={(event) => {
          if (!editable || event.target.closest("[data-card],[data-ui]")) return;
          const at = atPointer(event);
          onAddAt?.(snap(at.x - CARD_W / 2), snap(at.y - 40));
        }}>

        {/* Everything on the board, panned and scaled as one. */}
        <div style={{
          position: "absolute", left: 0, top: 0, transformOrigin: "0 0",
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
        }}>
          {/* The lines, under the cards so a card is never cut across. */}
          {drawn.map(({ line, route }) => (
            <div key={`${line.from}>${line.to}`} data-ui="line">
              {route.bars.map((bar, i) => (
                <span key={i} aria-hidden="true" onClick={() => editable && setChosen({ ...line })}
                  style={{
                    position: "absolute", left: bar.x, top: bar.y, width: bar.w, height: bar.h,
                    background: picked(line) ? "#E5536E" : BRANCH_COLOR, borderRadius: 1,
                    cursor: editable ? "pointer" : "default",
                  }} />
              ))}
              {/* the arrow, two bars meeting at the point */}
              <span aria-hidden="true" style={{
                position: "absolute", left: route.arrow.x - 7.7, top: route.arrow.y - 4.2, width: 9, height: 2,
                background: picked(line) ? "#E5536E" : BRANCH_COLOR, transform: "rotate(45deg)",
              }} />
              <span aria-hidden="true" style={{
                position: "absolute", left: route.arrow.x - 1.3, top: route.arrow.y - 4.2, width: 9, height: 2,
                background: picked(line) ? "#E5536E" : BRANCH_COLOR, transform: "rotate(-45deg)",
              }} />
              {editable && picked(line) && (
                <button data-ui="cut" onClick={() => { onDisconnect?.(line.from, line.to); setChosen(null); }}
                  style={{
                    position: "absolute", left: route.arrow.x - 11, top: route.arrow.y - 34, width: 22, height: 22,
                    borderRadius: 11, background: "#E5536E", color: "#fff", fontSize: 13, lineHeight: "22px",
                    textAlign: "center", fontWeight: 700,
                  }}>×</button>
              )}
            </div>
          ))}

          {/* the line being pulled out of a card right now */}
          {wire && (() => {
            const from = byId.get(wire.from);
            if (!from) return null;
            const h = cardHeight(from);
            const x1 = (Number(from.x) || 0) + CARD_W / 2;
            const y1 = (Number(from.y) || 0) + h;
            const length = Math.hypot(wire.x - x1, wire.y - y1);
            const angle = (Math.atan2(wire.y - y1, wire.x - x1) * 180) / Math.PI;
            return (
              <span aria-hidden="true" style={{
                position: "absolute", left: x1, top: y1 - 1, width: length, height: 2,
                background: BRANCH_COLOR, opacity: 0.8, transformOrigin: "0 50%",
                transform: `rotate(${angle}deg)`,
              }} />
            );
          })()}

          {/* the cards */}
          {placed.map((step) => (
            <div key={step.id} data-card={step.id}
              style={{
                position: "absolute", left: Number(step.x) || 0, top: Number(step.y) || 0,
                width: CARD_W, height: cardHeight(step),
                cursor: editable ? "grab" : "default",
                zIndex: moving?.id === step.id ? 3 : 1,
              }}
              onPointerDown={(event) => {
                if (!editable || event.button !== 0) return;
                if (event.target.closest("button,a,input,textarea,select,[data-handle]")) return;
                const at = atPointer(event);
                /* Holding shift or alt draws a line from anywhere on the card
                   rather than moving it, for when the dots are fiddly. */
                if (event.shiftKey || event.altKey) {
                  setWire({ from: step.id, x: at.x, y: at.y });
                  return;
                }
                setMoving({
                  id: step.id, dx: at.x - (Number(step.x) || 0), dy: at.y - (Number(step.y) || 0),
                  x: Number(step.x) || 0, y: Number(step.y) || 0, was: { x: Number(step.x) || 0, y: Number(step.y) || 0 },
                });
              }}>
              {/* Cut to the height the lines are drawn against, so a card
                  that outgrows it cannot push its own line off its edge. */}
              <div style={{ height: "100%", overflow: "hidden" }}>{renderCard(step)}</div>
              {editable && (
                <>
                  {/* A dot on each side to pull a line out of. The whole 28px
                      square takes the press while only the dot is drawn, and
                      both are kept the same size on screen whatever the board
                      is zoomed to, so a pulled-back board is still workable. */}
                  {HANDLES.map((side) => (
                    <span key={side.name} data-handle={side.name} className="tp-handle"
                      title="Drag onto another card to connect them"
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        const at = atPointer(event);
                        setWire({ from: step.id, x: at.x, y: at.y });
                      }}
                      style={{
                        position: "absolute", width: GRAB, height: GRAB, cursor: "crosshair",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        transform: `scale(${1 / view.z})`, transformOrigin: "center",
                        ...side.at(cardHeight(step)),
                      }}>
                      <span style={{
                        width: DOT, height: DOT, borderRadius: DOT, background: BRANCH_COLOR,
                        border: "2px solid var(--col)", display: "block",
                      }} />
                    </span>
                  ))}
                  {wire && wire.from !== step.id && (
                    <span aria-hidden="true" style={{
                      position: "absolute", inset: -3, borderRadius: 19,
                      border: `2px dashed ${BRANCH_COLOR}`, pointerEvents: "none",
                    }} />
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* what the board itself can do, kept out of the way in a corner */}
      <div data-ui="tools" className="absolute left-3 bottom-3 flex items-center gap-1 rounded-xl px-1.5 py-1"
        style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
        <button onClick={() => zoomBy(1 / 1.2)} className="tp-ib h-7 w-7 rounded-lg text-sm" style={{ color: "var(--text-2)" }}>−</button>
        <span className="text-[11px] tabular-nums px-1" style={{ color: "var(--muted)" }}>{Math.round(view.z * 100)}%</span>
        <button onClick={() => zoomBy(1.2)} className="tp-ib h-7 w-7 rounded-lg text-sm" style={{ color: "var(--text-2)" }}>+</button>
        <button onClick={fit} className="tp-ib h-7 rounded-lg px-2 text-[11px] font-medium" style={{ color: "var(--text-2)" }}>Fit</button>
      </div>
      {editable && (
        <p data-ui="hint" className="absolute right-3 bottom-3 text-[11px] px-2 py-1 rounded-lg"
          style={{ background: "var(--card)", border: "1px solid var(--border)", color: "var(--muted)" }}>
          Drag a dot on a card onto another to connect, or shift-drag the card itself · double-click the board for a new card
        </p>
      )}
    </div>
  );
}
