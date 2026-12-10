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

/* One on each side of a card: where the dot is drawn, and where on the card's
   edge a line pulled out of it starts. */
const HANDLES = [
  { name: "bottom", at: (h) => ({ left: CARD_W / 2 - GRAB / 2, top: h - GRAB / 2 }), from: (h) => ({ dx: CARD_W / 2, dy: h }) },
  { name: "top", at: () => ({ left: CARD_W / 2 - GRAB / 2, top: -GRAB / 2 }), from: () => ({ dx: CARD_W / 2, dy: 0 }) },
  { name: "left", at: (h) => ({ left: -GRAB / 2, top: h / 2 - GRAB / 2 }), from: (h) => ({ dx: 0, dy: h / 2 }) },
  { name: "right", at: (h) => ({ left: CARD_W - GRAB / 2, top: h / 2 - GRAB / 2 }), from: (h) => ({ dx: CARD_W, dy: h / 2 }) },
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

  const byId = new Map(steps.map((s) => [s.id, s]));
  const place = (step) => {
    if (moving && moving.id === step.id) return { ...step, x: moving.x, y: moving.y };
    return step;
  };
  const placed = steps.map(place);
  const bounds = boardBounds(placed);

  /* The card a point on the board is inside, the last one drawn winning, which
     is the one on top. Used when a line is let go of. */
  const cardAt = useCallback((at) => {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const step = steps[i];
      const x = Number(step.x) || 0;
      const y = Number(step.y) || 0;
      if (at.x >= x && at.x <= x + CARD_W && at.y >= y && at.y <= y + cardHeight(step)) return step;
    }
    return null;
  }, [steps]);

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

  /* One drag at a time, whatever kind: moving a card, pulling a line, or
     pushing the board about. Held in a ref rather than in state, and listened
     for from the moment the board is drawn, so letting go is never missed
     because React had not caught up with the press yet. */
  const gesture = useRef(null);

  /* A line waiting for its second card. Pressing a dot and letting go without
     dragging leaves the line hanging on the pointer; the next card clicked
     finishes it. Dragging all the way is quicker, but this needs nothing of
     the browser beyond two clicks, so it works where a drag is interfered
     with. Escape, or a click on the board itself, drops it. */
  const armed = useRef(null);
  const [arming, setArming] = useState(null);     // the same, for drawing

  const finish = useCallback((to) => {
    const hanging = armed.current;
    armed.current = null;
    setArming(null);
    setWire(null);
    if (hanging && to && to !== hanging.from) latest.current.onConnect?.(hanging.from, to);
  }, []);

  const letGo = useCallback(() => {
    armed.current = null;
    setArming(null);
    setWire(null);
  }, []);

  /* What the handlers below need, kept current without re-binding them. */
  const latest = useRef({});
  latest.current = { atPointer, cardAt, onMove, onConnect };

  useEffect(() => {
    const move = (event) => {
      const g = gesture.current;
      if (!g) {
        /* A line hanging on the pointer, waiting for the card to finish it. */
        const hanging = armed.current;
        if (hanging) {
          const at = latest.current.atPointer(event);
          setWire({ from: hanging.from, edge: hanging.edge, x: at.x, y: at.y });
        }
        return;
      }
      if (g.kind === "pan") {
        const x = g.vx + (event.clientX - g.sx);
        const y = g.vy + (event.clientY - g.sy);
        setView((v) => ({ ...v, x, y }));
        return;
      }
      const at = latest.current.atPointer(event);
      if (g.kind === "move") {
        g.x = snap(at.x - g.dx);
        g.y = snap(at.y - g.dy);
        setMoving({ id: g.id, x: g.x, y: g.y });
      } else {
        setWire({ from: g.from, edge: g.edge, x: at.x, y: at.y });
      }
    };
    const up = (event) => {
      const g = gesture.current;
      gesture.current = null;
      if (!g || g.kind === "pan") return;
      if (g.kind === "move") {
        setMoving(null);
        if (g.x !== g.was.x || g.y !== g.was.y) latest.current.onMove?.(g.id, g.x, g.y);
        return;
      }
      /* Which card the pointer is over, worked out from where the cards are
         rather than from what the browser finds under the pointer: the line
         being pulled lies under it too. */
      const under = document.elementFromPoint(event.clientX, event.clientY);
      const to = latest.current.cardAt(latest.current.atPointer(event))?.id
        || under?.closest("[data-card]")?.getAttribute("data-card")
        || null;
      if (to && to !== g.from) { setWire(null); latest.current.onConnect?.(g.from, to); return; }
      /* Let go without reaching a card: the line stays on the pointer rather
         than being thrown away, and the next card clicked finishes it. */
      armed.current = { from: g.from, edge: g.edge };
      setArming({ from: g.from });
    };
    const key = (event) => { if (event.key === "Escape") letGo(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key);
    };
  }, [letGo]);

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
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let last = null;
    /* Only a real change of size counts. Watching again whenever a card or a
       line changed used to fit the board afresh each time, which shifted it
       under the pointer in the middle of a drag. */
    const watch = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      const first = !last;
      if (last && last.w === w && last.h === h) return;
      last = { w, h };
      if (!first && !touched.current) fitRef.current();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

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
    /* Nothing on the board is text to select. Without this a drag highlights a
       card's words, and the next press on top of that highlight starts the
       browser's own drag of the selection, which cancels the pointer and loses
       whatever was being drawn or moved. */
    <div className="relative rounded-2xl overflow-hidden"
      onDragStart={(event) => event.preventDefault()}
      style={{
        height, minHeight: 440, border: "1px solid var(--border)", background: "var(--col)",
        userSelect: "none", WebkitUserSelect: "none",
      }}>
      <div ref={frame} className="absolute inset-0"
        style={{ touchAction: "none" }}
        onWheel={onWheel}
        onPointerDown={(event) => {
          if (event.target.closest("[data-card]")) return;
          /* Anywhere but a card drops a line left hanging, whatever is there,
             so one can never be left stuck to the pointer. */
          if (armed.current) { letGo(); return; }
          if (event.target.closest("[data-ui]")) return;
          setChosen(null);
          touched.current = true;
          gesture.current = { kind: "pan", sx: event.clientX, sy: event.clientY, vx: view.x, vy: view.y };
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
            const edge = wire.edge || { dx: CARD_W / 2, dy: cardHeight(from) };
            const x1 = (Number(from.x) || 0) + edge.dx;
            const y1 = (Number(from.y) || 0) + edge.dy;
            const length = Math.hypot(wire.x - x1, wire.y - y1);
            const angle = (Math.atan2(wire.y - y1, wire.x - x1) * 180) / Math.PI;
            return (
              <span aria-hidden="true" style={{
                position: "absolute", left: x1, top: y1 - 1, width: length, height: 2,
                background: BRANCH_COLOR, opacity: 0.8, transformOrigin: "0 50%",
                transform: `rotate(${angle}deg)`, pointerEvents: "none",
              }} />
            );
          })()}

          {/* the cards */}
          {placed.map((step) => (
            <div key={step.id} data-card={step.id} draggable={false}
              style={{
                position: "absolute", left: Number(step.x) || 0, top: Number(step.y) || 0,
                width: CARD_W, height: cardHeight(step),
                cursor: editable ? "grab" : "default",
                zIndex: moving?.id === step.id ? 3 : 1,
              }}
              onPointerDown={(event) => {
                if (!editable || event.button !== 0) return;
                if (event.target.closest("button,a,input,textarea,select,[data-handle]")) return;
                event.preventDefault();            // no native drag, no selection
                /* A line is hanging on the pointer: this card finishes it. */
                if (armed.current) { event.stopPropagation(); finish(step.id); return; }
                const at = atPointer(event);
                /* Holding shift or alt draws a line from anywhere on the card
                   rather than moving it, for when the dots are fiddly. */
                if (event.shiftKey || event.altKey) {
                  const edge = { dx: CARD_W / 2, dy: cardHeight(step) };
                  gesture.current = { kind: "wire", from: step.id, edge };
                  setWire({ from: step.id, edge, x: at.x, y: at.y });
                  return;
                }
                const was = { x: Number(step.x) || 0, y: Number(step.y) || 0 };
                gesture.current = {
                  kind: "move", id: step.id, dx: at.x - was.x, dy: at.y - was.y, x: was.x, y: was.y, was,
                };
                setMoving({ id: step.id, ...was });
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
                        event.preventDefault();          // no native drag, no selection
                        if (armed.current) { finish(step.id); return; }
                        const at = atPointer(event);
                        const edge = side.from(cardHeight(step));
                        gesture.current = { kind: "wire", from: step.id, edge };
                        setWire({ from: step.id, edge, x: at.x, y: at.y });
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
      {editable && arming && (
        <p data-ui="arming" className="absolute left-1/2 top-3 -translate-x-1/2 text-[11.5px] font-semibold px-3 py-1.5 rounded-full"
          style={{ background: "rgba(224,169,60,.16)", border: `1px solid ${BRANCH_COLOR}`, color: BRANCH_COLOR }}>
          Now click the card this line goes to · Esc to drop it
        </p>
      )}
      {editable && (
        <p data-ui="hint" className="absolute right-3 bottom-3 text-[11px] px-2 py-1 rounded-lg"
          style={{ background: "var(--card)", border: "1px solid var(--border)", color: "var(--muted)" }}>
          Click a dot on a card, then click the card it goes to · or drag between them · double-click the board for a new card
        </p>
      )}
    </div>
  );
}
