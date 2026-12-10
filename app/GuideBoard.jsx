"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Hand, MousePointer2 } from "lucide-react";
import {
  ARROW_H, ARROW_W, CARD_MIN_H, CARD_W, GRID, boardBounds, cardHeight, routeLine,
} from "./lib/guide-board";
import { BRANCH_COLOR } from "./BranchConnector";

/* A guide drawn as a board.

   Cards sit where they are put, lines are drawn from one to another, and the
   whole thing pans and zooms. The same piece draws the public link, with
   everything that changes anything turned off.

   Everything on the board is placed in board coordinates inside one layer that
   is panned and scaled as a whole, so a card never has to know about the zoom,
   and the lines are plain rectangles rather than drawings that would have to be
   kept in step with it.

   What the pointer does, as on any board of this kind: drag a card to move it,
   drag the empty board to gather up everything the box touches, hold space (or
   the middle button) to push the board about, and pull a line out of the dot on
   a card's edge. The wheel scrolls, and with ctrl or cmd it zooms. */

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
const PICKED = "#E0A93C";         // what a picked card or line wears
const snap = (n) => Math.round(n / GRID) * GRID;
const key = (line) => `${line.from}>${line.to}`;
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export default function GuideBoard({
  steps,
  lines = [],
  editable = false,
  renderCard,
  onMoveMany,
  onConnect,
  onDelete,
  onUndo,
  onAddAt,
  onLabel,
  height = 620,
}) {
  const frame = useRef(null);
  const [view, setView] = useState({ x: 40, y: 40, z: 1 });
  const [moving, setMoving] = useState(null);     // { by: {dx,dy}, ids: [] }
  const [wire, setWire] = useState(null);         // the line being pulled
  const [box, setBox] = useState(null);           // the gathering box
  const [picked, setPicked] = useState({ cards: [], lines: [] });
  const [undoable, setUndoable] = useState(0);    // a delete that can still be taken back
  const [naming, setNaming] = useState(null);     // the route being named: { from, to, text }
  /* The hand: with it up, dragging anywhere pushes the whole board about
     rather than moving a card or gathering a box. Space does the same while
     it is held, and a board that cannot be changed is always in hand. */
  const [hand, setHand] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [grabbing, setGrabbing] = useState(false);
  const pushing = hand || spaceHeld || !editable;

  /* How tall each card actually turned out, measured from the card on the
     screen rather than reckoned from what it holds. A title that wraps onto
     another line, or a picture that has just finished loading, changes a
     card's height; everything drawn against a card edge - its lines, its dots,
     the box that catches a click - is drawn against this, so nothing is ever
     left hanging off a card that has grown. */
  const [sizes, setSizes] = useState({});
  const measured = useRef({});
  const watcher = useRef(null);
  const watched = useRef(new Set());

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver((entries) => {
      let moved = false;
      for (const entry of entries) {
        const id = entry.target.getAttribute("data-card");
        const h = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.target.offsetHeight);
        if (!id || !h) continue;
        if (measured.current[id] !== h) { measured.current[id] = h; moved = true; }
      }
      if (moved) setSizes({ ...measured.current });
    });
    watcher.current = observer;
    for (const el of watched.current) observer.observe(el);
    return () => { observer.disconnect(); watcher.current = null; };
  }, []);

  /* Cards that have left the board stop being watched and stop being measured,
     so neither the list nor the sizes grow for ever. */
  useEffect(() => {
    for (const el of [...watched.current]) {
      if (el.isConnected) continue;
      watcher.current?.unobserve(el);
      watched.current.delete(el);
    }
    const here = new Set(steps.map((s) => s.id));
    const stale = Object.keys(measured.current).filter((id) => !here.has(id));
    if (!stale.length) return;
    stale.forEach((id) => { delete measured.current[id]; });
    setSizes({ ...measured.current });
  }, [steps]);

  const watch = useCallback((el) => {
    if (!el || watched.current.has(el)) return;
    watched.current.add(el);
    watcher.current?.observe(el);
  }, []);

  /* A card's height: what it measured, or what it is reckoned to be until the
     first measurement comes back. */
  const tall = useCallback((step) => sizes[step?.id] || cardHeight(step), [sizes]);

  const byId = new Map(steps.map((s) => [s.id, s]));
  const chosenCards = new Set(picked.cards);
  const chosenLines = new Set(picked.lines.map(key));

  /* Where a card is being drawn, which is where it was unless it is one of the
     ones currently being dragged. */
  const place = (step) => {
    if (moving && moving.ids.includes(step.id)) {
      return { ...step, x: (Number(step.x) || 0) + moving.by.dx, y: (Number(step.y) || 0) + moving.by.dy };
    }
    return step;
  };
  const placed = steps.map(place);
  const bounds = boardBounds(placed, sizes);

  /* The card a point on the board is inside, the last one drawn winning. */
  const cardAt = useCallback((at) => {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const step = steps[i];
      const x = Number(step.x) || 0;
      const y = Number(step.y) || 0;
      if (at.x >= x && at.x <= x + CARD_W && at.y >= y && at.y <= y + (sizes[step.id] || cardHeight(step))) return step;
    }
    return null;
  }, [steps, sizes]);

  /* Board coordinates from a pointer, so everything lands where the pointer
     actually is, whatever the zoom. */
  const atPointer = useCallback((event) => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (event.clientX - rect.left - view.x) / view.z,
      y: (event.clientY - rect.top - view.y) / view.z,
    };
  }, [view]);

  /* One drag at a time, whatever kind: moving cards, pulling a line, gathering
     a box, or pushing the board about. Held in a ref rather than in state, and
     listened for from the moment the board is drawn, so letting go is never
     missed because React had not caught up with the press yet. */
  const gesture = useRef(null);

  /* A line waiting for its second card. Pressing a dot and letting go without
     dragging leaves the line hanging on the pointer; the next card clicked
     finishes it. Escape, or a click on the board, drops it. */
  const armed = useRef(null);
  const [arming, setArming] = useState(null);

  const latest = useRef({});
  latest.current = { atPointer, cardAt, onMoveMany, onConnect, onDelete, steps, lines, picked, editable, sizes };

  const letGo = useCallback(() => { armed.current = null; setArming(null); setWire(null); }, []);

  const finish = useCallback((to) => {
    const hanging = armed.current;
    armed.current = null;
    setArming(null);
    setWire(null);
    if (hanging && to && to !== hanging.from) latest.current.onConnect?.(hanging.from, to);
  }, []);

  /* Everything the gathering box touches: a card it overlaps, and a line any
     run of which it crosses. */
  const gather = useCallback((rect) => {
    const { steps: all, lines: joins, sizes: high } = latest.current;
    const spots = new Map(all.map((s) => [s.id, s]));
    const cards = all
      .filter((s) => overlaps(rect, { x: Number(s.x) || 0, y: Number(s.y) || 0, w: CARD_W, h: high[s.id] || cardHeight(s) }))
      .map((s) => s.id);
    const hit = (joins || []).filter((line) => {
      const from = spots.get(line.from);
      const to = spots.get(line.to);
      if (!from || !to) return false;
      return routeLine(from, to, high).bars.some((bar) => overlaps(rect, { x: bar.x, y: bar.y, w: bar.w, h: bar.h }));
    });
    setPicked({ cards, lines: hit.map(({ from, to }) => ({ from, to })) });
  }, []);

  const removeChosen = useCallback(() => {
    const { picked: now, onDelete: drop } = latest.current;
    if (!now.cards.length && !now.lines.length) return;
    drop?.(now.cards, now.lines);
    setPicked({ cards: [], lines: [] });
    setUndoable(Date.now());
  }, []);

  useEffect(() => {
    if (!undoable) return undefined;
    const t = setTimeout(() => setUndoable(0), 9000);
    return () => clearTimeout(t);
  }, [undoable]);

  const held = useRef({ space: false });

  useEffect(() => {
    const move = (event) => {
      const g = gesture.current;
      if (!g) {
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
      g.moved = g.moved || Math.abs(event.clientX - g.sx) + Math.abs(event.clientY - g.sy) > 4;
      if (g.kind === "move") {
        g.by = { dx: snap(at.x - g.from.x), dy: snap(at.y - g.from.y) };
        setMoving({ ids: g.ids, by: g.by });
      } else if (g.kind === "box") {
        g.rect = { x: Math.min(g.at.x, at.x), y: Math.min(g.at.y, at.y), w: Math.abs(at.x - g.at.x), h: Math.abs(at.y - g.at.y) };
        setBox(g.rect);
        gather(g.rect);
      } else {
        setWire({ from: g.from, edge: g.edge, x: at.x, y: at.y });
      }
    };

    const up = (event) => {
      const g = gesture.current;
      gesture.current = null;
      if (!g || g.kind === "pan") { setGrabbing(false); return; }
      if (g.kind === "box") { setBox(null); return; }
      if (g.kind === "move") {
        setMoving(null);
        if (!g.moved) {
          /* A press that did not move is a click: it picks the card out. */
          setPicked((was) => (g.add
            ? { ...was, cards: was.cards.includes(g.id) ? was.cards.filter((x) => x !== g.id) : [...was.cards, g.id] }
            : { cards: [g.id], lines: [] }));
          return;
        }
        if (g.by && (g.by.dx || g.by.dy)) {
          const spots = new Map(latest.current.steps.map((s) => [s.id, s]));
          latest.current.onMoveMany?.(g.ids.map((id) => ({
            id,
            x: (Number(spots.get(id)?.x) || 0) + g.by.dx,
            y: (Number(spots.get(id)?.y) || 0) + g.by.dy,
          })));
        }
        return;
      }
      /* A line let go of: on a card it is made, anywhere else it stays on the
         pointer so the next card clicked finishes it. */
      const under = document.elementFromPoint(event.clientX, event.clientY);
      const to = latest.current.cardAt(latest.current.atPointer(event))?.id
        || under?.closest("[data-card]")?.getAttribute("data-card")
        || null;
      if (to && to !== g.from) { setWire(null); latest.current.onConnect?.(g.from, to); return; }
      armed.current = { from: g.from, edge: g.edge };
      setArming({ from: g.from });
    };

    const down = (event) => { if (event.key === " ") held.current.space = true; };
    const typing = () => {
      const el = document.activeElement;
      return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    };
    const keys = (event) => {
      if (event.key === " ") { held.current.space = true; setSpaceHeld(true); }
      if (event.key === "Escape") { letGo(); setNaming(null); setPicked({ cards: [], lines: [] }); return; }
      if (!latest.current.editable || typing()) return;
      /* H puts the hand up and V takes it down, the way every board of this
         kind works. */
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        const pressed = event.key.toLowerCase();
        if (pressed === "h") { setHand(true); return; }
        if (pressed === "v") { setHand(false); return; }
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        const now = latest.current.picked;
        if (!now.cards.length && !now.lines.length) return;
        event.preventDefault();
        removeChosen();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        setPicked({ cards: latest.current.steps.map((s) => s.id), lines: latest.current.lines.map(({ from, to }) => ({ from, to })) });
      }
    };
    const lift = (event) => { if (event.key === " ") { held.current.space = false; setSpaceHeld(false); } };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", keys);
    window.addEventListener("keyup", lift);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", keys);
      window.removeEventListener("keyup", lift);
      held.current.space = false;
      void down;
    };
  }, [gather, letGo, removeChosen]);

  /* The wheel scrolls the board, and zooms about the pointer with ctrl or cmd,
     which is how a trackpad pinch arrives. */
  const onWheel = (event) => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    touched.current = true;
    if (event.ctrlKey || event.metaKey) {
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setView((v) => {
        const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z * (event.deltaY < 0 ? 1.08 : 1 / 1.08)));
        return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
      });
      return;
    }
    setView((v) => ({ ...v, x: v.x - (event.shiftKey ? event.deltaY : event.deltaX), y: v.y - (event.shiftKey ? 0 : event.deltaY) }));
  };

  const zoomBy = (factor) => { touched.current = true; return setView((v) => {
    const rect = frame.current?.getBoundingClientRect();
    const px = (rect?.width || 0) / 2;
    const py = (rect?.height || 0) / 2;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z * factor));
    return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
  }); };

  /* Everything in view at once, which is how the board is opened and what the
     "fit" button goes back to. */
  const fit = useCallback(() => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect || !steps.length) return;
    if (rect.width < 80 || rect.height < 80) return;
    touched.current = false;
    const z = Math.max(MIN_ZOOM, Math.min(1, Math.min((rect.width - 80) / bounds.width, (rect.height - 80) / bounds.height)));
    setView({ z, x: Math.max(20, (rect.width - bounds.width * z) / 2), y: 30 });
  }, [steps.length, bounds.width, bounds.height]);

  /* The board fits itself when it opens, and again when the space it has
     changes, until the view is moved by hand. */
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
    const watch = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      const start = !last;
      if (last && last.w === w && last.h === h) return;
      last = { w, h };
      if (!start && !touched.current) fitRef.current();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const drawn = [];
  for (const line of lines) {
    const from = byId.get(line.from);
    const to = byId.get(line.to);
    if (!from || !to) continue;
    drawn.push({ line, route: routeLine(place(from), place(to), sizes) });
  }

  const count = picked.cards.length + picked.lines.length;

  return (
    <div className="relative rounded-2xl overflow-hidden"
      onDragStart={(event) => event.preventDefault()}
      style={{
        height, minHeight: 440, border: "1px solid var(--border)", background: "var(--col)",
        userSelect: "none", WebkitUserSelect: "none",
      }}>
      <div ref={frame} className="absolute inset-0"
        style={{ touchAction: "none", cursor: pushing ? (grabbing ? "grabbing" : "grab") : "default" }}
        onWheel={onWheel}
        onPointerDown={(event) => {
          /* With the hand up, a press anywhere pushes the board, cards
             included. Otherwise a press on a card belongs to the card. */
          if (!pushing && event.target.closest("[data-card]")) return;
          if (armed.current) { letGo(); return; }
          if (event.target.closest("[data-ui]")) return;
          /* The hand, space held, or the middle button pushes the board
             about. Plain dragging gathers up whatever the box touches. */
          if (pushing || event.button === 1) {
            touched.current = true;
            setGrabbing(true);
            gesture.current = { kind: "pan", sx: event.clientX, sy: event.clientY, vx: view.x, vy: view.y };
            return;
          }
          if (event.button !== 0) return;
          const at = atPointer(event);
          gesture.current = { kind: "box", at, sx: event.clientX, sy: event.clientY };
          if (!event.shiftKey) setPicked({ cards: [], lines: [] });
        }}
        onDoubleClick={(event) => {
          if (!editable || event.target.closest("[data-card],[data-ui]")) return;
          const at = atPointer(event);
          onAddAt?.(snap(at.x - CARD_W / 2), snap(at.y - 40));
        }}>

        <div style={{
          position: "absolute", left: 0, top: 0, transformOrigin: "0 0",
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
        }}>
          {/* the lines, under the cards so a card is never cut across */}
          {drawn.map(({ line, route }) => {
            const on = chosenLines.has(key(line));
            const colour = on ? "#E5536E" : BRANCH_COLOR;
            return (
              <div key={key(line)} data-ui="line">
                {route.bars.map((bar, i) => {
                  /* Room to catch a click is added across the line, never
                     along it, so a run still ends exactly where it meets the
                     next one and no corner carries a stub past the turn. */
                  const upright = bar.h >= bar.w;
                  const padX = editable && upright ? 3 : 0;
                  const padY = editable && !upright ? 3 : 0;
                  return (
                  <span key={i}
                    title={editable && !pushing ? "Click to pick this route, double-click to name it" : undefined}
                    onDoubleClick={() => editable && !pushing && setNaming({ from: line.from, to: line.to, text: line.label || "" })}
                    onPointerDown={(event) => {
                    if (!editable || pushing) return;
                    event.stopPropagation();
                    setPicked((was) => (event.shiftKey
                      ? { ...was, lines: chosenLines.has(key(line)) ? was.lines.filter((l) => key(l) !== key(line)) : [...was.lines, { from: line.from, to: line.to }] }
                      : { cards: [], lines: [{ from: line.from, to: line.to }] }));
                  }}
                    style={{
                      position: "absolute", left: bar.x - padX, top: bar.y - padY,
                      width: bar.w + padX * 2, height: bar.h + padY * 2,
                      cursor: editable ? "pointer" : "default",
                      /* The bar itself is two pixels; the rest is room to hit it. */
                      background: `linear-gradient(${upright ? "90deg" : "180deg"}, transparent calc(50% - 1px), ${colour} calc(50% - 1px), ${colour} calc(50% + 1px), transparent calc(50% + 1px))`,
                    }} />
                  );
                })}
                {/* One solid head, its tip on the card's edge. Drawn from the
                    element's own borders rather than a picture, so nothing has
                    to load for an arrow to appear. */}
                <span aria-hidden="true" style={{
                  position: "absolute", left: route.arrow.x - ARROW_W / 2, top: route.arrow.y - ARROW_H,
                  width: 0, height: 0, pointerEvents: "none",
                  borderLeft: `${ARROW_W / 2}px solid transparent`,
                  borderRight: `${ARROW_W / 2}px solid transparent`,
                  borderTop: `${ARROW_H}px solid ${colour}`,
                }} />

                {/* What the route is called, sitting on the line itself, the
                    way the Yes and the No sit on a flowchart's arrows. A
                    double-click anywhere on the line opens it for typing. */}
                {line.label ? (
                  <span onDoubleClick={() => editable && setNaming({ from: line.from, to: line.to, text: line.label })}
                    style={{
                      position: "absolute", left: route.at.x, top: route.at.y,
                      transform: "translate(-50%, -50%)", maxWidth: 150,
                      padding: "1px 7px", borderRadius: 999, whiteSpace: "nowrap",
                      overflow: "hidden", textOverflow: "ellipsis",
                      fontSize: 11, fontWeight: 700, lineHeight: "17px",
                      background: "var(--col)", border: `1px solid ${colour}`, color: colour,
                      cursor: editable ? "pointer" : "default",
                    }}>{line.label}</span>
                ) : null}
              </div>
            );
          })}

          {/* the line being pulled right now */}
          {wire && (() => {
            const from = byId.get(wire.from);
            if (!from) return null;
            const edge = wire.edge || { dx: CARD_W / 2, dy: tall(from) };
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

          {/* the gathering box */}
          {box && (
            <span aria-hidden="true" style={{
              position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h,
              border: `1px solid ${PICKED}`, background: "rgba(224,169,60,.10)", pointerEvents: "none",
            }} />
          )}

          {/* the cards */}
          {placed.map((step) => (
            <div key={step.id} data-card={step.id} ref={watch} draggable={false}
              style={{
                position: "absolute", left: Number(step.x) || 0, top: Number(step.y) || 0,
                width: CARD_W, minHeight: CARD_MIN_H,
                cursor: pushing ? (grabbing ? "grabbing" : "grab") : (editable ? "grab" : "default"),
                zIndex: moving?.ids.includes(step.id) ? 3 : 1,
              }}
              onPointerDown={(event) => {
                /* With the hand up the press belongs to the board, so this
                   lets it through rather than moving the card. */
                if (pushing || !editable || event.button !== 0) return;
                if (event.target.closest("button,a,input,textarea,select,[data-handle]")) return;
                event.preventDefault();
                if (armed.current) { event.stopPropagation(); finish(step.id); return; }
                const at = atPointer(event);
                /* Alt draws a line from anywhere on the card; shift is for
                   gathering cards up, as it is everywhere else. */
                if (event.altKey) {
                  const edge = { dx: CARD_W / 2, dy: tall(step) };
                  gesture.current = { kind: "wire", from: step.id, edge, sx: event.clientX, sy: event.clientY };
                  setWire({ from: step.id, edge, x: at.x, y: at.y });
                  return;
                }
                /* A card already picked out drags the whole gathering with it;
                   any other card becomes the gathering. */
                /* Shift adds to what is picked out, as it does everywhere
                   else. A plain press on a card that is not picked makes it
                   the pick; a press on one that is drags the whole gathering.
                   With shift the pick is left to the release, which toggles
                   it, so pressing does not add and releasing take away. */
                const add = event.shiftKey || event.metaKey || event.ctrlKey;
                const already = chosenCards.has(step.id);
                const ids = already ? picked.cards : (add ? [...picked.cards, step.id] : [step.id]);
                if (!already && !add) setPicked({ cards: [step.id], lines: [] });
                gesture.current = {
                  kind: "move", id: step.id, ids, from: at, by: { dx: 0, dy: 0 },
                  sx: event.clientX, sy: event.clientY, add: event.shiftKey || event.metaKey || event.ctrlKey,
                };
                setMoving({ ids, by: { dx: 0, dy: 0 } });
              }}>
              {/* The card is as tall as what it holds: a title wraps rather
                  than being cut, and a picture keeps its own proportions. The
                  card is measured as it is drawn, so its lines and its dots
                  follow it. */}
              {renderCard(step)}
              {chosenCards.has(step.id) && (
                <span aria-hidden="true" style={{
                  position: "absolute", inset: -3, borderRadius: 19,
                  border: `2px solid ${PICKED}`, pointerEvents: "none",
                }} />
              )}
              {editable && (
                <>
                  {HANDLES.map((side) => (
                    <span key={side.name} data-handle={side.name} className="tp-handle"
                      title="Drag onto another card, or click it then click that card"
                      onPointerDown={(event) => {
                        if (pushing) return;      // the hand moves the board instead
                        event.stopPropagation();
                        event.preventDefault();
                        if (armed.current) { finish(step.id); return; }
                        const at = atPointer(event);
                        const edge = side.from(tall(step));
                        gesture.current = { kind: "wire", from: step.id, edge, sx: event.clientX, sy: event.clientY };
                        setWire({ from: step.id, edge, x: at.x, y: at.y });
                      }}
                      style={{
                        position: "absolute", width: GRAB, height: GRAB, cursor: "crosshair",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        transform: `scale(${1 / view.z})`, transformOrigin: "center",
                        ...side.at(tall(step)),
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

      {/* what is picked out, and what can be done with it */}
      {editable && count > 0 && !naming && (
        <div data-ui="picked" className="absolute left-1/2 top-3 -translate-x-1/2 flex items-center gap-2 rounded-full pl-3.5 pr-1.5 py-1.5"
          style={{ background: "var(--card)", border: `1px solid ${PICKED}` }}>
          <span className="text-[11.5px] font-semibold" style={{ color: PICKED }}>
            {picked.cards.length ? `${picked.cards.length} card${picked.cards.length === 1 ? "" : "s"}` : ""}
            {picked.cards.length && picked.lines.length ? " and " : ""}
            {picked.lines.length ? `${picked.lines.length} line${picked.lines.length === 1 ? "" : "s"}` : ""}
          </span>
          {picked.lines.length === 1 && !picked.cards.length && (
            <button onClick={() => {
              const one = picked.lines[0];
              const found = lines.find((l) => l.from === one.from && l.to === one.to);
              setNaming({ from: one.from, to: one.to, text: found?.label || "" });
            }} className="tp-ib rounded-full px-2.5 py-1 text-[11.5px] font-semibold"
              style={{ color: "var(--text-2)" }}>Name it</button>
          )}
          <button onClick={removeChosen} className="tp-ib rounded-full px-2.5 py-1 text-[11.5px] font-semibold"
            style={{ color: "#E5536E" }}>Delete</button>
        </div>
      )}

      {/* naming a route: what the arrow is called, Yes or No or anything else */}
      {editable && naming && (
        <form data-ui="naming" onSubmit={(event) => {
          event.preventDefault();
          onLabel?.(naming.from, naming.to, naming.text.trim());
          setNaming(null);
        }}
          className="absolute left-1/2 top-3 -translate-x-1/2 flex items-center gap-2 rounded-full pl-3.5 pr-1.5 py-1.5"
          style={{ background: "var(--card)", border: `1px solid ${BRANCH_COLOR}` }}>
          <span className="text-[11.5px] font-semibold" style={{ color: BRANCH_COLOR }}>Name this route</span>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <input autoFocus value={naming.text} maxLength={40}
            onChange={(event) => setNaming((was) => ({ ...was, text: event.target.value }))}
            placeholder="Yes, No, Approved…"
            className="rounded-full px-2.5 py-1 text-[11.5px] outline-none"
            style={{ background: "var(--col)", border: "1px solid var(--border)", color: "var(--text)", width: 150 }} />
          <button type="submit" className="tp-ib rounded-full px-2.5 py-1 text-[11.5px] font-semibold"
            style={{ color: BRANCH_COLOR }}>Save</button>
          <button type="button" onClick={() => { onLabel?.(naming.from, naming.to, ""); setNaming(null); }}
            className="tp-ib rounded-full px-2 py-1 text-[11.5px]" style={{ color: "var(--muted)" }}>Clear</button>
        </form>
      )}

      {editable && arming && (
        <p data-ui="arming" className="absolute left-1/2 top-3 -translate-x-1/2 text-[11.5px] font-semibold px-3 py-1.5 rounded-full"
          style={{ background: "rgba(224,169,60,.16)", border: `1px solid ${BRANCH_COLOR}`, color: BRANCH_COLOR }}>
          Now click the card this line goes to · Esc to drop it
        </p>
      )}

      {editable && undoable > 0 && (
        <div data-ui="undo" className="absolute left-1/2 bottom-3 -translate-x-1/2 flex items-center gap-2 rounded-full pl-3.5 pr-1.5 py-1.5"
          style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
          <span className="text-[11.5px]" style={{ color: "var(--text-2)" }}>Deleted</span>
          <button onClick={() => { onUndo?.(); setUndoable(0); }} className="tp-ib rounded-full px-2.5 py-1 text-[11.5px] font-semibold"
            style={{ color: BRANCH_COLOR }}>Undo</button>
        </div>
      )}

      <div data-ui="tools" className="absolute left-3 bottom-3 flex items-center gap-1 rounded-xl px-1.5 py-1"
        style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
        {/* the hand: drag anywhere to push the whole board about */}
        {editable && (
          <>
            <button onClick={() => setHand(false)} title="Pick things (V)" aria-label="Pick things"
              aria-pressed={!hand} className="tp-ib h-7 w-7 rounded-lg flex items-center justify-center"
              style={hand
                ? { color: "var(--text-2)" }
                : { color: BRANCH_COLOR, background: "rgba(224,169,60,.16)" }}>
              <MousePointer2 size={14} />
            </button>
            <button onClick={() => setHand(true)} title="Move the board (H), or hold space" aria-label="Move the board"
              aria-pressed={hand} className="tp-ib h-7 w-7 rounded-lg flex items-center justify-center"
              style={hand
                ? { color: BRANCH_COLOR, background: "rgba(224,169,60,.16)" }
                : { color: "var(--text-2)" }}>
              <Hand size={14} />
            </button>
            <span aria-hidden="true" className="mx-0.5" style={{ width: 1, height: 18, background: "var(--border)" }} />
          </>
        )}
        <button onClick={() => zoomBy(1 / 1.2)} className="tp-ib h-7 w-7 rounded-lg text-sm" style={{ color: "var(--text-2)" }}>−</button>
        <span className="text-[11px] tabular-nums px-1" style={{ color: "var(--muted)" }}>{Math.round(view.z * 100)}%</span>
        <button onClick={() => zoomBy(1.2)} className="tp-ib h-7 w-7 rounded-lg text-sm" style={{ color: "var(--text-2)" }}>+</button>
        <button onClick={fit} className="tp-ib h-7 rounded-lg px-2 text-[11px] font-medium" style={{ color: "var(--text-2)" }}>Fit</button>
      </div>

      {editable && !count && !arming && (
        <p data-ui="hint" className="absolute right-3 bottom-3 text-[11px] px-2 py-1 rounded-lg"
          style={{ background: "var(--card)", border: "1px solid var(--border)", color: "var(--muted)" }}>
          {hand
            ? "Drag anywhere to move the board · V, or the arrow button, to pick things again"
            : "Drag a dot onto another card to connect · double-click a line to name it · drag the board to gather · backspace deletes · H or space to move the board"}
        </p>
      )}
    </div>
  );
}
