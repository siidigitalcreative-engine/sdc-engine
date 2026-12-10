"use client";

import PageAccess from "../PageAccess";

import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus, X, Search, Trash2, Pencil, GripVertical, ChevronDown, ChevronRight, ChevronLeft,
  Link2, Clock, Check, AlertCircle, Puzzle, Play, Pause, Square, Archive, RotateCcw,
  BookOpen, Minus, Settings, Lock, Unlock, Users, Image as ImageIcon, Send, Split, Unlink } from "lucide-react";
import { bandRoute, laneName, rowsOf, scheduleItems, stagesOf, upcomingHolidays } from "../lib/work-calendar";
import { itemsFromGraph, linksFromItems, livingLinks } from "../lib/flow-graph";
import GuideBoard from "../GuideBoard";
import { CARD_W, PIC_MAX_H, allPlaced, guessHeight, placeCards } from "../lib/guide-board";
import { normalizeTools, toolIcon, toolNameFrom, withScheme } from "../lib/tool-links";
import { upload as uploadToBlob } from "@vercel/blob/client";
import { useLarkSend } from "../LarkSend";
import BranchConnector, { BRANCH_COLOR, BRANCH_H } from "../BranchConnector";
import StepMarker from "../StepMarker";

const ACCENT = "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)";
const ON_ACCENT = "var(--on-accent)";

const PRI = {
  low: { name: "Low", color: "#3FA37A", soft: "rgba(63,163,122,0.14)" },
  medium: { name: "Medium", color: "#E0A93C", soft: "rgba(224,169,60,0.16)" },
  high: { name: "High", color: "#E5536E", soft: "rgba(229,83,110,0.14)" },
};
const PRIORITIES = ["low", "medium", "high"];
const UNITS = [
  { id: "m", name: "minutes" }, { id: "h", name: "hours" },
  { id: "d", name: "days" }, { id: "w", name: "weeks" },
];
const UNIT_SHORT = { m: "min", h: "hr", d: "day", w: "week" };
const UNIT_ONE = { m: "minute", h: "hour", d: "day", w: "week" };

/* The dropdown reads "day" for one and "days" for anything else. With a range
   the high figure decides, since that is the number the unit follows. */
const unitLabel = (unitId, duration) => {
  const count = Number(duration?.max) > Number(duration?.value)
    ? Number(duration.max) : Number(duration?.value);
  const one = UNIT_ONE[unitId] || unitId;
  return count === 1 ? one : `${one}s`;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FALLBACK_STATUS = { id: "todo", name: "To Do", color: "#8E8A96", soft: "#ECEBEE" };

/* The space between one row and the next, both sideways and top to bottom.
   The line under a step's number reaches exactly this far past its own row, so
   it meets the next number instead of stopping short of it. */
const ROW_GAP = 18;

/* A guide's decision colour, shared by the diamond marker, the card and the
   connector that fans out below it, so the three read as one thing. */

const field = { background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)" };
const panel = { background: "var(--card)", border: "1px solid var(--border)" };

const newId = (p) => `${p}-${Math.random().toString(36).slice(2, 10)}`;
const fmtDuration = (d) => {
  if (!d || !d.value) return "No duration";
  const unit = UNIT_SHORT[d.unit] || "day";
  // a range reads "1–2 days", a single estimate "2 days"
  const high = Number(d.max) || 0;
  if (high > d.value) return `${d.value}–${high} ${unit}${high === 1 ? "" : "s"}`;
  return `${d.value} ${unit}${d.value === 1 ? "" : "s"}`;
};
const fmtTime = (d) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const fmtDay = (ts) => {
  const d = new Date(ts);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date().getFullYear() ? base : `${base} ${d.getFullYear()}`;
};
const fmtElapsed = (ms) => {
  const m = Math.floor(ms / 6e4); const h = Math.floor(m / 60); const d = Math.floor(h / 24);
  if (d) return `${d}d ${h % 24}h ${m % 60}m`;
  if (h) return `${h}h ${m % 60}m`;
  return `${m}m ${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}s`;
};
const runState = (f) => (!f || !f.startedAt ? "idle" : f.pausedAt ? "paused" : "running");
const elapsedOf = (f) => (!f?.startedAt ? 0 : Math.max(0, (f.pausedAt || Date.now()) - f.startedAt - (f.pausedMs || 0)));
const stepsOf = (f) => (f?.items || []).filter((i) => i.kind === "step");

async function readError(response, fallback) {
  // Keep the status code: a crashed route returns HTML, and without this the
  // page would show the same generic line for every possible cause.
  try {
    const body = await response.json();
    if (body?.error) return body.error;
  } catch { /* not JSON — fall through */ }
  return `${fallback} (HTTP ${response.status})`;
}

/* ---------------------------------- bits ---------------------------------- */

function Chip({ color, soft, outline, children, title }) {
  const style = outline
    ? { background: "transparent", border: "1px solid var(--border)", color: "var(--text-2)" }
    : { background: soft || "var(--col)", color: color || "var(--text-2)" };
  return (
    <span title={title} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap tp-clip" style={style}>
      {children}
    </span>
  );
}

/* A tool the step is done in: the site's own icon and its name, opening the
   site when clicked. A site with no icon falls back to its first letter rather
   than leaving a gap. */
function ToolChip({ tool, size = 15 }) {
  const [broken, setBroken] = useState(false);
  const icon = toolIcon(tool.url, 64);
  return (
    <a href={tool.url} target="_blank" rel="noopener noreferrer" title={tool.url}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-1.5 rounded-full pl-1 pr-2.5 py-1 text-xs font-medium whitespace-nowrap tp-clip"
      style={{ background: "var(--col)", color: "var(--text-2)" }}>
      {icon && !broken ? (
        <img src={icon} alt="" width={size} height={size} onError={() => setBroken(true)}
          style={{ width: size, height: size, borderRadius: 4, display: "block" }} />
      ) : (
        <span className="flex items-center justify-center rounded font-bold"
          style={{ width: size, height: size, fontSize: size * 0.6, background: "var(--grid)", color: "var(--muted)" }}>
          {(tool.name || "?").charAt(0).toUpperCase()}
        </span>
      )}
      {tool.name}
    </a>
  );
}

/* Add a tool by pasting its address. The name fills itself in from the site
   and stays editable, since an address is not always what people call it. */
/* `live` off means the name and address commit when the field is left rather
   than on every keystroke, which is what the Plugs page needs: a change there
   saves the whole library. */
function ToolsEditor({ tools, onChange, disabled, compact, live = true }) {
  const [draft, setDraft] = useState("");
  const list = tools || [];

  const add = () => {
    const url = withScheme(draft);
    if (!url) return;
    onChange(normalizeTools([...list, { url, name: toolNameFrom(url) }]));
    setDraft("");
  };
  const setAt = (i, patch) => onChange(list.map((t, k) => (k === i ? { ...t, ...patch } : t)));

  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      {list.map((tool, i) => (
        <div key={`${tool.url}-${i}`} className="flex items-center gap-2">
          <ToolChip tool={tool} />
          <input {...(live ? { value: tool.name, onChange: (e) => setAt(i, { name: e.target.value }) }
            : { defaultValue: tool.name, onBlur: (e) => setAt(i, { name: e.target.value }) })}
            disabled={disabled} placeholder="Name" className="w-28 rounded-lg px-2.5 py-1.5 text-xs outline-none" style={field} />
          <input {...(live ? { value: tool.url, onChange: (e) => setAt(i, { url: e.target.value }) } : { defaultValue: tool.url })}
            onBlur={(e) => setAt(i, { url: withScheme(e.target.value) })}
            disabled={disabled} placeholder="https://" className="flex-1 min-w-0 rounded-lg px-2.5 py-1.5 text-xs outline-none" style={field} />
          {!disabled && (
            <button type="button" onClick={() => onChange(list.filter((_, k) => k !== i))}
              className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg shrink-0" style={{ color: "#E5536E" }}><X size={14} /></button>
          )}
        </div>
      ))}
      {!disabled && (
        <div className="flex gap-2">
          <input value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
            onPaste={(e) => { const text = e.clipboardData.getData("text"); if (text) { e.preventDefault(); setDraft(text.trim()); } }}
            placeholder="Paste a tool link — canva.com, capcut.com"
            className="flex-1 min-w-0 rounded-lg px-3 py-1.5 text-xs outline-none" style={field} />
          <button type="button" onClick={add} className="tp-ib rounded-lg px-3 py-1.5 text-xs font-medium shrink-0" style={field}>Add</button>
        </div>
      )}
    </div>
  );
}

function Avatars({ list, size = 21 }) {
  if (!list?.length) return <span className="text-xs" style={{ color: "var(--muted)" }}>Unassigned</span>;
  return (
    <span className="flex items-center">
      {list.slice(0, 4).map((m, i) => (
        <span key={m.id} title={m.name} className="rounded-full flex items-center justify-center font-semibold shrink-0"
          style={{ width: size, height: size, background: m.c, color: "#fff", fontSize: size * 0.42, border: "2px solid var(--card)", marginLeft: i ? -7 : 0 }}>{m.i}</span>
      ))}
      {list.length > 4 && <span className="text-xs ml-1" style={{ color: "var(--muted)" }}>+{list.length - 4}</span>}
    </span>
  );
}

function Modal({ title, onClose, children, width = "max-w-lg" }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(20,18,26,0.45)" }} onClick={onClose}>
      <div className={`rounded-2xl shadow-2xl w-full ${width} overflow-y-auto`} style={{ background: "var(--card)", maxHeight: "92vh" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 sticky top-0 z-10" style={{ background: "var(--card)", borderBottom: "1px solid var(--border)" }}>
          <h3 className="font-semibold" style={{ color: "var(--text)" }}>{title}</h3>
          <button onClick={onClose} className="tp-ib h-8 w-8 flex items-center justify-center rounded-full" style={{ color: "var(--text-2)" }}><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Confirm({ title, body, action, onClose, onConfirm }) {
  return (
    <Modal title={title} onClose={onClose} width="max-w-md">
      <div className="p-5 space-y-4">
        <p className="text-sm leading-relaxed" style={{ color: "var(--text-2)" }}>{body}</p>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="tp-ib rounded-xl px-4 py-2 text-sm font-medium" style={{ color: "var(--text-2)" }}>Cancel</button>
          <button onClick={onConfirm} className="tp-pill rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: "#E5536E", color: "#fff" }}>{action}</button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------------------------- page ---------------------------------- */

function PlugPlayPageInner() {
  const [meta, setMeta] = useState(null);
  const [flows, setFlows] = useState([]);
  const [libs, setLibs] = useState({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const [view, setView] = useState("list");          // list | flow | templates
  const [listTab, setListTab] = useState("active");  // active | templates | archived | trash
  const [currentId, setCurrentId] = useState(null);
  const [paletteDept, setPaletteDept] = useState("");
  const [tplDept, setTplDept] = useState("");
  const [tplFilter, setTplFilter] = useState("");
  const [typeEdit, setTypeEdit] = useState(false);
  const [newTypeName, setNewTypeName] = useState("");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  const [expanded, setExpanded] = useState({});
  const [statusMenu, setStatusMenu] = useState(null);
  const [subPicker, setSubPicker] = useState(null);
  const [subDrag, setSubDrag] = useState(null);     // { stepId, index } while a subtask is being moved
  const [besideAt, setBesideAt] = useState(null);   // index of the card a drop would sit beside
  const [subDraft, setSubDraft] = useState({});
  const [drag, setDrag] = useState(null);
  const [dropAt, setDropAt] = useState(null);
  const [routeAt, setRouteAt] = useState(null);     // id of the card a drop would branch out of
  const [saveState, setSaveState] = useState("idle");
  const [, setTick] = useState(0);

  /* A section can be folded away, locked behind a PIN, or kept to certain
     departments and people. The folding is this person's own view of the
     board; the other two are settings on the playbook itself. */
  const [collapsed, setCollapsed] = useState({});
  const [pinModal, setPinModal] = useState(null);       // { mode, flowId, sectionId, label }
  const [accessModal, setAccessModal] = useState(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [sectionBusy, setSectionBusy] = useState("");

  const [stepModal, setStepModal] = useState(null);
  const [sectionModal, setSectionModal] = useState(null);
  const [flowModal, setFlowModal] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /* The plug library can be put away on a wide screen too, so a guide's board
     has the whole width to itself. */
  const [plugsOpen, setPlugsOpen] = useState(true);
  const [imgBusy, setImgBusy] = useState("");          // "png" while the board is rendering
  const { openLarkSend, larkPicker } = useLarkSend();

  const canvasRef = useRef(null);
  const flowsEtag = useRef(null);
  /* Counts the changes of our own that have landed. A read started before one
     of them answers with the list as it was, so it is thrown away rather than
     putting a deleted playbook back on screen. */
  const flowsGen = useRef(0);

  /* A playbook is kept in the file of the department it was made in, and shows
     up for every department named on it. Every save says which file it came
     from so it goes back to the right one. */
  const homesRef = useRef({});
  const pendingRef = useRef(null);   // queued save, if any
  const inflightRef = useRef(false); // a save is in the air
  const flow = useMemo(() => flows.find((f) => f.id === currentId) || null, [flows, currentId]);
  const statuses = meta?.statuses?.length ? meta.statuses : [FALLBACK_STATUS];
  const statusById = useMemo(() => Object.fromEntries(statuses.map((s) => [s.id, s])), [statuses]);
  const deptById = useMemo(() => Object.fromEntries((meta?.departments || []).map((d) => [d.id, d])), [meta]);
  const peopleById = useMemo(() => Object.fromEntries((meta?.people || []).map((p) => [p.id, p])), [meta]);
  const firstStatus = statuses[0]?.id || "todo";
  const doneStatus = statuses.find((s) => s.id === "done")?.id || statuses[statuses.length - 1]?.id;
  const schedule = useMemo(() => (flow ? scheduleItems(flow) : {}), [flow]);

  /* ------------------------------- loading -------------------------------- */

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [metaRes, flowRes] = await Promise.all([
          fetch("/api/plugplay/meta", { cache: "no-store" }),
          fetch("/api/plugplay/flows", { cache: "no-store" }),
        ]);
        if (!metaRes.ok) throw new Error(await readError(metaRes, "Unable to load the workspace."));
        if (!flowRes.ok) throw new Error(await readError(flowRes, "Unable to load playbooks."));
        const metaBody = await metaRes.json();
        const flowBody = await flowRes.json();
        if (!alive) return;
        flowsEtag.current = flowRes.headers.get("etag");
        setMeta(metaBody);
        setPaletteDept(metaBody.activeDept);
        setTplDept(metaBody.activeDept);
        setFlows(flowBody.flows || []);
      } catch (e) {
        if (alive) setErr(e.message || "Unable to load Plug & Play.");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  // Kept beside the list so a save never has to go looking for it.
  useEffect(() => {
    homesRef.current = Object.fromEntries(flows.map((f) => [f.id, f.home || ""]));
  }, [flows]);

  /* A link can point straight at one playbook: /plugplay?flow=<id>. That is
     how the SKU hand-off and a Lark message reach the thing they made. Done
     once, as soon as the list has arrived. */
  const openedFromUrl = useRef(false);
  useEffect(() => {
    if (openedFromUrl.current || !flows.length) return;
    openedFromUrl.current = true;
    const wanted = new URLSearchParams(window.location.search).get("flow");
    if (wanted && flows.some((f) => f.id === wanted)) { setCurrentId(wanted); setView("flow"); }
  }, [flows]);

  const loadLibrary = useCallback(async (dept) => {
    if (!dept) return;
    try {
      const res = await fetch(`/api/plugplay/templates?dept=${encodeURIComponent(dept)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res, "Unable to load the plug library."));
      const body = await res.json();
      setLibs((cur) => ({ ...cur, [dept]: { types: body.types || [], templates: body.templates || [], canEdit: !!body.canEdit } }));
    } catch (e) { setErr(e.message || "Unable to load the plug library."); }
  }, []);

  useEffect(() => { if (paletteDept && !libs[paletteDept]) loadLibrary(paletteDept); }, [paletteDept, libs, loadLibrary]);
  useEffect(() => { if (tplDept && !libs[tplDept]) loadLibrary(tplDept); }, [tplDept, libs, loadLibrary]);
  useEffect(() => {
    if (!flow) return;
    [...new Set(flow.items.map((i) => i.dept).filter(Boolean))].filter((d) => !libs[d]).forEach((d) => loadLibrary(d));
  }, [flow, libs, loadLibrary]);

  // Only the elapsed counter needs the clock.
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Playbooks are shared, so pick up other people's changes without a reload.
  // Nothing is held in the browser — this re-reads the department's blob, and
  // the ETag means an unchanged list costs a 304 and no payload.
  const refreshFlows = useCallback(async () => {
    if (pendingRef.current || inflightRef.current) return;   // never overwrite unsaved work
    if (document.visibilityState === "hidden") return;
    const at = flowsGen.current;
    try {
      const res = await fetch("/api/plugplay/flows", {
        cache: "no-store",
        headers: flowsEtag.current ? { "If-None-Match": flowsEtag.current } : undefined,
      });
      if (res.status === 304 || !res.ok) return;
      const body = await res.json();
      if (pendingRef.current || inflightRef.current) return;  // an edit started mid-request
      if (at !== flowsGen.current) return;    // a change of ours landed meanwhile
      flowsEtag.current = res.headers.get("etag");
      setFlows(body.flows || []);
    } catch { /* offline or a blip — the next pass picks it up */ }
  }, []);

  useEffect(() => {
    const every = setInterval(refreshFlows, 20000);
    const onFocus = () => refreshFlows();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      clearInterval(every);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refreshFlows]);

  /* ------------------------------- saving --------------------------------- */

  const pending = pendingRef;
  const timer = useRef(null);
  const inflight = inflightRef;
  const flushRef = useRef(null);

  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    // One save at a time. Two overlapping PATCHes would each answer with the
    // playbook as it was when they left, and the slower reply would undo the
    // newer edit.
    if (inflight.current) {
      if (pending.current) timer.current = setTimeout(() => flushRef.current?.(), 150);
      return;
    }
    const job = pending.current;
    pending.current = null;
    if (!job) return;

    inflight.current = true;
    setSaveState("saving");
    try {
      const res = await fetch("/api/plugplay/flows", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: job.id, home: homesRef.current[job.id] || undefined, data: job.data, event: job.event }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to save the playbook."));
      const body = await res.json();
      flowsEtag.current = res.headers.get("etag");
      // Anything changed while this save was in the air is still only local,
      // so lay it back over the server's copy instead of losing it.
      const later = pending.current && pending.current.id === job.id ? pending.current.data : null;
      flowsGen.current += 1;
      setFlows((body.flows || []).map((f) => (later && f.id === job.id ? { ...f, ...later } : f)));
      setSaveState(pending.current ? "saving" : "saved");
    } catch (e) {
      setSaveState("error");
      setErr(e.message || "Unable to save the playbook.");
    } finally {
      inflight.current = false;
      if (pending.current && !timer.current) timer.current = setTimeout(() => flushRef.current?.(), 150);
    }
  }, []);
  flushRef.current = flush;

  // One log entry per save, so a burst of edits doesn't flood the history.
  const queueSave = useCallback((id, data, event) => {
    if (pending.current && pending.current.id !== id) flush();
    const prev = pending.current?.data || {};
    pending.current = { id, data: { ...prev, ...data }, event: event || pending.current?.event };
    setSaveState("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { flush(); }, 700);
  }, [flush]);

  useEffect(() => {
    const onHide = () => { if (pending.current) flush(); };
    window.addEventListener("beforeunload", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", onHide);
      document.removeEventListener("visibilitychange", onHide);
      if (pending.current) flush();
    };
  }, [flush]);

  const patchFlow = useCallback((id, data, event) => {
    flowsGen.current += 1;
    setFlows((list) => list.map((f) => (f.id === id ? { ...f, ...data } : f)));
    queueSave(id, data, event);
  }, [queueSave]);

  const setItems = useCallback((updater, event) => {
    if (!flow) return;
    const next = typeof updater === "function" ? updater(flow.items) : updater;
    /* A line whose card has gone is no line at all. */
    const lines = flow.lines?.length ? livingLinks(flow.lines, next) : null;
    patchFlow(flow.id, { items: next, ...(lines ? { lines } : {}) }, event);
  }, [flow, patchFlow]);

  /* A guide can be drawn as a flowchart: any card pointing at any card, with
     the rows and columns worked out from those lines. Until the first line is
     drawn by hand it is read in the order its cards are in, exactly as before,
     so nothing changes for a playbook or for a guide nobody has wired up. */
  const wired = !!flow && flow.type === "guide" && !!flow.lines?.length;
  const drawn = useMemo(() => (wired
    ? { ...flow, items: itemsFromGraph(flow.items, flow.lines) }
    : flow), [flow, wired]);

  /* Drawing the first line turns the guide into a flowchart: the shape it has
     now becomes lines, so nothing moves, and the headings it was carrying go,
     since from here on they are worked out from the cards. */
  const connect = useCallback((from, to, event) => {
    if (!flow || !from || !to || from === to) return;
    const had = flow.lines?.length ? flow.lines : linksFromItems(flow.items);
    if (had.some((l) => l.from === from && l.to === to)) return;
    const items = flow.lines?.length ? flow.items : flow.items.filter((x) => x.kind !== "section");
    patchFlow(flow.id, {
      items: items.map((x) => (x.id === from ? { ...x, decision: true } : x)),
      lines: livingLinks([...had, { from, to }], items),
    }, event);
  }, [flow, patchFlow]);

  /* A guide's cards are given places the first time its board is opened, from
     the shape the guide already read as, and those places are saved. Without
     that the layout would be worked out afresh on every change, so adding a
     line would shuffle the whole board under the hand drawing it. */
  const laidOut = useRef("");
  useEffect(() => {
    if (!flow || flow.type !== "guide" || laidOut.current === flow.id) return;
    const steps = flow.items.filter((x) => x.kind === "step");
    if (!steps.length || allPlaced(flow.items)) return;
    laidOut.current = flow.id;
    patchFlow(flow.id, { items: placeCards(flow.items, flow.lines || []) },
      { verb: "laid out the board", subject: "", kind: "edit" });
  }, [flow, patchFlow]);

  /* Moving cards on the board: one, or every card picked out at once. */
  const moveCards = useCallback((moves) => {
    if (!flow || !moves?.length) return;
    const where = new Map(moves.map((m) => [m.id, m]));
    const base = placeCards(flow.items, flow.lines || []);
    patchFlow(flow.id, {
      items: base.map((item) => (where.has(item.id) ? { ...item, x: where.get(item.id).x, y: where.get(item.id).y } : item)),
    }, {
      verb: "moved",
      subject: moves.length === 1 ? (flow.items.find((i) => i.id === moves[0].id)?.title || "") : `${moves.length} cards`,
      kind: "edit",
    });
  }, [flow, patchFlow]);

  /* Deleting what is picked out on the board: cards, lines, or both. What went
     is kept for a moment so it can be put straight back. */
  const binned = useRef(null);
  const deleteFromBoard = useCallback((cardIds, cut) => {
    if (!flow) return;
    const ids = new Set(cardIds || []);
    const gone = (cut || []).map((l) => `${l.from}>${l.to}`);
    const items = flow.items.filter((x) => !ids.has(x.id));
    const lines = (flow.lines || []).filter((l) =>
      !ids.has(l.from) && !ids.has(l.to) && !gone.includes(`${l.from}>${l.to}`));
    binned.current = {
      flowId: flow.id,
      items: flow.items.filter((x) => ids.has(x.id)),
      lines: (flow.lines || []).filter((l) => !lines.some((k) => k.from === l.from && k.to === l.to)),
    };
    const what = [
      ids.size ? `${ids.size} card${ids.size === 1 ? "" : "s"}` : "",
      (cut || []).length ? `${cut.length} line${cut.length === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(" and ");
    patchFlow(flow.id, { items, lines }, { verb: "deleted", subject: what, kind: "edit" });
  }, [flow, patchFlow]);

  const undoDelete = useCallback(() => {
    const back = binned.current;
    if (!flow || !back || back.flowId !== flow.id) return;
    binned.current = null;
    const have = new Set(flow.items.map((x) => x.id));
    patchFlow(flow.id, {
      items: [...flow.items, ...back.items.filter((x) => !have.has(x.id))],
      lines: [...(flow.lines || []), ...back.lines],
    }, { verb: "put back", subject: `${back.items.length} card${back.items.length === 1 ? "" : "s"}`, kind: "edit" });
  }, [flow, patchFlow]);

  /* A new card, where the board was double-clicked or, with nothing said,
     under everything already there. */
  const addCardAt = useCallback((x, y) => {
    if (!flow) return;
    const base = placeCards(flow.items, flow.lines || []);
    let spot = { x, y };
    if (x === null || y === null) {
      const foot = base.filter((i) => i.kind === "step")
        .reduce((low, i) => Math.max(low, (Number(i.y) || 0) + guessHeight(i)), 0);
      spot = { x: 0, y: base.length ? foot + 70 : 0 };
    }
    patchFlow(flow.id, {
      items: [...base, { ...blankStep(meta?.activeDept), title: "New card", x: spot.x, y: spot.y }],
    }, { verb: "added a card", subject: "", kind: "edit" });
    /* blankStep is defined further down and only read when this runs. */
  }, [flow, patchFlow, meta]);

  /* Takes a card off whatever points at it. The card is still there, as a
     card nothing leads to, ready to be dropped onto another one. */
  const unhook = useCallback((to) => {
    if (!flow?.lines?.length) return;
    const lines = flow.lines.filter((l) => l.to !== to);
    const kept = new Set(lines.map((l) => l.from));
    patchFlow(flow.id, {
      lines,
      items: flow.items.map((x) => (x.kind === "step" && x.decision && !kept.has(x.id) ? { ...x, decision: false } : x)),
    }, { verb: "unhooked", subject: flow.items.find((x) => x.id === to)?.title || "", kind: "edit" });
  }, [flow, patchFlow]);

  /* Which cards something points at, so a card can offer to come off it. */
  const hooked = useMemo(() => new Set((flow?.lines || []).map((l) => l.to)), [flow]);

  /* What a route is called: the Yes or the No written on an arrow. Saved on
     the line itself, so it travels with the guide into the picture and the
     public link. An empty name takes the label off again. */
  const labelLine = useCallback((from, to, text) => {
    if (!flow || !from || !to) return;
    const had = flow.lines?.length ? flow.lines : linksFromItems(flow.items);
    if (!had.some((l) => l.from === from && l.to === to)) return;
    const name = String(text || "").trim().slice(0, 40);
    const lines = had.map((l) => (l.from === from && l.to === to
      ? (name ? { ...l, label: name } : { from: l.from, to: l.to })
      : l));
    patchFlow(flow.id, { lines }, {
      verb: name ? "named the route out of" : "took the name off the route out of",
      subject: flow.items.find((x) => x.id === from)?.title || "", kind: "edit",
    });
  }, [flow, patchFlow]);

  const disconnect = useCallback((from, to) => {
    if (!flow?.lines?.length) return;
    const lines = flow.lines.filter((l) => !(l.from === from && l.to === to));
    const leads = lines.filter((l) => l.from === from).length;
    patchFlow(flow.id, {
      lines,
      ...(leads > 1 ? {} : { items: flow.items.map((x) => (x.id === from && leads < 2 ? { ...x, decision: false } : x)) }),
    }, { verb: "took a line out of", subject: flow.items.find((x) => x.id === from)?.title || "", kind: "edit" });
  }, [flow, patchFlow]);

  /* ---------------------------- public link ------------------------------- */

  /* Turning the link on or off, and choosing which board it shows. The folded
     list goes with it, so "as it looks now" keeps the shape of this board. */
  const shareAction = useCallback(async (patch) => {
    if (!currentId) return false;
    setSectionBusy("share");
    setErr("");
    try {
      const res = await fetch("/api/plugplay/flows/share", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          flowId: currentId, home: homesRef.current[currentId] || undefined,
          folded: Object.keys(collapsed).filter((id) => collapsed[id]),
          ...patch,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Unable to change the public link.");
      if (Array.isArray(body.flows)) { flowsGen.current += 1; setFlows(body.flows); flowsEtag.current = null; }
      return true;
    } catch (e) {
      setErr(e.message || "Unable to change the public link.");
      return false;
    } finally {
      setSectionBusy("");
    }
  }, [currentId, collapsed]);

  /* --------------------------- section access ----------------------------- */

  /* Which sections this person keeps folded away. Their own view, kept in this
     browser, so everyone can set the board up the way they like without
     changing it for anyone else. */
  const collapseKey = meta?.me ? `sdc-pb-folded:${meta.me}` : "";
  useEffect(() => {
    if (!collapseKey) return;
    try { setCollapsed(JSON.parse(window.localStorage.getItem(collapseKey) || "{}") || {}); }
    catch { setCollapsed({}); }
  }, [collapseKey]);

  const toggleCollapsed = useCallback((sectionId) => {
    setCollapsed((current) => {
      const next = { ...current };
      if (next[sectionId]) delete next[sectionId]; else next[sectionId] = true;
      try { if (collapseKey) window.localStorage.setItem(collapseKey, JSON.stringify(next)); } catch { /* private window */ }
      return next;
    });
  }, [collapseKey]);

  /* Locking, unlocking and the viewer list all go to their own route, which
     checks the person against the section before it changes anything. The
     answer carries the playbooks back as this person may now see them. */
  const sectionAction = useCallback(async (payload) => {
    setSectionBusy(payload.sectionId || "busy");
    setErr("");
    try {
      const res = await fetch("/api/plugplay/flows/section", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, home: homesRef.current[payload.flowId] || undefined }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Unable to change this section.");
      if (Array.isArray(body.flows)) {
        setFlows(body.flows);
        flowsEtag.current = null;         // what this person may see has changed
      }
      return true;
    } catch (e) {
      setErr(e.message || "Unable to change this section.");
      return false;
    } finally {
      setSectionBusy("");
    }
  }, []);

  /* ----------------------------- run controls ----------------------------- */

  const playFlow = (id) => {
    const f = flows.find((x) => x.id === id) || flow;
    if (!f) return;
    if (!f.startedAt) patchFlow(f.id, { startedAt: Date.now(), pausedMs: 0, pausedAt: null }, { verb: "played the playbook", kind: "run" });
    else if (f.pausedAt) patchFlow(f.id, { pausedMs: (f.pausedMs || 0) + (Date.now() - f.pausedAt), pausedAt: null }, { verb: "resumed the playbook", kind: "run" });
  };
  const pauseFlow = (id) => {
    const f = flows.find((x) => x.id === id) || flow;
    if (f?.startedAt && !f.pausedAt) patchFlow(f.id, { pausedAt: Date.now() }, { verb: "put the playbook on hold", kind: "run" });
  };
  const stopFlow = (id) => {
    const f = flows.find((x) => x.id === id) || flow;
    if (f) patchFlow(f.id, { startedAt: null, pausedAt: null, pausedMs: 0 }, { verb: "stopped the run", kind: "run" });
  };
  const archiveFlow = () => {
    if (!flow) return;
    const next = !flow.archived;
    patchFlow(flow.id, { archived: next }, { verb: next ? "archived the playbook" : "took the playbook out of the archive", kind: "edit" });
    if (next) { setListTab("archived"); setView("list"); }
  };

  /* ------------------------------- items ---------------------------------- */

  const blankStep = (dept) => ({
    kind: "step", id: newId("step"), title: "", dept: dept || meta?.activeDept || "", type: "",
    status: firstStatus, priority: "medium", duration: { value: 1, unit: "d", max: 0 },
    assignees: [], subtasks: [], desc: "", notes: "", links: [], tools: [],
  });
  const stepFromPlug = (tpl, dept) => ({
    ...blankStep(dept), title: tpl.title, type: tpl.type || "", priority: tpl.priority || "medium",
    duration: { ...tpl.duration }, desc: tpl.desc || "", notes: tpl.notes || "",
    links: (tpl.links || []).map((l) => ({ ...l })),
    tools: (tpl.tools || []).map((t) => ({ ...t })), templateId: tpl.id,
  });

  const insertItem = (item, index, event) =>
    setItems((list) => { const next = [...list]; next.splice(index == null ? next.length : index, 0, item); return next; }, event);

  const blankRoute = (question, name, alongside) => ([
    {
      kind: "section", id: newId("sec"), label: `${question} > ${name}`.slice(0, 80),
      dept: meta?.activeDept || "", ...(alongside ? { alongside: true } : {}),
    },
    { ...blankStep(meta?.activeDept), title: name },
  ]);

  /* A new card already connected to another, in one go, so the guide never
     shows a card that belongs nowhere. */
  const routeNewCard = useCallback((targetId, card, event) => {
    if (!flow) return;
    const had = flow.lines?.length ? flow.lines : linksFromItems(flow.items);
    const base = flow.lines?.length ? flow.items : flow.items.filter((x) => x.kind !== "section");
    const items = [...base.map((x) => (x.id === targetId ? { ...x, decision: true } : x)), card];
    patchFlow(flow.id, { items, lines: livingLinks([...had, { from: targetId, to: card.id }], items) }, event);
  }, [flow, patchFlow]);

  /* Dropped onto a card rather than between cards: a line is drawn from that
     card to whatever was dragged, and the guide redraws itself around it. */
  const dropRoute = (target) => {
    const d = drag;
    setDrag(null); setDropAt(null); setBesideAt(null); setRouteAt(null);
    if (!d || !target || flow?.type !== "guide") return;
    if (d.kind === "plug") {
      const tpl = libs[d.dept]?.templates.find((t) => t.id === d.id);
      if (!tpl) return;
      routeNewCard(target.id, stepFromPlug(tpl, d.dept),
        { verb: "plugged in as a route of", subject: target.title, kind: "plug" });
      return;
    }
    if (d.kind === "blank") {
      routeNewCard(target.id, { ...blankStep(d.dept), title: "New card" },
        { verb: "added a route out of", subject: target.title, kind: "edit" });
      return;
    }
    if (d.kind !== "item" || d.id === target.id) return;
    const moving = flow?.items.find((x) => x.id === d.id);
    if (!moving || moving.kind !== "step") return;
    connect(target.id, moving.id,
      { verb: "drew a line from", subject: target.title, kind: "edit" });
  };

  /* A card splits into routes: two new cards, each with a line from this one,
     which is the same thing as drawing them by hand. */
  const addRoutes = (item) => {
    if (!flow) return;
    const had = flow.lines?.length ? flow.lines : linksFromItems(flow.items);
    const base = flow.lines?.length ? flow.items : flow.items.filter((x) => x.kind !== "section");
    const made = [
      { ...blankStep(meta?.activeDept), title: "Route 1" },
      { ...blankStep(meta?.activeDept), title: "Route 2" },
    ];
    const items = [...base.map((x) => (x.id === item.id ? { ...x, decision: true } : x)), ...made];
    patchFlow(flow.id, {
      items,
      lines: livingLinks([...had, ...made.map((card) => ({ from: item.id, to: card.id }))], items),
    }, { verb: "added routes from", subject: item.title, kind: "edit" });
  };

  /* One more column in a band that already has some. */
  const addRouteLane = (stage) => setItems((list) => {
    const last = stage.lanes[stage.lanes.length - 1];
    const end = Math.max(last.index, ...last.steps.map((s) => s.index));
    const question = bandRoute(stage.lanes.map((ln) => ln.section?.label || ""))
      || String(last.section?.label || "Route");
    const next = [...list];
    next.splice(end + 1, 0, ...blankRoute(question, `Route ${stage.lanes.length + 1}`, true));
    return next;
  }, { verb: "added a route", subject: "", kind: "edit" });

  const updateStep = (id, data, event) => setItems((list) => list.map((s) => (s.id === id ? { ...s, ...data } : s)), event);

  const applyStatus = (step, next) => {
    const patch = { status: next };
    if (next === doneStatus && step.status !== doneStatus) patch.doneAt = Date.now();
    if (next !== doneStatus) patch.doneAt = null;
    return patch;
  };

  const setStatus = (step, next) => {
    setStatusMenu(null);
    updateStep(step.id, applyStatus(step, next), { verb: `moved to ${statusById[next]?.name || next} —`, subject: step.title, kind: "step" });
  };

  const duplicateStep = (step) => setItems((list) => {
    const i = list.findIndex((x) => x.id === step.id);
    const copy = { ...JSON.parse(JSON.stringify(step)), id: newId("step"), title: `${step.title} (copy)`, doneAt: null };
    delete copy.taskId;
    const next = [...list]; next.splice(i + 1, 0, copy); return next;
  }, { verb: "duplicated", subject: step.title, kind: "step" });

  const removeItem = (item) => {
    setConfirm(null);
    setItems((list) => list.filter((x) => x.id !== item.id), {
      verb: item.kind === "section" ? "removed the section" : "removed",
      subject: item.kind === "section" ? item.label : item.title, kind: "step",
    });
  };

  const askRemove = (item) => {
    const isSec = item.kind === "section";
    setConfirm({
      title: `Delete ${isSec ? "section" : "step"}`,
      body: `Delete "${isSec ? item.label : item.title}"? ${isSec ? "The steps under it stay where they are." : item.subtasks?.length ? `Its ${item.subtasks.length} subtasks go with it.` : ""}`,
      action: "Delete",
      onConfirm: () => removeItem(item),
    });
  };

  // Ticking the last subtask finishes the step; unticking one reopens it.
  const toggleSub = (step, task) => {
    const subtasks = step.subtasks.map((t) => (t.id === task.id ? { ...t, done: !t.done } : t));
    const allDone = subtasks.every((t) => t.done);
    const patch = { subtasks };
    if (allDone && step.status !== doneStatus) Object.assign(patch, applyStatus(step, doneStatus));
    if (!allDone && step.status === doneStatus) Object.assign(patch, applyStatus(step, firstStatus));
    updateStep(step.id, patch, { verb: `${task.done ? "unticked" : "ticked"} subtask`, subject: `${task.title} — ${step.title}`, kind: "sub" });
  };

  const addSub = (step) => {
    const title = (subDraft[step.id] || "").trim();
    if (!title) return;
    setSubDraft((d) => ({ ...d, [step.id]: "" }));
    updateStep(step.id, { subtasks: [...step.subtasks, { id: newId("st"), title, done: false, assignee: "" }] },
      { verb: "added subtask", subject: `${title} — ${step.title}`, kind: "sub" });
  };

  /* A subtask can be several people's work, so the picker stays open and each
     name toggles on and off. */
  const toggleSubAssignee = (step, task, who) => {
    const on = Array.isArray(task.assignees) ? task.assignees : [];
    const next = on.includes(who) ? on.filter((x) => x !== who) : [...on, who];
    updateStep(step.id, { subtasks: step.subtasks.map((t) => (t.id === task.id ? { ...t, assignees: next } : t)) },
      { verb: on.includes(who) ? `took ${peopleById[who]?.name || "someone"} off subtask` : `put ${peopleById[who]?.name || "someone"} on subtask`,
        subject: task.title, kind: "sub" });
  };

  const renameSub = (step, task, title) => {
    const next = String(title || "").trim();
    if (!next || next === task.title) return;
    updateStep(step.id, { subtasks: step.subtasks.map((t) => (t.id === task.id ? { ...t, title: next } : t)) },
      { verb: "renamed subtask", subject: next, kind: "sub" });
  };

  // Reorder by dragging one subtask onto another.
  const moveSub = (step, from, to) => {
    if (from === to || from == null || to == null) return;
    const next = [...step.subtasks];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    updateStep(step.id, { subtasks: next }, { verb: "reordered subtasks", subject: step.title, kind: "sub" });
  };

  /* -------------------------------- drag ---------------------------------- */

  // A divider slots between rows, so it gets a line; a plug or step takes up
  // space, so it gets a card-shaped target.
  const dropStyle = () => {
    if (!drag) return "box";
    if (drag.kind === "section") return "line";
    if (drag.kind === "item") {
      const it = flow?.items.find((x) => x.id === drag.id);
      if (it?.kind === "section") return "line";
    }
    return "box";
  };

  // Aim at the nearest gap rather than at a thin strip between rows.
  const zoneFromPoint = (y) => {
    const rows = canvasRef.current?.querySelectorAll("[data-idx]") || [];
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (y < r.top + r.height / 2) return Number(row.dataset.idx);
    }
    return rows.length ? Number(rows[rows.length - 1].dataset.idx) + 1 : 0;
  };

  const onCanvasDragOver = (e) => {
    if (!drag) return;
    e.preventDefault();
    if (besideAt !== null) setBesideAt(null);
    e.dataTransfer.dropEffect = drag.kind === "item" ? "move" : "copy";
    const at = zoneFromPoint(e.clientY);
    if (at !== dropAt) setDropAt(at);
  };

  const onCanvasDrop = (e) => {
    if (!drag) return;
    e.preventDefault();
    const index = dropAt == null ? zoneFromPoint(e.clientY) : dropAt;
    const d = drag;
    setDrag(null); setDropAt(null);
    if (d.kind === "plug") {
      const tpl = libs[d.dept]?.templates.find((t) => t.id === d.id);
      if (tpl) insertItem(stepFromPlug(tpl, d.dept), index, { verb: "plugged in", subject: tpl.title, kind: "plug" });
    } else if (d.kind === "blank") {
      setStepModal({ mode: "new", index, step: blankStep(d.dept) });
    } else if (d.kind === "section") {
      setSectionModal({ mode: "new", index, section: { kind: "section", id: newId("sec"), label: "", dept: d.dept } });
    } else if (d.kind === "item") {
      const it = flow?.items.find((x) => x.id === d.id);
      setItems((list) => {
        const from = list.findIndex((x) => x.id === d.id);
        if (from < 0) return list;
        const next = [...list];
        const [moved] = next.splice(from, 1);
        // back in the stack, so it is no longer beside anything
        next.splice(Math.max(0, Math.min(next.length, index > from ? index - 1 : index)), 0,
          moved.kind === "step" ? { ...moved, beside: false } : moved);
        return next;
      }, { verb: it?.kind === "section" ? "moved the section" : "reordered", subject: it?.kind === "section" ? it.label : it?.title, kind: "step" });
    }
  };

  /* Dropped on the right-hand edge of a card: the dragged thing becomes a
     column next to that card instead of a row under it. This is the whole of
     how a stage fans out, so nothing has to be ticked anywhere. */
  const dropBeside = (index) => {
    const d = drag;
    setDrag(null); setDropAt(null); setBesideAt(null);
    if (!d) return;

    if (d.kind === "plug") {
      const tpl = libs[d.dept]?.templates.find((t) => t.id === d.id);
      if (tpl) insertItem({ ...stepFromPlug(tpl, d.dept), beside: true }, index + 1,
        { verb: "plugged in alongside", subject: tpl.title, kind: "plug" });
      return;
    }
    if (d.kind === "blank") {
      setStepModal({ mode: "new", index: index + 1, step: { ...blankStep(d.dept), beside: true } });
      return;
    }
    if (d.kind !== "item") return;                       // a divider cannot sit beside a card

    const it = flow?.items.find((x) => x.id === d.id);
    if (!it || it.kind === "section") return;
    setItems((list) => {
      const from = list.findIndex((x) => x.id === d.id);
      if (from < 0) return list;
      const next = [...list];
      const [moved] = next.splice(from, 1);
      // taking it out shifts the target left when it sat above
      const to = from < index ? index : index + 1;
      next.splice(Math.max(0, Math.min(next.length, to)), 0, { ...moved, beside: true });
      return next;
    }, { verb: "moved alongside", subject: it.title, kind: "step" });
  };

  /* ------------------------------- plugs page ------------------------------ */

  const lib = libs[tplDept] || { types: [], templates: [], canEdit: false };
  const countOfType = (id) => lib.templates.filter((t) => (id === "" ? !t.type : t.type === id)).length;
  const shownPlugs = lib.templates.filter((t) => !tplFilter || (tplFilter === "__none" ? !t.type : t.type === tplFilter));

  /* The whole library is written at once, so two saves close together can
     answer out of order: an earlier reply would then restore a plug that was
     just deleted. Each save takes a number and only the newest may apply its
     response. */
  const librarySeq = useRef(0);

  const saveLibrary = useCallback(async (dept, types, templates) => {
    const seq = (librarySeq.current += 1);
    setLibs((cur) => ({ ...cur, [dept]: { ...cur[dept], types, templates } }));
    try {
      const res = await fetch("/api/plugplay/templates", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dept, types, templates }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to save the plugs."));
      const body = await res.json();
      if (seq !== librarySeq.current) return;        // a newer save has taken over
      setLibs((cur) => ({ ...cur, [body.dept]: { types: body.types, templates: body.templates, canEdit: true } }));
    } catch (e) {
      if (seq === librarySeq.current) setErr(e.message || "Unable to save the plugs.");
    }
  }, []);

  const plugSet = (id, patch) => saveLibrary(tplDept, lib.types, lib.templates.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const plugAdd = () => saveLibrary(tplDept, lib.types, [...lib.templates, {
    id: newId("tpl"), title: "New plug", type: tplFilter && tplFilter !== "__none" ? tplFilter : lib.types[0]?.id || "",
    priority: "medium", duration: { value: 1, unit: "d", max: 0 }, desc: "", notes: "", links: [], tools: [],
  }]);
  const plugDelete = (id) => saveLibrary(tplDept, lib.types, lib.templates.filter((t) => t.id !== id));
  const typeAdd = () => {
    const name = newTypeName.trim();
    if (!name) return;
    setNewTypeName("");
    saveLibrary(tplDept, [...lib.types, { id: newId("type"), name }], lib.templates);
  };
  const typeRename = (id, name) => saveLibrary(tplDept, lib.types.map((t) => (t.id === id ? { ...t, name: name.trim() || t.name } : t)), lib.templates);
  // Removing a type leaves its plugs untyped rather than deleting them.
  const typeDelete = (id) => saveLibrary(tplDept, lib.types.filter((t) => t.id !== id), lib.templates.map((t) => (t.type === id ? { ...t, type: "" } : t)));

  /* ----------------------------- playbook CRUD ---------------------------- */

  /* A template is a pattern to copy, not a job in progress, so it has a list
     of its own and stays out of the active one. */
  const flowsIn = (tab) => flows.filter((f) => (
    tab === "trash" ? f.deleted
      : tab === "archived" ? f.archived && !f.deleted
        : tab === "templates" ? f.isTemplate && !f.archived && !f.deleted
          : !f.isTemplate && !f.archived && !f.deleted
  ));

  const createFlow = async () => {
    const name = (flowModal?.name || "").trim();
    if (!name || !flowModal.depts.length) return;
    try {
      const res = await fetch("/api/plugplay/flows", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, desc: flowModal.desc, depts: flowModal.depts, tracksSkus: !!flowModal.tracksSkus,
          type: flowModal.type === "guide" ? "guide" : undefined,
          from: flowModal.from || undefined,
          fromHome: flowModal.from ? homesRef.current[flowModal.from] : undefined,
          items: flowModal.from ? undefined : flowModal.depts.map((d) => ({ kind: "section", id: newId("sec"), label: deptById[d]?.name || "Section", dept: d })),
        }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to create the playbook."));
      const body = await res.json();
      flowsGen.current += 1;
      setFlows(body.flows || []);
      setCurrentId(body.flow?.id || null);
      setPaletteDept(flowModal.depts[0]);
      setFlowModal(null);
      setView("flow");
    } catch (e) { setErr(e.message || "Unable to create the playbook."); }
  };

  /* A guide built out of a FigJam board: the shapes become cards, the arrows
     decide the order, and the pictures are copied across so they do not go
     dark when Figma's links expire. */
  const [importing, setImporting] = useState(false);
  const importFigjam = async (link, { fresh = false } = {}) => {
    const url = String(link || "").trim();
    if (!url || importing) return;
    setImporting(true);
    setErr("");
    try {
      const res = await fetch("/api/plugplay/import/figjam", {
        method: "POST", headers: { "Content-Type": "application/json" },
        /* A board read a moment ago is reused unless this asks for it again,
           since Figma allows very few of these calls a minute. */
        body: JSON.stringify({ url, fresh, name: (flowModal?.name || "").trim() || undefined }),
      });
      if (!res.ok) throw new Error(await readError(res, "That board could not be read."));
      const body = await res.json();
      flowsGen.current += 1;
      setFlows(body.flows || []);
      setCurrentId(body.flow?.id || null);
      setFlowModal(null);
      setView("flow");
      if (body.warnings?.length) setErr(body.warnings.join(" "));
    } catch (e) { setErr(e.message || "That board could not be read."); }
    setImporting(false);
  };

  /* Keep this playbook as it is and put a copy in Templates. The copy is a
     fresh pattern: every step back to the start, no run clock, no history. */
  const copyAsTemplate = async () => {
    if (!flow) return;
    try {
      const res = await fetch("/api/plugplay/flows", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `${(flowModal?.name || flow.name).trim()} (template)`,
          desc: flowModal?.desc ?? flow.desc,
          depts: flowModal?.depts?.length ? flowModal.depts : (flow.depts || []),
          from: flow.id, fromHome: homesRef.current[flow.id] || undefined,
          isTemplate: true,
        }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to make the template."));
      const body = await res.json();
      flowsGen.current += 1;
      setFlows(body.flows || []);
      setFlowModal(null);
      setListTab("templates");
      setView("list");
    } catch (e) { setErr(e.message || "Unable to make the template."); }
  };

  const saveFlowDetails = () => {
    const name = (flowModal?.name || "").trim();
    if (!name || !flowModal.depts.length) return;
    const renamed = flow.name !== name;
    const isTemplate = !!flowModal.isTemplate;
    const turned = isTemplate !== !!flow.isTemplate;
    patchFlow(flow.id, {
      name, desc: flowModal.desc, depts: flowModal.depts, isTemplate,
      tracksSkus: !!flowModal.tracksSkus,
      // Only a template can be the one the SKU app copies.
      skuTemplate: isTemplate && !!flowModal.skuTemplate,
    },
      {
        verb: turned
          ? (isTemplate ? "made this playbook a template" : "stopped using this playbook as a template")
          : renamed ? "renamed the playbook to" : "edited the playbook details",
        subject: renamed && !turned ? name : "",
        kind: "edit",
      });
    setFlowModal(null);
  };

  const purgeFlow = async (id) => {
    setConfirm(null);
    try {
      await flush();
      const res = await fetch("/api/plugplay/flows", {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, home: homesRef.current[id] || undefined }),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to delete the playbook."));
      const body = await res.json();
      /* The list is now one shorter and the tag it was read under is stale, so
         the next read starts fresh rather than on a 304. */
      flowsGen.current += 1;
      flowsEtag.current = null;
      flowsGen.current += 1;
      setFlows(body.flows || []);
    } catch (e) { setErr(e.message || "Unable to delete the playbook."); }
  };

  /* -------------------------------- render -------------------------------- */

  if (loading) return <main className="flex-1 flex items-center justify-center text-sm" style={{ color: "var(--muted)" }}>Loading Plug &amp; Play…</main>;

  /* ------------------------- the board as a picture ------------------------ */

  /* Everything the renderer draws, worked out here where the people, statuses
     and plug types are already in hand. The library on the side is not part of
     the playbook, so it is left out: just the title, its details, and the flow. */
  /* Not a hook: this sits below the loading return, and it is only ever called
     from a click, so there is nothing to memoise. Making it one put a hook
     after an early return, which React counts as a changed hook order and
     refuses to render. */
  /* `mode` decides which board is drawn. "all" opens everything this person
     may read, however their own screen is set. "screen" draws what is actually
     in front of them: a section they have folded away, or one they have not
     unlocked, comes out as the same closed strip it is on the board. */
  const imagePayload = (mode = "all") => {
    if (!flow) return null;
    const flow_ = drawn;                  // a wired guide, read from its lines
    const sched = scheduleItems(flow_);
    const person = (id) => peopleById[id];
    /* A step written straight onto the board can be left without a description
       of its own, but the plug it came from usually has one. Fall back to it so
       the picture reads the same as the plug library does. */
    const descOf = (item) => item.desc
      || (libs[item.dept]?.templates || []).find((t) => t.id === item.templateId)?.desc
      || "";
    /* Same idea for the tools: the step's own, or the plug's if it has none.
       The icon goes as an address here; the route fetches it and draws it. */
    const toolsOf = (item) => (item.tools?.length
      ? item.tools
      : (libs[item.dept]?.templates || []).find((t) => t.id === item.templateId)?.tools || []
    ).map((t) => ({ name: t.name, icon: toolIcon(t.url, 64) }));
    return {
      flow: {
        /* A guide travels as the board it is: cards where they sit, and the
           lines between them. The picture then draws the board itself. */
        ...(flow.type === "guide" ? {
          board: {
            cards: placeCards(flow.items, flow.lines || [])
              .filter((x) => x.kind === "step")
              .map((step) => ({
                id: step.id, x: Number(step.x) || 0, y: Number(step.y) || 0,
                title: step.title, desc: descOf(step), decision: !!step.decision,
                images: step.images || [],
              })),
            lines: flow.lines || [],
          },
        } : {}),
        name: flow.name,
        // The products this playbook covers, when it covers any.
        skus: flow.tracksSkus ? (flow.skus || []).map((x) => ({ sku: x.sku, name: x.name || "", desc: x.desc || "" })) : [],
        desc: flow.desc || "",
        depts: (flow.depts || []).map((d) => deptById[d]).filter(Boolean).map((d) => ({ name: d.name, color: d.color })),
        startedAt: flow.startedAt || 0,
        state: runState(flow),
        hideDates: !!flow.hideDates,
        stages: (() => {
          let n = 0;   // numbered through the playbook, the same way the board does
          return stagesOf(flow_).map((stage) => {
          /* The question an imported band came out of travels with the stage,
             so the picture names it the same way the board does. */
          const asked = bandRoute(stage.lanes.map((ln) => ln.section?.label || ""));
          return {
          routeFrom: asked,
          lanes: stage.lanes.map((lane) => {
          const sec = lane.section;
          const away = mode !== "screen" || !sec ? ""
            : sec.restricted ? "restricted" : sec.locked ? "locked" : collapsed[sec.id] ? "folded" : "";
          return {
            label: laneName(sec?.label || "", asked),
            color: sec?.dept ? (deptById[sec.dept]?.color || "") : "",
            alongside: !!sec?.alongside,
            // Drawn as one closed strip instead of its cards.
            folded: away ? { count: lane.steps.length, reason: away } : null,
            rows: rowsOf(lane.steps).map((row) => { n += 1; return row.map(({ item }, k) => {
              /* A card from a section this person may not read keeps its place
                 and its number in the picture, and says only that. */
              if (item.locked) {
                return {
                  no: k === 0 ? n : null, title: "Hidden", desc: "", priority: "",
                  statusName: "", statusColor: "#6B6775", statusSoft: "#ECEBEE", done: false,
                  deptName: deptById[item.dept]?.name || "", typeName: "", duration: "",
                  when: null, people: [], subtasks: [], tools: [],
                };
              }
              const st = statusById[item.status] || FALLBACK_STATUS;
              const ty = (libs[item.dept]?.types || []).find((t) => t.id === item.type);
              const end = sched[item.id]?.end;
              return {
                no: k === 0 ? (flow.type === "guide" ? "" : n) : null,
                title: item.title, desc: descOf(item), tools: toolsOf(item),
                /* A guide's card is drawn as a reading card: its label, details,
                   pictures and links. The pictures go as addresses; the route
                   fetches them before anything is drawn. */
                ...(flow.type === "guide" ? {
                  guide: true, decision: !!item.decision, notes: item.notes || "",
                  images: (item.images || []).map((im) => ({
                    url: im.url, caption: im.caption || "",
                    ...(im.w && im.h ? { w: im.w, h: im.h } : {}),
                  })),
                  links: (item.links || []).map((l) => ({ label: l.label, url: l.url })),
                } : {}),
                priority: item.priority,
                statusName: st.name || "", statusColor: st.color || "#8E8A96", statusSoft: st.soft || "#ECEBEE",
                done: item.status === doneStatus,
                deptName: deptById[item.dept]?.name || "", typeName: ty?.name || "",
                duration: fmtDuration(item.duration),
                when: end && !flow.hideDates ? { day: fmtDay(end), time: fmtTime(end) } : null,
                people: item.assignees.map(person).filter(Boolean).map((m) => ({ i: m.initials || m.i, c: m.color || m.c, name: m.name })),
                subtasks: (item.subtasks || []).map((t) => ({
                  title: t.title, done: !!t.done,
                  people: (t.assignees || []).map(person).filter(Boolean).map((m) => ({ i: m.initials || m.i, c: m.color || m.c, name: m.name })),
                })),
              };
            }); }),
          };
          }),
          };
          });
        })(),
      },
      stamp: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      /* Only while the link is on. A link to a playbook whose sharing is off
         would hand whoever opened it the "not available" page. */
      /* The link carries the same view as the picture it travels with, so
         whoever opens it sees the board they were just shown. */
      shareUrl: flow.share?.enabled && flow.share.token && typeof window !== "undefined"
        ? `${window.location.origin}/public/playbook/${flow.share.token}?view=${mode === "screen" ? "screen" : "all"}`
        : "",
    };
  };

  const exportPlaybookPng = async (mode = "all") => {
    const payload = imagePayload(mode);
    if (!payload) return;
    setImgBusy("png");
    setErr("");
    try {
      const res = await fetch("/api/playbook-image", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await readError(res, "Unable to render this playbook."));
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${(flow.name || "playbook").replace(/[^a-zA-Z0-9 ._-]+/g, "-").trim()}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setErr(e.message || "Unable to render this playbook.");
    } finally {
      setImgBusy("");
    }
  };

  const sendPlaybookToLark = (mode = "all") => {
    const payload = imagePayload(mode);
    if (!payload) return;
    openLarkSend("/api/lark/playbook-image", payload, {
      label: payload.shareUrl
        ? `${flow.name || "this playbook"}, with its public link`
        : (flow.name || "this playbook"),
    });
  };

  const openFlow = (id) => { setCurrentId(id); setView("flow"); setExpanded({}); setStatusMenu(null); setSubPicker(null); };
  const goList = async () => { if (pending.current) await flush(); setView("list"); };

  return (
    /* Below lg the whole page scrolls, header and all: pinning the title and
       its buttons on a phone leaves a sliver of board underneath them. From lg
       the header stays put and the board scrolls under it, as it does now. */
    <main className="flex-1 min-w-0 flex flex-col overflow-y-auto lg:overflow-hidden">
      <header className="px-4 sm:px-7 pt-6 pb-4 shrink-0" style={{ borderBottom: "1px solid var(--border)" }}>
        {view === "flow" && flow ? (
          <FlowHeader {...{ flow, deptById, doneStatus, saveState, goList, playFlow, pauseFlow, stopFlow, archiveFlow,
            setHistoryOpen, setFlowModal, setConfirm, patchFlow, setView, setListTab,
            onExportPng: exportPlaybookPng, onSendToLark: sendPlaybookToLark, onShare: () => setShareOpen(true), imgBusy, setExpanded }} />
        ) : (
          <IndexHeader {...{ view, setView, listTab, setListTab, flowsIn, plugAdd, canEditPlugs: lib.canEdit }} />
        )}
        {err && (
          <div className="mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-sm" style={{ color: "#E5536E", background: "rgba(229,83,110,0.10)", border: "1px solid rgba(229,83,110,0.25)" }}>
            <AlertCircle size={16} className="mt-0.5 shrink-0" /> <span className="mr-auto">{err}</span>
            <button onClick={() => setErr("")} className="tp-ib h-6 w-6 flex items-center justify-center rounded-full"><X size={14} /></button>
          </div>
        )}
      </header>

      <div className="flex lg:flex-1 lg:min-h-0">
        <section ref={canvasRef} className="flex-1 min-w-0 lg:overflow-y-auto px-4 sm:px-7 py-6"
          onDragOver={view === "flow" ? onCanvasDragOver : undefined} onDrop={view === "flow" ? onCanvasDrop : undefined}>
          {view === "list" && (
            <PlaybookIndex {...{ flows: flowsIn(listTab), listTab, deptById, doneStatus, openFlow, playFlow, pauseFlow, stopFlow,
              patchFlow, setConfirm, purgeFlow, setFlowModal, meta }} />
          )}
          {view === "templates" && (
            <PlugsPage {...{ meta, tplDept, setTplDept, lib, tplFilter, setTplFilter, typeEdit, setTypeEdit, newTypeName, setNewTypeName,
              countOfType, shownPlugs, plugSet, plugAdd, plugDelete, typeAdd, typeRename, typeDelete }} />
          )}
          {view === "flow" && flow && (
            <FlowCanvas {...{ flow: drawn, wired, schedule, statuses, statusById, deptById, peopleById, libs, doneStatus, expanded, setExpanded,
              drag, setDrag, dropAt, dropStyle, besideAt, setBesideAt, dropBeside, statusMenu, setStatusMenu, subPicker, setSubPicker, subDraft, setSubDraft,
              routeAt, setRouteAt, dropRoute, addRoutes, addRouteLane, connect, disconnect, unhook, hooked,
              moveCards, addCardAt, deleteFromBoard, undoDelete, labelLine,
              setStatus, duplicateStep, askRemove, setStepModal, setSectionModal, toggleSub, addSub,
              toggleSubAssignee, renameSub, moveSub, subDrag, setSubDrag, blankStep, meta,
              collapsed, toggleCollapsed, setPinModal, setAccessModal, sectionBusy }} />
          )}
        </section>

        {view === "flow" && (
          <aside className={`${paletteOpen ? "fixed inset-y-0 right-0 z-40 w-[88%] max-w-sm shadow-2xl" : "hidden"} ${plugsOpen ? "lg:static lg:flex lg:w-80 xl:w-96" : "lg:hidden"} shrink-0 flex-col overflow-hidden`}
            style={{ background: "var(--sidebar)", borderLeft: "1px solid var(--border)" }}>
            <PlugLibrary {...{ meta, paletteDept, setPaletteDept, libs, query, setQuery, typeFilter, setTypeFilter, setDrag,
              onAdd: (tpl) => insertItem(stepFromPlug(tpl, paletteDept), null, { verb: "plugged in", subject: tpl.title, kind: "plug" }),
              onBlank: () => setStepModal({ mode: "new", index: null, step: blankStep(paletteDept) }),
              onSection: () => setSectionModal({ mode: "new", index: null, section: { kind: "section", id: newId("sec"), label: "", dept: paletteDept } }),
              onManage: () => { setTplDept(paletteDept); setView("templates"); },
              onClose: () => { setPaletteOpen(false); setPlugsOpen(false); } }} />
          </aside>
        )}

        {/* With the library away, a tab brings it back. */}
        {view === "flow" && !plugsOpen && (
          <button onClick={() => setPlugsOpen(true)} title="Show the plug library"
            className="hidden lg:flex fixed right-0 top-1/2 -translate-y-1/2 z-30 items-center gap-1.5 rounded-l-xl px-2 py-3 text-[11px] font-semibold"
            style={{ background: "var(--card)", border: "1px solid var(--border)", borderRight: "none", color: "var(--text-2)", writingMode: "vertical-rl" }}>
            <ChevronLeft size={13} style={{ writingMode: "horizontal-tb" }} /> Plugs
          </button>
        )}
      </div>

      {stepModal && (
        <StepModal guide={flow?.type === "guide"} data={stepModal} departments={meta?.departments || []} libs={libs} loadLibrary={loadLibrary} statuses={statuses} people={meta?.people || []}
          onClose={() => setStepModal(null)}
          onSave={(step, changed) => {
            if (stepModal.mode === "edit") updateStep(step.id, step, changed.length ? { verb: `edited ${changed.join(", ")} on`, subject: step.title, kind: "step" } : undefined);
            else insertItem(step, stepModal.index, { verb: "added the step", subject: step.title, kind: "step" });
            setStepModal(null);
          }} />
      )}

      {sectionModal && (
        <SectionModal data={sectionModal} departments={meta?.departments || []} onClose={() => setSectionModal(null)}
          onSave={(section) => {
            if (sectionModal.mode === "edit") setItems((list) => list.map((x) => (x.id === section.id ? section : x)), { verb: "renamed the section to", subject: section.label, kind: "edit" });
            else insertItem(section, sectionModal.index, { verb: "added the section", subject: section.label, kind: "edit" });
            setSectionModal(null);
          }} />
      )}

      {shareOpen && flow && (
        <ShareModal flow={flow} canShare={!!meta?.isAdmin || (meta?.manageable || []).length > 0}
          onClose={() => setShareOpen(false)} run={shareAction} busy={sectionBusy === "share"} />
      )}

      {pinModal && (
        <PinModal data={pinModal} onClose={() => setPinModal(null)} run={sectionAction} busy={!!sectionBusy} />
      )}

      {accessModal && (
        <SectionAccessModal data={accessModal} departments={meta?.departments || []} people={meta?.people || []}
          deptById={deptById} onClose={() => setAccessModal(null)} run={sectionAction} busy={!!sectionBusy} />
      )}

      {flowModal && (
        <FlowModal data={flowModal} setData={setFlowModal} departments={meta?.departments || []}
          flows={[...flowsIn("templates"), ...flowsIn("active")]}
          onClose={() => setFlowModal(null)} onSave={flowModal.mode === "edit" ? saveFlowDetails : createFlow}
          onCopyAsTemplate={copyAsTemplate} onImportFigjam={importFigjam} importing={importing} />
      )}

      {historyOpen && flow && <HistoryModal flow={flow} peopleById={peopleById} onClose={() => setHistoryOpen(false)} />}
      {confirm && <Confirm {...confirm} onClose={() => setConfirm(null)} />}
      {larkPicker}
    </main>
  );
}

/* --------------------------------- headers --------------------------------- */

function IndexHeader({ view, setView, listTab, setListTab, flowsIn, plugAdd, canEditPlugs }) {
  const onPlugs = view === "templates";
  return (
    <>
      <div className="flex items-start gap-3 flex-wrap">
        <span className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: ACCENT }}><Puzzle size={20} style={{ color: ON_ACCENT }} /></span>
        <div className="mr-auto min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: "var(--text)" }}>Plug &amp; Play</h1>
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            {onPlugs
              ? "Plugs are the ready-made tasks each department keeps — set the duration, priority and type once, then plug them into any playbook."
              : "A playbook is one process from start to finish. Build it once, then run it every time."}
          </p>
        </div>
      </div>
      <div className="mt-3.5 flex items-center gap-3 flex-wrap">
        <span className="inline-flex rounded-2xl p-1 gap-1" style={{ background: "var(--col)", border: "1px solid var(--border)" }}>
          {[["list", "Playbooks", BookOpen], ["templates", "Plugs", Puzzle]].map(([key, label, Icon]) => (
            <button key={key} onClick={() => setView(key)} className="tp-pill inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
              style={view === key ? { background: ACCENT, color: ON_ACCENT } : { color: "var(--muted)" }}>
              <Icon size={15} /> {label}
            </button>
          ))}
        </span>
        {onPlugs ? (
          canEditPlugs && (
            <button onClick={plugAdd} className="tp-pill ml-auto rounded-xl px-3.5 py-2 text-sm font-semibold inline-flex items-center gap-1.5" style={{ background: ACCENT, color: ON_ACCENT }}>
              <Plus size={15} /> New plug
            </button>
          )
        ) : (
          <span className="ml-auto flex gap-1">
            {[["active", "Active"], ["templates", "Templates"], ["archived", "Archived"], ["trash", "Trash"]].map(([key, label]) => (
              <button key={key} onClick={() => setListTab(key)} className="tp-ib rounded-xl px-3 py-1.5 text-xs"
                style={listTab === key ? { background: "var(--col)", color: "var(--text)", fontWeight: 600 } : { color: "var(--muted)", fontWeight: 500 }}>
                {label} <span style={{ opacity: 0.6 }}>{flowsIn(key).length}</span>
              </button>
            ))}
          </span>
        )}
      </div>
    </>
  );
}

function FlowHeader({ flow, deptById, doneStatus, saveState, goList, playFlow, pauseFlow, stopFlow, archiveFlow,
  setHistoryOpen, setFlowModal, setConfirm, patchFlow, setView, setListTab, onExportPng, onSendToLark, onShare, imgBusy, setExpanded }) {
  const ds = (flow.depts || []).map((d) => deptById[d]).filter(Boolean);
  const steps = stepsOf(flow);
  const done = steps.filter((s) => s.status === doneStatus).length;

  /* Which board goes in the picture. The same two choices whether it is being
     saved or sent, so there is one thing to learn rather than two. */
  const [picMenu, setPicMenu] = useState("");
  const pictureMenu = (pick) => (
    <>
      <span onClick={() => setPicMenu("")} style={{ position: "fixed", inset: 0, zIndex: 20 }} />
      <span className="absolute left-0 top-full mt-1.5 rounded-xl py-1 overflow-hidden"
        style={{ zIndex: 21, width: 248, background: "var(--card)", border: "1px solid var(--border)", boxShadow: "0 12px 34px rgba(0,0,0,.4)" }}>
        {[
          ["all", "Every card", "Opens every section, however your own board is set."],
          ["screen", "As it looks now", "Sections you have folded away, or not unlocked, stay closed."],
        ].map(([id, title, hint]) => (
          <button key={id} onClick={() => { setPicMenu(""); pick(id); }} className="tp-ib w-full text-left px-3 py-2">
            <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>{title}</span>
            <span className="block text-xs mt-0.5 leading-snug" style={{ color: "var(--muted)" }}>{hint}</span>
          </button>
        ))}
      </span>
    </>
  );
  const pct = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const state = runState(flow);

  return (
    <>
      <button onClick={goList} className="tp-ib inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium mb-2.5" style={{ color: "var(--text-2)" }}>
        <ChevronLeft size={14} /> All playbooks
      </button>
      <div className="flex items-center gap-3 flex-wrap">
        <span className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: ds[0]?.color || ACCENT }}>
          <Puzzle size={20} style={{ color: "#fff" }} />
        </span>
        <div className="mr-auto min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2.5 flex-wrap" style={{ color: "var(--text)" }}>
            {flow.name}
            {flow.isTemplate && (
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold"
                style={{ background: "rgba(124,111,240,0.15)", color: "#7C6FF0" }}><BookOpen size={12} /> Template</span>
            )}
            {flow.skuTemplate && (
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold"
                style={{ background: "rgba(63,163,122,0.15)", color: "#3FA37A" }}>For new SKUs</span>
            )}
          </h1>
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            {ds.map((d) => d.name).join(" · ")}{ds.length ? " · " : ""}{steps.length} step{steps.length === 1 ? "" : "s"}
            {flow.isTemplate ? " · a pattern to copy, not a job" : flow.startedAt
              ? ` · started ${fmtDay(flow.startedAt)}, ${fmtTime(new Date(flow.startedAt))}`
              : " · not started — dates below are projected"}
            {flow.pausedAt ? ` · on hold since ${fmtDay(flow.pausedAt)}` : ""}
            {flow.source?.label ? ` · ${flow.source.label}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Show every step's subtasks, or keep them folded away. Switching
              clears whatever was opened by hand, so the whole board matches. */}
          <button
            onClick={() => { setExpanded({}); patchFlow(flow.id, { subtasksOpen: !flow.subtasksOpen }); }}
            title={flow.subtasksOpen ? "Fold every step's subtasks away" : "Show every step's subtasks"}
            className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
            style={flow.subtasksOpen
              ? { background: "var(--col)", color: "var(--text)", border: "1px solid #F0784B" }
              : { background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
            {flow.subtasksOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Subtasks {flow.subtasksOpen ? "open" : "collapsed"}
          </button>

          {/* Some playbooks are a checklist rather than a schedule, so the
              projected dates can be put away entirely, here and in the export. */}
          <button
            onClick={() => patchFlow(flow.id, { hideDates: !flow.hideDates })}
            title={flow.hideDates ? "Show the projected dates" : "Hide the projected dates"}
            className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
            style={flow.hideDates
              ? { background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }
              : { background: "var(--col)", color: "var(--text)", border: "1px solid #F0784B" }}>
            <Clock size={14} /> Dates {flow.hideDates ? "hidden" : "shown"}
          </button>

          {/* The whole board as one picture, saved or sent to a Lark group.
              Either the whole thing, or the board as it looks right now. */}
          <span className="relative">
            <button onClick={() => setPicMenu(picMenu === "png" ? "" : "png")} disabled={!!imgBusy}
              className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
              style={{ background: "var(--card)", color: "var(--text-2)", border: `1px solid ${picMenu === "png" ? "#F0784B" : "var(--border)"}` }}>
              <ImageIcon size={14} /> {imgBusy === "png" ? "Rendering…" : "Export PNG"} <ChevronDown size={12} />
            </button>
            {picMenu === "png" && pictureMenu((mode) => onExportPng(mode))}
          </span>

          {/* A read-only link for anyone outside the workspace. */}
          <button onClick={onShare}
            className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
            style={flow.share?.enabled
              ? { background: "var(--col)", color: "var(--text)", border: "1px solid #F0784B" }
              : { background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
            <Link2 size={14} /> {flow.share?.enabled ? "Link on" : "Public link"}
          </button>

          <span className="relative">
            <button onClick={() => setPicMenu(picMenu === "lark" ? "" : "lark")} disabled={!!imgBusy}
              className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
              style={{ background: "var(--card)", color: "var(--text-2)", border: `1px solid ${picMenu === "lark" ? "#F0784B" : "var(--border)"}` }}>
              <Send size={14} /> Send to Lark <ChevronDown size={12} />
            </button>
            {picMenu === "lark" && pictureMenu((mode) => onSendToLark(mode))}
          </span>

          {flow.type !== "guide" && (<>
          {/* Run controls stay on one line at every width. */}
          <span className="flex items-center gap-2.5 shrink-0 flex-nowrap">
            {state === "idle" ? (
              <button onClick={() => playFlow(flow.id)} title="Start the playbook — this sets the target dates below"
                className="tp-pill inline-flex items-center gap-2.5 rounded-full pl-1 pr-5 text-sm font-semibold" style={{ height: 38, background: ACCENT, color: ON_ACCENT, boxShadow: "0 4px 16px rgba(229,62,48,.35)" }}>
                <span className="h-[30px] w-[30px] rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.24)" }}><Play size={13} fill="currentColor" /></span>
                Play
              </button>
            ) : (
              <>
                <span className="inline-flex items-center gap-2 rounded-full px-4 text-xs font-semibold tabular-nums"
                  style={{ height: 38, ...(state === "paused" ? { background: "rgba(224,169,60,0.15)", color: "#E0A93C" } : { background: "rgba(63,163,122,0.14)", color: "#3FA37A" }) }}>
                  {state === "paused" ? <Pause size={11} fill="currentColor" /> : <span className="h-[7px] w-[7px] rounded-full" style={{ background: "#3FA37A" }} />}
                  {state === "paused" ? "Held at" : "Running"} {fmtElapsed(elapsedOf(flow))}
                </span>
                {state === "paused" ? (
                  <button onClick={() => playFlow(flow.id)} title="Resume — target dates pick up from now"
                    className="tp-pill inline-flex items-center gap-2.5 rounded-full pl-1 pr-5 text-sm font-semibold" style={{ height: 38, background: ACCENT, color: ON_ACCENT }}>
                    <span className="h-[30px] w-[30px] rounded-full flex items-center justify-center" style={{ background: "rgba(255,255,255,0.24)" }}><Play size={13} fill="currentColor" /></span>
                    Resume
                  </button>
                ) : (
                  <button onClick={() => pauseFlow(flow.id)} title="Hold this playbook — the clock stops and targets slide"
                    className="tp-ib rounded-full flex items-center justify-center shrink-0"
                    style={{ height: 38, width: 38, background: "rgba(224,169,60,0.15)", color: "#E0A93C", border: "1px solid rgba(224,169,60,0.32)" }}><Pause size={15} fill="currentColor" /></button>
                )}
                <button onClick={() => stopFlow(flow.id)} title="Stop and clear the run" className="tp-ib rounded-full flex items-center justify-center shrink-0"
                  style={{ height: 38, width: 38, background: "rgba(229,83,110,0.13)", color: "#E5536E", border: "1px solid rgba(229,83,110,0.3)" }}><Square size={13} fill="currentColor" /></button>
              </>
            )}
          </span>
          </>)}

          <button onClick={() => setHistoryOpen(true)} title="History — who did what, and when"
            className="tp-ib rounded-xl flex items-center justify-center" style={{ height: 38, width: 38, ...field }}><Clock size={16} /></button>
          <button onClick={() => setFlowModal({ mode: "edit", type: flow.type || "", name: flow.name, desc: flow.desc, depts: [...(flow.depts || [])], isTemplate: !!flow.isTemplate, tracksSkus: !!flow.tracksSkus, skuTemplate: !!flow.skuTemplate })}
            className="tp-ib rounded-xl px-3 text-sm font-medium inline-flex items-center gap-2" style={{ height: 38, ...field }}><Pencil size={15} /> Playbook details</button>
          <button onClick={archiveFlow} title={flow.archived ? "Take out of the archive" : "Archive — keeps it, out of the way"}
            className="tp-ib rounded-xl flex items-center justify-center" style={{ height: 38, width: 38, ...field }}>{flow.archived ? <RotateCcw size={16} /> : <Archive size={16} />}</button>
          <button onClick={() => setConfirm({
            title: "Move to Trash",
            body: `Move "${flow.name}" and its ${steps.length} steps to Trash? You can restore it from the Trash tab — tasks already created from it stay in Tasks.`,
            action: "Move to Trash",
            onConfirm: () => { patchFlow(flow.id, { deleted: true, deletedAt: Date.now() }, { verb: "moved the playbook to Trash", kind: "edit" }); setConfirm(null); setView("list"); setListTab("active"); },
          })} title="Move to Trash" className="tp-ib rounded-xl flex items-center justify-center" style={{ height: 38, width: 38, ...field, color: "#E5536E" }}><Trash2 size={16} /></button>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-4 flex-wrap">
        <div className="min-w-[180px] flex-1 max-w-sm">
          <div className="flex items-center justify-between text-xs mb-1" style={{ color: "var(--muted)" }}><span>{done} of {steps.length} done</span><span>{pct}%</span></div>
          <div className="rounded-full overflow-hidden" style={{ height: 7, background: "var(--grid)" }}>
            <div style={{ width: `${pct}%`, height: "100%", background: "#3FA37A", transition: "width .2s ease" }} />
          </div>
        </div>
        <span className="text-xs ml-auto" style={{ color: saveState === "error" ? "#E5536E" : "var(--muted)" }}>
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "All changes saved" : saveState === "error" ? "Not saved" : ""}
        </span>
      </div>

      {/* The products this playbook covers. Only for a playbook set up to
          cover particular SKUs; a monthly refresh is about no product. */}
      {flow.tracksSkus && <SkuStrip flow={flow} patchFlow={patchFlow} />}
    </>
  );
}

/* ------------------------------ playbook index ----------------------------- */

function PlaybookIndex({ flows, listTab, deptById, doneStatus, openFlow, playFlow, pauseFlow, stopFlow, patchFlow, setConfirm, purgeFlow, setFlowModal, meta }) {
  const empty = {
    active: "No active playbooks yet.",
    templates: "No templates yet. Open any playbook, go to Playbook details, and mark it as a template.",
    archived: "Nothing archived.", trash: "Trash is empty.",
  }[listTab];
  const stop = (e) => e.stopPropagation();

  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(270px,1fr))" }}>
      {flows.map((f) => {
        const steps = stepsOf(f);
        const done = steps.filter((s) => s.status === doneStatus).length;
        const pct = steps.length ? Math.round((done / steps.length) * 100) : 0;
        const sections = f.items.filter((i) => i.kind === "section").length;
        const ds = (f.depts || []).map((d) => deptById[d]).filter(Boolean);
        const state = runState(f);
        return (
          <div key={f.id} role="button" tabIndex={0} onClick={() => openFlow(f.id)} onKeyDown={(e) => e.key === "Enter" && openFlow(f.id)}
            className="tp-card rounded-2xl p-4 text-left flex flex-col gap-2.5 cursor-pointer" style={{ ...panel, opacity: f.deleted ? 0.72 : 1 }}>
            <div className="flex items-center gap-2" style={{ minHeight: 24 }}>
              {state === "running" && <Chip color="#3FA37A" soft="rgba(63,163,122,0.14)"><span className="h-1.5 w-1.5 rounded-full" style={{ background: "#3FA37A" }} />{fmtElapsed(elapsedOf(f))}</Chip>}
              {state === "paused" && <Chip color="#E0A93C" soft="rgba(224,169,60,0.15)"><Pause size={10} fill="currentColor" />{fmtElapsed(elapsedOf(f))}</Chip>}
              {f.isTemplate && !f.deleted && <Chip color="#7C6FF0" soft="rgba(124,111,240,0.15)"><BookOpen size={11} /> Template</Chip>}
              {f.archived && !f.deleted && <Chip><Archive size={11} /> Archived</Chip>}
              <span className="ml-auto text-xs" style={{ color: "var(--muted)" }}>{f.deleted ? `Trashed ${fmtDay(f.deletedAt || Date.now())}` : fmtDay(f.updatedAt)}</span>
            </div>
            <h3 className="font-semibold text-[15px] leading-snug" style={{ color: "var(--text)" }}>{f.name}</h3>
            {f.desc && <p className="text-xs leading-relaxed line-clamp-2" style={{ color: "var(--muted)" }}>{f.desc}</p>}
            {/* A template has nothing in progress to show. */}
            {f.isTemplate ? <div className="mt-auto" /> : (
              <div className="rounded-full overflow-hidden mt-auto" style={{ height: 6, background: "var(--grid)" }}>
                <div style={{ width: `${pct}%`, height: "100%", background: "#3FA37A" }} />
              </div>
            )}
            <div className="flex items-center gap-2 text-xs" style={{ color: "var(--muted)" }}>
              {listTab === "trash" ? (
                <>
                  <button onClick={(e) => { stop(e); patchFlow(f.id, { deleted: false }, { verb: "restored the playbook from Trash", kind: "edit" }); }}
                    title="Restore" className="h-6 w-6 rounded-full flex items-center justify-center" style={{ background: "var(--col)", color: "var(--text-2)" }}><RotateCcw size={12} /></button>
                  <button onClick={(e) => { stop(e); setConfirm({ title: "Delete for good", body: `"${f.name}" and its history will be gone for good. This cannot be undone.`, action: "Delete for good", onConfirm: () => purgeFlow(f.id) }); }}
                    title="Delete for good" className="h-6 w-6 rounded-full flex items-center justify-center" style={{ background: "rgba(229,83,110,0.13)", color: "#E5536E" }}><Trash2 size={12} /></button>
                </>
              ) : f.isTemplate ? (
                <button onClick={(e) => { stop(e); setFlowModal({ mode: "new", name: "", desc: f.desc || "", depts: [...(f.depts || [])], from: f.id, type: f.type || "", tracksSkus: !!f.tracksSkus }); }}
                  title="Start a new playbook from this template"
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-semibold"
                  style={{ background: ACCENT, color: ON_ACCENT }}><Plus size={11} /> Use</button>
              ) : f.type === "guide" ? (
                <span className="inline-flex items-center rounded-full px-2.5 h-6 text-[11px] font-semibold" style={{ background: "var(--col)", color: "var(--text-2)", border: "1px solid var(--border)" }}>Guide</span>
              ) : state === "idle" ? (
                <button onClick={(e) => { stop(e); playFlow(f.id); openFlow(f.id); }} title="Play this playbook"
                  className="h-6 w-6 rounded-full flex items-center justify-center" style={{ background: ACCENT, color: ON_ACCENT }}><Play size={11} fill="currentColor" /></button>
              ) : (
                <>
                  {state === "paused" ? (
                    <button onClick={(e) => { stop(e); playFlow(f.id); }} title="Resume" className="h-6 w-6 rounded-full flex items-center justify-center" style={{ background: ACCENT, color: ON_ACCENT }}><Play size={11} fill="currentColor" /></button>
                  ) : (
                    <button onClick={(e) => { stop(e); pauseFlow(f.id); }} title="Hold" className="h-6 w-6 rounded-full flex items-center justify-center" style={{ background: "rgba(224,169,60,0.15)", color: "#E0A93C" }}><Pause size={11} fill="currentColor" /></button>
                  )}
                  <button onClick={(e) => { stop(e); stopFlow(f.id); }} title="Stop and clear the run" className="h-6 w-6 rounded-full flex items-center justify-center" style={{ background: "rgba(229,83,110,0.13)", color: "#E5536E" }}><Square size={10} fill="currentColor" /></button>
                </>
              )}
              {f.isTemplate
                ? <span>{steps.length} step{steps.length === 1 ? "" : "s"}</span>
                : <><span>{done}/{steps.length} done</span><span>·</span></>}
              <span>{sections} section{sections === 1 ? "" : "s"}</span>
            </div>
            <div className="flex items-center gap-2 pt-3 mt-1" style={{ borderTop: "1px solid var(--border)" }}>
              <span className="text-xs" style={{ color: "var(--muted)" }}>Departments</span>
              <span className="flex gap-1.5 ml-auto">
                {ds.map((d) => (
                  <span key={d.id} title={d.name} className="rounded-lg flex items-center justify-center text-[10px] font-bold"
                    style={{ height: 22, minWidth: 22, padding: "0 6px", background: `${d.color}1F`, color: d.color }}>{d.short}</span>
                ))}
              </span>
            </div>
          </div>
        );
      })}

      {!flows.length && <p className="col-span-full text-center text-sm py-10" style={{ color: "var(--muted)" }}>{empty}</p>}

      {listTab === "active" && (
        <button onClick={() => setFlowModal({ mode: "new", name: "", desc: "", depts: [meta?.activeDept].filter(Boolean), from: "", tracksSkus: false })}
          className="tp-card rounded-2xl p-4 flex items-center justify-center gap-2.5 text-sm font-semibold"
          style={{ minHeight: 170, background: ACCENT, color: ON_ACCENT, border: "none", boxShadow: "0 8px 26px rgba(229,62,48,.3)" }}>
          <Plus size={18} /> New playbook
        </button>
      )}
    </div>
  );
}

/* -------------------------------- plugs page ------------------------------- */

function PlugsPage({ meta, tplDept, setTplDept, lib, tplFilter, setTplFilter, typeEdit, setTypeEdit, newTypeName, setNewTypeName,
  countOfType, shownPlugs, plugSet, plugAdd, plugDelete, typeAdd, typeRename, typeDelete }) {
  const dp = (meta?.departments || []).find((d) => d.id === tplDept);
  const pill = (on) => (on ? { background: "var(--text)", color: "var(--surface)" } : { background: "transparent", border: "1px solid var(--border)", color: "var(--text-2)" });

  return (
    <>
      <div className="flex gap-1 flex-wrap mb-5" style={{ borderBottom: "1px solid var(--border)" }}>
        {(meta?.departments || []).map((d) => (
          <button key={d.id} onClick={() => { setTplDept(d.id); setTplFilter(""); }} className="px-4 py-2.5 text-sm font-medium inline-flex items-center gap-2"
            style={{ marginBottom: -1, borderBottom: "2px solid transparent", ...(d.id === tplDept ? { color: d.color, borderBottomColor: d.color } : { color: "var(--text-2)" }) }}>
            {d.name}
            {d.id === tplDept && <span className="rounded-full px-1.5 text-[11px] font-semibold" style={{ background: "var(--col)", color: "var(--muted)" }}>{lib.templates.length}</span>}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2 flex-wrap mb-4">
        <span className="text-xs font-semibold" style={{ color: "var(--muted)" }}>Task types</span>
        <button onClick={() => setTplFilter("")} className="tp-pill rounded-full px-2.5 py-1 text-xs font-medium" style={pill(tplFilter === "")}>
          All <span style={{ opacity: 0.6 }}>{lib.templates.length}</span>
        </button>
        {lib.types.map((t) => (
          <button key={t.id} onClick={() => setTplFilter(tplFilter === t.id ? "" : t.id)} className="tp-pill rounded-full px-2.5 py-1 text-xs font-medium" style={pill(tplFilter === t.id)}>
            {t.name} <span style={{ opacity: 0.6 }}>{countOfType(t.id)}</span>
          </button>
        ))}
        {countOfType("") > 0 && (
          <button onClick={() => setTplFilter(tplFilter === "__none" ? "" : "__none")} className="tp-pill rounded-full px-2.5 py-1 text-xs font-medium" style={pill(tplFilter === "__none")}>
            No type <span style={{ opacity: 0.6 }}>{countOfType("")}</span>
          </button>
        )}
        {lib.canEdit && (
          <button onClick={() => setTypeEdit((v) => !v)} className="tp-pill ml-auto rounded-xl px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
            style={typeEdit ? { background: "#E53E30", color: "#fff" } : { background: "rgba(229,62,48,0.12)", color: "#E53E30", border: "1px solid rgba(229,62,48,0.28)" }}>
            {typeEdit ? <><Check size={14} /> Done</> : <><Pencil size={13} /> Manage types</>}
          </button>
        )}
      </div>

      {typeEdit && lib.canEdit && (
        <div className="rounded-2xl p-1.5 mb-4" style={panel}>
          {lib.types.map((t) => (
            <div key={t.id} className="grid items-center gap-3 px-2.5 py-2 rounded-xl" style={{ gridTemplateColumns: "1fr auto auto" }}>
              <input defaultValue={t.name} onBlur={(e) => typeRename(t.id, e.target.value)} className="rounded-lg px-3 py-1.5 text-sm outline-none" style={field} />
              <span className="text-xs whitespace-nowrap" style={{ color: "var(--muted)" }}>{countOfType(t.id)} plug{countOfType(t.id) === 1 ? "" : "s"}</span>
              <button onClick={() => typeDelete(t.id)} title={countOfType(t.id) ? "Remove — its plugs become untyped" : "Remove"}
                className="tp-ib h-8 w-8 flex items-center justify-center rounded-lg" style={{ color: "#E5536E" }}><Trash2 size={15} /></button>
            </div>
          ))}
          <div className="flex gap-2 px-2.5 pt-2.5 pb-1.5 mt-1" style={{ borderTop: "1px solid var(--border)" }}>
            <input value={newTypeName} onChange={(e) => setNewTypeName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && typeAdd()}
              placeholder="Add a task type — e.g. Retouch" className="flex-1 rounded-lg px-3 py-1.5 text-sm outline-none" style={field} />
            <button onClick={typeAdd} className="tp-pill rounded-lg px-3 py-1.5 text-sm font-semibold inline-flex items-center gap-1.5" style={{ background: ACCENT, color: ON_ACCENT }}><Plus size={14} /> Add</button>
          </div>
        </div>
      )}

      <p className="text-xs leading-relaxed mb-4" style={{ color: "var(--muted)", maxWidth: "70ch" }}>
        Everyone can plug these in; only {dp?.name}&rsquo;s head or an admin can change them. An edit here applies to plugs used from now on — steps already sitting in a playbook keep what they were given.
      </p>

      <div className="hidden md:grid gap-3 px-3.5 pb-2 text-[11px] font-semibold" style={{ gridTemplateColumns: "minmax(200px,2.2fr) 1.1fr 1fr 1.25fr 34px", color: "var(--muted)" }}>
        <span>Plug</span><span>Type</span><span>Priority</span><span>Duration</span><span />
      </div>

      {shownPlugs.map((t) => (
        <div key={t.id} className="grid gap-3 items-center rounded-2xl px-3.5 py-3 mb-2.5 md:grid-cols-[minmax(200px,2.2fr)_1.1fr_1fr_1.25fr_34px] grid-cols-1" style={panel}>
          <div>
            <input defaultValue={t.title} disabled={!lib.canEdit} onBlur={(e) => plugSet(t.id, { title: e.target.value })} placeholder="Plug name"
              className="w-full rounded-lg px-3 py-1.5 text-sm font-semibold outline-none" style={field} />
            <input defaultValue={t.desc} disabled={!lib.canEdit} onBlur={(e) => plugSet(t.id, { desc: e.target.value })} placeholder="Short description shown on the card"
              className="w-full rounded-lg px-3 py-1.5 text-xs outline-none mt-1.5" style={field} />
            {/* The tools this plug's work is normally done in. Every step
                dragged from it starts with them, and can change its own. */}
            <div className="mt-1.5">
              <ToolsEditor compact live={false} tools={t.tools || []} disabled={!lib.canEdit}
                onChange={(tools) => plugSet(t.id, { tools })} />
            </div>
          </div>
          <select value={t.type || ""} disabled={!lib.canEdit} onChange={(e) => plugSet(t.id, { type: e.target.value })} className="rounded-lg px-3 py-2 text-sm outline-none" style={field}>
            <option value="">No type</option>
            {lib.types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <select value={t.priority} disabled={!lib.canEdit} onChange={(e) => plugSet(t.id, { priority: e.target.value })} className="rounded-lg px-3 py-2 text-sm outline-none" style={field}>
            <option value="">No priority</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRI[p].name}</option>)}
          </select>
          <span className="flex gap-2 items-center flex-wrap">
            <input type="number" min="0" defaultValue={t.duration.value} disabled={!lib.canEdit}
              title="Low estimate"
              onBlur={(e) => plugSet(t.id, { duration: { ...t.duration, value: Number(e.target.value) } })}
              className="rounded-lg px-2.5 py-2 text-sm outline-none" style={{ ...field, width: 64 }} />

            {/* An optional high estimate, for work that is "one to two days"
                rather than a single figure. The schedule plans on the high one. */}
            {Number(t.duration.max) > 0 ? (
              <>
                <span className="text-sm" style={{ color: "var(--muted)" }}>to</span>
                <input type="number" min="0" defaultValue={t.duration.max} disabled={!lib.canEdit}
                  title="High estimate"
                  onBlur={(e) => plugSet(t.id, { duration: { ...t.duration, max: Number(e.target.value) } })}
                  className="rounded-lg px-2.5 py-2 text-sm outline-none" style={{ ...field, width: 64 }} />
                {lib.canEdit && (
                  <button type="button" title="Use a single estimate"
                    onClick={() => plugSet(t.id, { duration: { ...t.duration, max: 0 } })}
                    className="tp-ib h-8 w-8 flex items-center justify-center rounded-lg" style={{ color: "var(--muted)" }}>
                    <Minus size={14} />
                  </button>
                )}
              </>
            ) : lib.canEdit && (
              <button type="button" title="Add a high estimate"
                onClick={() => plugSet(t.id, { duration: { ...t.duration, max: Math.max(1, (Number(t.duration.value) || 1) * 2) } })}
                className="tp-ib rounded-lg px-2 py-2 text-xs font-semibold" style={{ color: "var(--text-2)" }}>
                + Range
              </button>
            )}

            <select value={t.duration.unit} disabled={!lib.canEdit} onChange={(e) => plugSet(t.id, { duration: { ...t.duration, unit: e.target.value } })}
              className="flex-1 rounded-lg px-2 py-2 text-sm outline-none" style={{ ...field, minWidth: 96 }}>
              {UNITS.map((u) => <option key={u.id} value={u.id}>{unitLabel(u.id, t.duration)}</option>)}
            </select>
          </span>
          {lib.canEdit && <button onClick={() => plugDelete(t.id)} className="tp-ib h-8 w-8 flex items-center justify-center rounded-lg" style={{ color: "#E5536E" }}><Trash2 size={15} /></button>}
        </div>
      ))}

      {!shownPlugs.length && <p className="text-center text-sm py-8" style={{ color: "var(--muted)" }}>No plugs here yet.</p>}

      {lib.canEdit && (
        <button onClick={plugAdd} className="tp-ib w-full rounded-2xl px-4 py-3 text-sm font-medium flex items-center justify-center gap-2 mt-1"
          style={{ border: "1px dashed var(--border)", color: "var(--text-2)" }}><Plus size={16} /> Add a plug</button>
      )}
    </>
  );
}

/* ------------------------------- flow canvas ------------------------------- */

function FlowCanvas({ flow, schedule, statuses, statusById, deptById, peopleById, libs, doneStatus, expanded, setExpanded,
  drag, setDrag, dropAt, dropStyle, besideAt, setBesideAt, dropBeside, statusMenu, setStatusMenu, subPicker, setSubPicker, subDraft, setSubDraft,
  routeAt, setRouteAt, dropRoute, addRoutes, addRouteLane, wired, connect, disconnect, unhook, hooked,
  moveCards, addCardAt, deleteFromBoard, undoDelete, labelLine,
  setStatus, duplicateStep, askRemove, setStepModal, setSectionModal, toggleSub, addSub,
  toggleSubAssignee, renameSub, moveSub, subDrag, setSubDrag, blankStep, meta,
  collapsed, toggleCollapsed, setPinModal, setAccessModal, sectionBusy }) {

  const running = !!flow.startedAt;
  const hols = upcomingHolidays(3).map((h) => {
    const a = new Date(`${h.from}T00:00:00`); const b = h.to ? new Date(`${h.to}T00:00:00`) : null;
    return `${b ? `${a.getDate()}–${b.getDate()} ${MONTHS[b.getMonth()]}` : `${a.getDate()} ${MONTHS[a.getMonth()]}`} ${h.name}`;
  }).join(" · ");

  const zone = (i, idleHeight = ROW_GAP) => {
    /* A wired guide has no places between cards to drop into: where a card
       goes is decided by the lines, so the only target is another card. */
    if (wired) return <div key={`z${i}`} style={{ height: idleHeight }} />;
    const on = dropAt === i;
    const style = dropStyle();
    return (
      <div key={`z${i}`} style={{ height: on ? (style === "line" ? 26 : 44) : idleHeight, paddingLeft: 112, display: "flex", alignItems: "center", transition: "height .1s ease" }}>
        {on && (style === "line"
          ? <span style={{ flex: "1 1 auto", height: 3, borderRadius: 3, background: "#E53E30", boxShadow: "0 0 12px rgba(229,62,48,.6)" }} />
          : <span className="flex-1 h-full flex items-center justify-center text-xs font-medium" style={{ border: "2px dashed #E53E30", borderRadius: 14, color: "#E53E30", background: "rgba(229,62,48,.07)" }}>Drop here</span>)}
      </div>
    );
  };

  /* The board is a column of stages. A stage is usually one section; a stage
     whose sections are marked "alongside" fans out into lanes that sit side by
     side and all start together, and the stage below waits for the slowest.

     Drop targets keep their real index into flow.items, so dragging works the
     same in either shape: a lane's steps are contiguous in the list, which is
     what makes a drop land in the right lane. */
  const stages = stagesOf(flow);

  /* ------------------------------ the board ------------------------------- */

  /* Every card of a guide, each with a place of its own. A card that has never
     been placed is given one from the shape the guide already read as, so an
     imported or older guide opens arranged rather than piled in a corner. */
  const boardSteps = flow.type === "guide"
    ? placeCards(flow.items, flow.lines || []).filter((x) => x.kind === "step")
    : [];
  const byId = (id) => flow.items.find((x) => x.id === id);

  /* A card as it is drawn on the board: short, with what it holds shown as
     marks rather than spelled out, and its controls on hover. */
  const boardCard = (step) => {
    const dp = deptById[step.dept];
    const accent = step.decision ? "#E0A93C" : (dp?.color || "var(--text-2)");
    const pics = step.images || [];
    return (
      <div className="tp-card rounded-2xl px-3.5 py-3 group" style={{
        ...panel,
        ...(step.decision ? { border: "1px dashed #E0A93C", background: "rgba(224,169,60,0.06)" } : {}),
      }}>
        <div className="flex items-center gap-2 mb-1.5">
          <span className="rounded-full px-2 py-0.5 text-[10.5px] font-bold"
            style={{ color: accent, background: step.decision ? "rgba(224,169,60,.14)" : "var(--col)" }}>
            {step.decision ? "Decision" : "Step"}
          </span>
          <span className="ml-auto flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
            <button onClick={() => setStepModal({ mode: "edit", step: JSON.parse(JSON.stringify(step)) })}
              className="tp-ib h-6 w-6 flex items-center justify-center rounded-lg" style={{ color: "var(--text-2)" }}><Pencil size={13} /></button>
            <button onClick={() => askRemove(step)}
              className="tp-ib h-6 w-6 flex items-center justify-center rounded-lg" style={{ color: "#E5536E" }}><Trash2 size={13} /></button>
          </span>
        </div>
        {/* The whole title, wrapped onto as many lines as it takes. A word with
            no spaces in it breaks rather than running out of the card. */}
        <p className="text-[14px] font-semibold leading-snug"
          style={{ color: "var(--text)", overflowWrap: "anywhere", wordBreak: "break-word" }}>{step.title}</p>
        {step.desc && (
          <p className="text-[12px] leading-snug mt-1" style={{
            color: "var(--text-2)", overflowWrap: "anywhere",
            display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
          }}>{step.desc}</p>
        )}
        {/* The first picture, the width of the card and as tall as its own
            proportions make it. The rest are counted on top of it. */}
        {pics[0]?.url ? (
          <div className="relative mt-2 rounded-xl overflow-hidden" style={{ background: "var(--col)", maxHeight: PIC_MAX_H }}>
            <img src={pics[0].url} alt={pics[0].caption || ""} draggable={false}
              style={{ display: "block", width: "100%", height: "auto", maxHeight: PIC_MAX_H, objectFit: "contain" }} />
            {pics.length > 1 ? (
              <span className="absolute right-1.5 bottom-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                style={{ background: "rgba(0,0,0,.62)", color: "#fff" }}>+{pics.length - 1}</span>
            ) : null}
          </div>
        ) : null}
        {(step.tools?.length || step.subtasks?.length) ? (
          <div className="flex items-center gap-3 mt-2 text-[11px]" style={{ color: "var(--muted)" }}>
            {step.tools?.length ? <span className="flex items-center gap-1"><Link2 size={12} /> {step.tools.length}</span> : null}
            {step.subtasks?.length ? <span className="flex items-center gap-1"><Check size={12} /> {step.subtasks.length}</span> : null}
          </div>
        ) : null}
      </div>
    );
  };

  // Numbers run through the whole playbook, so a step keeps its number in any shape.
  /* Cards sharing a row are one step of the playbook, so the row carries a
     single number and it sits on the left-hand card. */
  const stepNo = {};
  {
    let n = 0;
    stages.forEach((stage) => stage.lanes.forEach((lane) => rowsOf(lane.steps).forEach((row) => {
      n += 1;
      row.forEach(({ item }, k) => { stepNo[item.id] = k === 0 ? n : null; });
    })));
  }

  /* An admin anywhere, or the head of the department that owns the section.
     The server checks this again before it changes anything; this only
     decides which buttons are worth showing. */
  const managesSection = (section) => Boolean(meta?.isAdmin)
    || (meta?.manageable || []).includes(section?.dept || flow.depts?.[0] || "");

  const sectionRow = (item, i, laneCount, shown = "", onAddRoute = null) => {
      const dp = item.dept ? deptById[item.dept] : null;
      let n = 0;
      for (let k = i + 1; k < flow.items.length && flow.items[k].kind !== "section"; k += 1) n += 1;
      const folded = !!collapsed[item.id];
      const manages = managesSection(item);
      const chosen = item.access?.mode === "chosen";
      const busy = sectionBusy === item.id;
      return (
        // Spacing is padding, not margin: a margin would be dead space the drop
        // target can't see.
        <div key={item.id} data-idx={i} draggable={!item.restricted}
          onDragStart={(e) => { if (e.target.closest("input,select,textarea,a,button")) { e.preventDefault(); return; } setDrag({ kind: "item", id: item.id }); }}
          onDragEnd={() => setDrag(null)} className="flex items-center gap-3 group tp-sec"
          style={{ padding: "18px 4px 12px", cursor: "grab", opacity: drag?.id === item.id ? 0.35 : 1 }}>
          <span className="shrink-0 flex justify-center" style={{ width: 30, color: "var(--faint)" }}><GripVertical size={15} /></span>

          {/* Fold this section away. Remembered for this person only. */}
          <button onClick={() => toggleCollapsed(item.id)}
            title={folded ? "Show this section's cards" : "Hide this section's cards"}
            className="tp-ib h-6 w-6 flex items-center justify-center rounded-lg shrink-0" style={{ color: "var(--text-2)" }}>
            {folded ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          </button>

          {dp && <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: dp.color }} />}
          {/* Long enough to be cut rather than run over the lane beside it. */}
          <h3 className="text-[13px] font-semibold whitespace-nowrap overflow-hidden text-ellipsis min-w-0"
            title={item.restricted ? "" : item.label}
            style={{ color: item.restricted ? "var(--muted)" : (dp?.color || "var(--text)") }}>
            {item.restricted ? "Restricted section" : (shown || item.label)}
          </h3>
          {/* A guide is not counted off, so a section says how many cards it
              holds only when it holds none. */}
          {(flow.type !== "guide" || !n) && (
            <span className="text-xs whitespace-nowrap" style={{ color: "var(--muted)" }}>
              {n ? `${n} task${n === 1 ? "" : "s"}` : (flow.type === "guide" ? "Nothing here yet" : "No tasks yet")}
            </span>
          )}

          {/* The PIN. Locked, anyone who may see the section can ask to open
              it; open, whoever set it can change it or take it off. */}
          {item.lock?.on && (
            <button onClick={() => setPinModal({
              mode: item.locked ? "open" : "manage", flowId: flow.id, sectionId: item.id, label: item.label,
              canManage: manages, restricted: !!item.restricted, hasLock: true,
            })}
              disabled={busy || (item.restricted && !manages)}
              title={item.locked ? "Locked — enter the PIN to open it" : "Locked with a PIN"}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold whitespace-nowrap"
              style={{ border: "1px solid rgba(224,169,60,.4)", color: "#E0A93C", background: "rgba(224,169,60,.1)" }}>
              {item.locked ? <Lock size={11} /> : <Unlock size={11} />} {item.locked ? "Locked" : "PIN set"}
            </button>
          )}

          {chosen && !item.restricted && (
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold whitespace-nowrap"
              title="Only the chosen departments and people can see this section"
              style={{ border: "1px solid var(--border)", color: "var(--muted)" }}>
              <Users size={11} /> Limited
            </span>
          )}
          {item.alongside && laneCount > 1 && !onAddRoute && (
            <span className="rounded-full px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap"
              style={{ border: "1px solid rgba(229,62,48,.35)", color: "#F0784B", background: "rgba(229,62,48,.08)" }}>alongside</span>
          )}
          {/* One more route out of the same question. */}
          {onAddRoute && (
            <button onClick={onAddRoute} title="Add another route out of this question"
              className="tp-ib inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap"
              style={{ border: "1px solid rgba(224,169,60,.4)", color: "#E0A93C", background: "rgba(224,169,60,.1)" }}>
              <Plus size={11} /> Route
            </button>
          )}
          <span className="tp-sec-line flex-1 min-w-[18px]" style={{ height: 1, background: "var(--border)" }} />

          {manages && !item.restricted && (
            <>
              <button onClick={() => setAccessModal({
                flowId: flow.id, sectionId: item.id, label: item.label, dept: item.dept,
                mode: item.access?.mode === "chosen" ? "chosen" : "all",
                depts: [...(item.access?.depts || [])], people: [...(item.access?.people || [])],
              })}
                title="Who can see this section" className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg tp-tool"
                style={{ color: chosen ? "#E0A93C" : "var(--text-2)" }}><Users size={14} /></button>
              {!item.lock?.on && (
                <button onClick={() => setPinModal({ mode: "manage", flowId: flow.id, sectionId: item.id, label: item.label, canManage: true })}
                  title="Lock this section with a PIN" className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg tp-tool"
                  style={{ color: "var(--text-2)" }}><Lock size={14} /></button>
              )}
            </>
          )}

          {!item.restricted && (
            <button onClick={() => setSectionModal({ mode: "edit", section: { ...item } })} className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg tp-tool" style={{ color: "var(--text-2)" }}><Pencil size={14} /></button>
          )}
          {!item.restricted && (
            <button onClick={() => askRemove(item)} className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg tp-tool" style={{ color: "#E5536E" }}><Trash2 size={14} /></button>
          )}
        </div>
      );
  };

  /* While something is being dragged, every card grows a landing strip on its
     right. It takes real space in the row rather than floating over the edge,
     which is what made the first version impossible to hit. Dropping on it
     puts the card in a column next to that one. */
  const besideTarget = (index) => (
    <div key={`beside-${index}`}
      onDragOver={(e) => {
        e.preventDefault(); e.stopPropagation();
        e.dataTransfer.dropEffect = drag?.kind === "item" ? "move" : "copy";
        if (dropAt !== null) setDropAt(null);
        if (besideAt !== index) setBesideAt(index);
      }}
      onDragLeave={() => setBesideAt((v) => (v === index ? null : v))}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); dropBeside(index); }}
      className="flex flex-col items-center justify-center text-[11px] font-semibold text-center"
      style={{
        flex: "0 0 128px", alignSelf: "stretch", minHeight: 104, borderRadius: 16,
        border: `2px dashed ${besideAt === index ? "#E53E30" : "var(--border)"}`,
        background: besideAt === index ? "rgba(229,62,48,.12)" : "transparent",
        color: besideAt === index ? "#E53E30" : "var(--faint)",
        transition: "background .12s ease",
      }}>
      <Plus size={18} />
      <span className="mt-1 px-2 leading-tight">Column<br />beside this</span>
    </div>
  );

  /* What stands in place of a section's cards when they are not drawn. The
     count comes from the playbook itself, so a section someone may not read
     still shows how much work is in it. */
  const laneStrip = (section, reason, count) => {
    const label = count === 1 ? "1 task" : `${count} tasks`;
    const open = () => {
      if (reason === "folded") toggleCollapsed(section.id);
      else if (reason === "locked") setPinModal({
        mode: "open", flowId: flow.id, sectionId: section.id, label: section.label,
        canManage: managesSection(section),
      });
    };
    return (
      <div onClick={reason === "restricted" ? undefined : open}
        className="tp-strip flex items-center gap-2.5 rounded-2xl px-4 py-3 text-xs font-medium"
        style={{
          marginBottom: ROW_GAP,
          border: `1px ${reason === "folded" ? "solid" : "dashed"} var(--border)`,
          color: "var(--muted)",
          background: reason === "restricted" ? "transparent" : "var(--col)",
          cursor: reason === "restricted" ? "default" : "pointer",
        }}>
        {reason === "folded" ? <ChevronRight size={14} /> : <Lock size={14} />}
        {reason === "restricted"
          ? <span>{label} in this section. You do not have access to it.</span>
          : reason === "locked"
            ? <span>{label}, locked. Enter the PIN to open this section.</span>
            : <span>{label} hidden. Click to show them again.</span>}
      </div>
    );
  };

  /* gapBelow is the room between this row and the next: the usual spacer, or
     the taller connector when a decision's answers come next. The rail line
     reaches across it so the markers stay joined all the way down. */
  const stepRow = (item, i, gapBelow = ROW_GAP) => {
    /* A card from a section this person may not read. It keeps its place and
       its number so the board still matches everyone else's. */
    if (item.locked) {
      return (
        <div key={item.id} className="flex gap-3.5">
          <div className="flex-1 min-w-0 rounded-2xl px-4 py-3.5 flex items-center gap-2 text-xs font-medium"
            style={{ border: "1px dashed var(--border)", color: "var(--faint)" }}>
            <Lock size={13} /> Hidden
          </div>
        </div>
      );
    }
    const num = stepNo[item.id];
    const st = statusById[item.status] || FALLBACK_STATUS;
    const dp = deptById[item.dept];
    const ty = (libs[item.dept]?.types || []).find((t) => t.id === item.type);
    /* Same fallback the exported picture uses: a step with no description of
       its own borrows the one from the plug it came from. */
    const plug = (libs[item.dept]?.templates || []).find((t) => t.id === item.templateId);
    const desc = item.desc || plug?.desc || "";
    // Optional. A step with none of its own shows the plug's, the way the description does.
    const tools = item.tools?.length ? item.tools : (plug?.tools || []);
    const isDone = item.status === doneStatus;
    /* The playbook's own setting decides, until someone opens or closes this
       one step, which is remembered for as long as the board is open. */
    const open = Object.prototype.hasOwnProperty.call(expanded, item.id)
      ? !!expanded[item.id]
      : !!flow.subtasksOpen;
    const people = item.assignees.map((id) => peopleById[id]).filter(Boolean);
    const subDone = item.subtasks.filter((t) => t.done).length;
    const pct = item.subtasks.length ? Math.round((subDone / item.subtasks.length) * 100) : null;
    const target = schedule[item.id]?.end;
    const late = target && !isDone && running && target.getTime() < Date.now();
    const last = !flow.items.slice(i + 1).some((x) => x.kind === "step");
    const roster = (meta?.people || []).filter((p) => p.dept === item.dept);

    /* A guide's card is for reading: no status, dates, owners or subtasks.
       It shows what the card says, its pictures, its links and its tools,
       and says plainly whether it is a step or a decision. */
    if (flow.type === "guide") {
      const decision = !!item.decision;
      const accent = decision ? "#E0A93C" : "#F0784B";
      const pics = item.images || [];
      /* A guide is read by following the routes, not by counting down a list,
         so its cards carry no numbered marker and no rail beside them: the
         connectors already say what follows what. */
      return (
        <div key={item.id} data-idx={i} className="flex gap-3.5">
          <div className="flex-1 min-w-0 pb-0.5">
            {/* Dropped onto this card, the thing being dragged becomes a
                route out of it, which is how a branch is drawn by hand. */}
            <div draggable
              onDragStart={(e) => { if (e.target.closest("input,select,textarea,a,button,[data-detail]")) { e.preventDefault(); return; } setDrag({ kind: "item", id: item.id }); }}
              onDragEnd={() => { setDrag(null); setRouteAt(null); }}
              onDragOver={(e) => {
                if (!drag || (drag.kind === "item" && drag.id === item.id)) return;
                e.preventDefault(); e.stopPropagation();
                e.dataTransfer.dropEffect = drag.kind === "item" ? "move" : "copy";
                if (routeAt !== item.id) setRouteAt(item.id);
              }}
              onDragLeave={() => setRouteAt((v) => (v === item.id ? null : v))}
              onDrop={(e) => {
                if (!drag || (drag.kind === "item" && drag.id === item.id)) return;
                e.preventDefault(); e.stopPropagation(); dropRoute(item);
              }}
              className="tp-card rounded-2xl px-4 py-3.5 group"
              style={{
                ...panel, opacity: drag?.id === item.id ? 0.35 : 1,
                ...(decision ? { border: "1px dashed #E0A93C", background: "rgba(224,169,60,0.06)" } : {}),
                ...(routeAt === item.id
                  ? { border: "2px solid #E0A93C", background: "rgba(224,169,60,.16)" }
                  : {}),
              }}>
              {routeAt === item.id && (
                <p className="text-[11px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "#E0A93C" }}>
                  Drop to make a route out of this card
                </p>
              )}

              <div className="flex items-center gap-2">
                <span className="shrink-0" style={{ color: "var(--faint)", cursor: "grab" }}><GripVertical size={16} /></span>
                <Chip color={accent} soft={decision ? "rgba(224,169,60,0.15)" : "var(--col)"}>{decision ? "Decision" : "Step"}</Chip>
                {dp && <Chip color={dp.color} soft={`${dp.color}1F`}>{dp.name}</Chip>}
                <span className="ml-auto flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                  {/* Splits this card into routes, however deep in the guide
                      it already sits. */}
                  <button onClick={() => addRoutes(item)} title="Split into routes"
                    className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "#E0A93C" }}><Split size={14} /></button>
                  {/* Comes off whatever points at it, without being deleted. */}
                  {wired && hooked?.has(item.id) && (
                    <button onClick={() => unhook(item.id)} title="Take this card off the line into it"
                      className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "var(--text-2)" }}><Unlink size={14} /></button>
                  )}
                  <button onClick={() => setStepModal({ mode: "edit", step: JSON.parse(JSON.stringify(item)) })} className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "var(--text-2)" }}><Pencil size={14} /></button>
                  <button onClick={() => askRemove(item)} className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "#E5536E" }}><Trash2 size={14} /></button>
                </span>
              </div>

              <div className="pl-6 mt-2">
                <p className="text-[15px] font-semibold leading-snug" style={{ color: "var(--text)" }}>{item.title || "Untitled card"}</p>
                {item.desc && <p className="text-[13px] leading-relaxed mt-1.5 whitespace-pre-wrap" style={{ color: "var(--text-2)" }}>{item.desc}</p>}
                {item.notes && <p className="text-[13px] leading-relaxed mt-2.5 rounded-xl px-3 py-2.5 whitespace-pre-wrap" style={{ background: "var(--col)", color: "var(--text-2)" }}>{item.notes}</p>}

                {pics.length > 0 && (
                  <div data-detail className="grid gap-2.5 mt-3" style={{ gridTemplateColumns: `repeat(${Math.min(pics.length, 3)}, minmax(0, 1fr))` }}>
                    {pics.map((im, ii) => (
                      <a key={ii} href={im.url} target="_blank" rel="noopener noreferrer" className="block rounded-xl overflow-hidden" style={{ background: "var(--col)", border: "1px solid var(--border)" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={im.url} alt={im.caption || ""} loading="lazy" style={{ width: "100%", maxHeight: 260, objectFit: "cover", display: "block" }} />
                        {im.caption && <span className="block px-2.5 py-1.5 text-xs" style={{ color: "var(--muted)" }}>{im.caption}</span>}
                      </a>
                    ))}
                  </div>
                )}

                {tools.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap mt-3">
                    {tools.map((t, ti) => <ToolChip key={ti} tool={t} />)}
                  </div>
                )}

                {item.links.length > 0 && (
                  <div data-detail className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3">
                    {item.links.map((l, li) => (
                      <a key={li} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm hover:underline" style={{ color: "#3E8ED0" }}>
                        <Link2 size={13} /> {l.label}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div key={item.id} data-idx={i} className="flex gap-3.5">
        {!flow.hideDates && (
        <div className="shrink-0 text-right" style={{ width: 54, paddingTop: 2, lineHeight: 1.15, opacity: running ? 1 : 0.5 }}
          title={running ? "Target finish" : "Projected — play the playbook to set real dates"}>
          {target && (
            <>
              <span className="block text-[10.5px] font-semibold" style={{ color: "var(--muted)" }}>{MONTHS[target.getMonth()]}</span>
              <span className="block text-lg font-bold tracking-tight" style={{ color: late ? "#E5536E" : isDone ? "#3FA37A" : "var(--text)" }}>{target.getDate()}</span>
              <span className="block text-[10.5px] mt-0.5" style={{ color: late ? "#E5536E" : "var(--muted)" }}>{fmtTime(target)}</span>
            </>
          )}
        </div>
        )}

        {/* Only the card that carries the row's number gets a rail. Leaving an
            empty one behind is what pushed side-by-side cards apart. */}
        {num ? (
          <div className="shrink-0 flex flex-col items-center" style={{ width: 30 }}>
            <StepMarker num={num} color={st.color} done={isDone} check={isDone} />
            {/* The negative margin carries the line down through the gap below
                the row, so it runs into the next number rather than stopping
                at the bottom of this card. */}
            {!last && <span className="flex-1" style={{ width: 2, background: "var(--grid)", minHeight: 14, marginBottom: -gapBelow }} />}
          </div>
        ) : null}

        <div className="flex-1 min-w-0 pb-0.5">
          <div draggable
            onDragStart={(e) => { if (e.target.closest("input,select,textarea,a,button,[data-detail]")) { e.preventDefault(); return; } setDrag({ kind: "item", id: item.id }); }}
            onDragEnd={() => setDrag(null)}
            onClick={(e) => { if (e.target.closest("button,select,input,textarea,a,[data-detail]")) return; setStatusMenu(null); setSubPicker(null); setExpanded((x) => ({ ...x, [item.id]: !open })); }}
            className="tp-card rounded-2xl px-4 py-3.5 group cursor-pointer" style={{ ...panel, opacity: drag?.id === item.id ? 0.35 : 1 }}>

            <div className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0" style={{ color: "var(--faint)", cursor: "grab" }}><GripVertical size={16} /></span>
              {/* Optional: a step with no priority set simply has no pill. */}
              {PRI[item.priority] && (
                <Chip color={PRI[item.priority].color} soft={PRI[item.priority].soft}>{PRI[item.priority].name}</Chip>
              )}
              <span className="ml-auto flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                <button onClick={() => setStepModal({ mode: "edit", step: JSON.parse(JSON.stringify(item)) })} className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "var(--text-2)" }}><Pencil size={14} /></button>
                <button onClick={() => askRemove(item)} className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "#E5536E" }}><Trash2 size={14} /></button>
              </span>
            </div>

            {/* The pill sat right on top of the title, so the title block
                keeps its own distance from whatever is above it. */}
            <div className="pl-6 mt-2">
              <p className="text-[14.5px] font-semibold leading-snug" style={{ color: "var(--text)", textDecoration: isDone ? "line-through" : "none" }}>{item.title || "Untitled step"}</p>
              {desc && <p className="text-xs leading-relaxed mt-1 line-clamp-2" style={{ color: "var(--muted)" }}>{desc}</p>}

              {tools.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap mt-2">
                  {tools.map((t, ti) => <ToolChip key={ti} tool={t} />)}
                </div>
              )}

              {/* Subtasks and progress share one line; a step without subtasks has neither. */}
              {item.subtasks.length > 0 && (
                <button onClick={() => setExpanded((x) => ({ ...x, [item.id]: !open }))} className="flex items-center gap-2.5 w-full min-w-0 mt-3 text-xs" style={{ color: "var(--text-2)" }}>
                  <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0">
                    {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Subtasks <span className="font-semibold tabular-nums">{subDone}/{item.subtasks.length}</span>
                  </span>
                  <span className="rounded-full overflow-hidden" style={{ flex: "1 1 0", minWidth: 0, height: 6, background: "var(--grid)" }}>
                    <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: st.color, transition: "width .25s ease" }} />
                  </span>
                  <span className="font-semibold tabular-nums shrink-0" style={{ color: "var(--text)" }}>{pct}%</span>
                </button>
              )}

              <div className="flex items-center gap-2 flex-wrap mt-3">
                {dp && <Chip color={dp.color} soft={`${dp.color}1F`}>{dp.name}</Chip>}
                {ty && <Chip outline>{ty.name}</Chip>}
                <Chip><Clock size={11} /> {fmtDuration(item.duration)}</Chip>
                {isDone && item.doneAt && <Chip color="#3FA37A" soft="rgba(63,163,122,0.14)"><Check size={11} /> Completed {fmtDay(item.doneAt)}</Chip>}
                <span className="ml-auto relative">
                  <button onClick={() => setStatusMenu(statusMenu === item.id ? null : item.id)}
                    className="inline-flex items-center gap-1.5 rounded-full pl-3 pr-2.5 py-1 text-xs font-medium"
                    style={{ background: st.soft || "var(--col)", color: st.color, border: `1px solid ${st.color}33` }}>
                    {st.name} <ChevronDown size={12} />
                  </button>
                  {statusMenu === item.id && (
                    <span className="absolute right-0 z-30 mt-1.5 rounded-xl p-1.5 grid gap-0.5 shadow-xl" style={{ ...panel, minWidth: 160 }}>
                      {statuses.map((s) => (
                        <button key={s.id} onClick={() => setStatus(item, s.id)} className="tp-row flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs text-left w-full"
                          style={s.id === item.status ? { background: "var(--col)", color: "var(--text)", fontWeight: 600 } : { color: "var(--text-2)" }}>
                          <span className="h-2 w-2 rounded-full shrink-0" style={{ background: s.color }} /> {s.name}
                        </button>
                      ))}
                    </span>
                  )}
                </span>
              </div>

              <div className="flex items-center gap-2.5 mt-3 pt-2.5" style={{ borderTop: "1px solid var(--border)" }}>
                <Avatars list={people} />
                <span className="ml-auto flex items-center gap-3 text-xs" style={{ color: "var(--muted)" }}>
                  <span className="inline-flex items-center gap-1.5"><Link2 size={12} /> {item.links.length}</span>
                  <span className="inline-flex items-center gap-1.5"><Pencil size={12} /> {item.notes ? 1 : 0}</span>
                </span>
              </div>

              {open && (
                <div data-detail className="mt-3.5 pt-3.5 grid gap-2.5 text-sm" style={{ borderTop: "1px solid var(--border)", color: "var(--text-2)" }}>
                  <div className="grid gap-0.5">
                    {item.subtasks.map((task, ti) => {
                      const on = Array.isArray(task.assignees) ? task.assignees : [];
                      const people = on.map((id) => peopleById[id]).filter(Boolean);
                      return (
                        <div key={task.id} className="flex items-center gap-2.5 px-1 py-1 rounded-lg relative"
                          /* Dropping a subtask on another puts it in that place. The
                             grip is what starts it, so writing in the title never does. */
                          onDragOver={(e) => { if (subDrag?.stepId === item.id) { e.preventDefault(); e.stopPropagation(); } }}
                          onDrop={(e) => {
                            if (subDrag?.stepId !== item.id) return;
                            e.preventDefault(); e.stopPropagation();
                            moveSub(item, subDrag.index, ti);
                            setSubDrag(null);
                          }}
                          style={{ opacity: subDrag?.stepId === item.id && subDrag.index === ti ? 0.35 : 1 }}>

                          <span draggable
                            onDragStart={(e) => { e.stopPropagation(); setSubDrag({ stepId: item.id, index: ti }); }}
                            onDragEnd={() => setSubDrag(null)}
                            className="shrink-0" title="Drag to reorder"
                            style={{ color: "var(--faint)", cursor: "grab", touchAction: "none" }}>
                            <GripVertical size={14} />
                          </span>

                          <button onClick={() => toggleSub(item, task)} title={task.done ? "Mark not done" : "Mark done"}
                            className="rounded-md flex items-center justify-center shrink-0"
                            style={{ height: 17, width: 17, ...(task.done ? { background: "#3FA37A", border: "1.5px solid #3FA37A", color: "#fff" } : { border: "1.5px solid var(--faint)" }) }}>
                            {task.done && <Check size={11} />}
                          </button>

                          {/* The title is editable where it sits, so a typo is not a trip through a dialog. */}
                          <input defaultValue={task.title} key={task.title} maxLength={160}
                            onBlur={(e) => renameSub(item, task, e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                            className="flex-1 min-w-0 bg-transparent outline-none text-[13px]"
                            style={{ textDecoration: task.done ? "line-through" : "none", color: task.done ? "var(--muted)" : "var(--text-2)" }} />

                          <button onClick={() => setSubPicker(subPicker === task.id ? null : task.id)}
                            title={people.length ? people.map((m) => m.name).join(", ") : "Assign this subtask"}
                            className="flex items-center shrink-0" style={{ padding: people.length ? "0 2px" : 0 }}>
                            {people.length ? people.slice(0, 3).map((m, k) => (
                              <span key={m.id} className="rounded-full flex items-center justify-center text-[9px] font-semibold"
                                style={{ height: 22, width: 22, background: m.c, color: "#fff", marginLeft: k ? -7 : 0, border: "2px solid var(--card)" }}>{m.i}</span>
                            )) : (
                              <span className="rounded-full flex items-center justify-center"
                                style={{ height: 22, width: 22, border: "1.5px dashed var(--faint)", color: "var(--faint)" }}><Plus size={11} /></span>
                            )}
                            {people.length > 3 && <span className="text-[10px] font-semibold ml-1" style={{ color: "var(--muted)" }}>+{people.length - 3}</span>}
                          </button>

                          {subPicker === task.id && (
                            <span className="absolute right-0 top-full z-30 mt-1 rounded-xl p-1.5 grid gap-0.5 shadow-xl" style={{ ...panel, minWidth: 190, maxHeight: 230, overflowY: "auto" }}>
                              {roster.map((m) => {
                                const picked = on.includes(m.id);
                                return (
                                  <button key={m.id} onClick={() => toggleSubAssignee(item, task, m.id)}
                                    className="tp-row flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left"
                                    style={{ color: "var(--text-2)", background: picked ? "var(--col)" : "transparent" }}>
                                    <span className="rounded-full flex items-center justify-center text-[8px] font-semibold shrink-0" style={{ height: 19, width: 19, background: m.c, color: "#fff" }}>{m.i}</span>
                                    <span className="flex-1 min-w-0 truncate">{m.name}</span>
                                    {picked && <Check size={12} style={{ color: "#3FA37A" }} />}
                                  </button>
                                );
                              })}
                              {!roster.length && <span className="px-2 py-1.5 text-xs" style={{ color: "var(--muted)" }}>No one in that department yet.</span>}
                            </span>
                          )}
                        </div>
                      );
                    })}
                    {!item.subtasks.length && <p className="text-[13px]" style={{ color: "var(--muted)" }}>No subtasks yet.</p>}
                  </div>

                  <div className="flex gap-2">
                    <input value={subDraft[item.id] || ""} onChange={(e) => setSubDraft((d) => ({ ...d, [item.id]: e.target.value }))}
                      onKeyDown={(e) => e.key === "Enter" && addSub(item)} placeholder="Add a subtask and press Enter"
                      className="flex-1 rounded-lg px-3 py-1.5 text-[13px] outline-none" style={field} />
                    <button onClick={() => addSub(item)} className="tp-ib rounded-lg px-3 text-sm font-medium" style={field}>Add</button>
                  </div>

                  {item.notes && <p className="rounded-xl px-3 py-2.5 whitespace-pre-wrap" style={{ background: "var(--col)" }}>{item.notes}</p>}
                  {item.links.map((l, li) => (
                    <a key={li} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm hover:underline" style={{ color: "#3E8ED0" }}>
                      <Link2 size={13} /> {l.label}
                    </a>
                  ))}
                  <button onClick={() => duplicateStep(item)} className="tp-ib justify-self-start rounded-lg px-3 py-1.5 text-xs font-medium" style={{ color: "var(--text-2)" }}>Duplicate step</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };


  return (
    <div style={{ maxWidth: flow.type === "guide" ? "none" : 1120 }}>
      {flow.desc && <p className="text-sm leading-relaxed mb-3" style={{ color: "var(--text-2)", maxWidth: "62ch" }}>{flow.desc}</p>}
      <p className="text-xs leading-relaxed mb-4" style={{ color: "var(--muted)", maxWidth: "70ch" }}>
        Targets follow the SII work week — Mon to Fri 8:00 AM to 6:36 PM, last working day of the week 7:00 AM to 5:36 PM, breaks excluded.
        Philippine holidays are skipped{hols ? `: next up ${hols}` : ""}.
      </p>

      {!flow.items.length && (
        <div className="rounded-2xl px-5 py-10 text-center text-sm mb-2" style={{ border: "2px dashed var(--border)", color: "var(--muted)" }}>
          Drag a plug in from the library, or add a step below.
        </div>
      )}

      {/* A guide is a board: cards where they were put, with lines between
          them. Everything below is how a playbook is drawn, in rows. */}
      {flow.type === "guide" ? (
        <GuideBoard
          steps={boardSteps}
          lines={flow.lines || []}
          editable
          height="calc(100vh - 290px)"
          renderCard={boardCard}
          onMoveMany={moveCards}
          onConnect={(from, to) => connect(from, to, { verb: "drew a line from", subject: byId(from)?.title || "", kind: "edit" })}
          onDelete={deleteFromBoard}
          onUndo={undoDelete}
          onAddAt={addCardAt}
          onLabel={labelLine}
        />
      ) : (<>

      {zone(0)}

      {stages.map((stage, si) => {
        const fanned = stage.lanes.length > 1;
        /* The band below is reached by a line out of this stage, so this
           stage ends flush: a spacer under its last card would cut it. */
        const feedsRoutes = flow.type === "guide" && (stages[si + 1]?.lanes.length || 0) > 1;
        /* And out of one column of it in particular: the one whose last card
           is the question that band is named after. That column carries the
           line down to the foot of the band, so nothing is left unjoined. */
        const askedBelow = feedsRoutes
          ? bandRoute(stages[si + 1].lanes.map((ln) => ln.section?.label || "")) : "";
        const tailLane = !askedBelow || !fanned ? -1 : stage.lanes.findIndex((ln) =>
          String(ln.steps[ln.steps.length - 1]?.item?.title || "").trim() === askedBelow);
        /* In a guide, lanes are the routes out of a decision rather than work
           running at the same time: the connector above says which decision,
           and nothing here is scheduled or boxed. */
        const routes = flow.type === "guide" && fanned;
        /* An imported band names every lane "<question> > <answer>", so the
           question is shown once on the band and each lane keeps its answer. */
        const asked = bandRoute(stage.lanes.map((ln) => ln.section?.label || ""));
        /* Which column above the question sits in, so the connector comes down
           out of that card rather than down the middle of the page. */
        const previous = stages[si - 1];
        const outOf = (() => {
          if (!routes || !asked || !previous || previous.lanes.length < 2) return null;
          const k = previous.lanes.findIndex((ln) =>
            String(ln.steps[ln.steps.length - 1]?.item?.title || "").trim() === asked);
          if (k < 0) return null;
          return { index: k, count: previous.lanes.length, gap: 14, pad: flow.type === "guide" ? 0 : 14 };
        })();
        const slowest = stage.lanes
          .flatMap((ln) => ln.steps.map(({ item }) => schedule[item.id]?.end).filter(Boolean))
          .sort((a, b) => b.getTime() - a.getTime())[0];
        const startsAt = stage.lanes
          .flatMap((ln) => ln.steps.map(({ item }) => schedule[item.id]?.start).filter(Boolean))
          .sort((a, b) => a.getTime() - b.getTime())[0];

        /* The band scrolls sideways, which would clip a heading floating above
           a column, so the row keeps room for one at the top and takes the
           same amount back off its margin. */
        const lanes = (
          <div className={fanned ? "tp-stage" : undefined} style={fanned
            ? {
              display: "flex", gap: 14, overflowX: "auto",
              alignItems: tailLane >= 0 ? "stretch" : "flex-start",
              ...(routes ? { paddingTop: 48, marginTop: -48 } : {}),
            }
            : undefined}>
            {stage.lanes.map((lane, li) => {
              /* Three ways a section's cards are not drawn: this person folded
                 it away, it is locked behind a PIN they have not entered, or
                 it is not theirs to see. Only the first is their own doing. */
              const sec = lane.section;
              const away = sec && (sec.restricted ? "restricted" : sec.locked ? "locked" : collapsed[sec.id] ? "folded" : "");
              /* The rail runs from the first number to the last, so it carries
                 on past a section heading, and past a section put away, rather
                 than restarting at every heading. */
              const numbersAbove = flow.items.slice(0, lane.index).some((x) => x.kind === "step");
              const numbersBelow = flow.items.slice(lane.index).some((x) => x.kind === "step");
              const carries = flow.type !== "guide" && !fanned && numbersAbove && numbersBelow;
              const railThrough = carries ? (
                <span aria-hidden="true" style={{
                  position: "absolute", left: 14, top: 0, bottom: 0, width: 2, background: "var(--grid)",
                }} />
              ) : null;
              return (
              <div key={lane.section?.id || `lane${lane.index}`} className={fanned ? "tp-stage-lane" : undefined}
                style={fanned
                  ? { flex: "1 1 0", minWidth: 300, position: "relative", display: "flex", flexDirection: "column" }
                  : undefined}>
                {/* A route's heading would cut the connector, so it waits above
                    the column until the column is pointed at, and brings its
                    controls with it. */}
                {routes && !wired && lane.section && (
                  <div className="tp-lanehead rounded-xl px-2" style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
                    {sectionRow(lane.section, lane.index, stage.lanes.length,
                      laneName(lane.section.label, asked), () => addRouteLane(stage))}
                  </div>
                )}
                <div style={{ position: "relative" }}>
                  {railThrough}
                  {lane.section && !routes && (wired
                    ? (<p className="text-[13px] font-semibold pt-4 pb-3" style={{ color: "var(--text-2)" }}>{lane.section.label}</p>)
                    : sectionRow(lane.section, lane.index, stage.lanes.length, laneName(lane.section.label, asked)))}
                </div>
                {away ? (
                  <div style={{ position: "relative" }}>
                    {railThrough}
                    {laneStrip(sec, away, lane.steps.length)}
                  </div>
                ) : (<>
                {/* A route column starts at its first card: the connector
                    above has to land on it, so no spacer comes between. */}
                <div style={{ position: "relative" }}>
                  {railThrough}
                  {!routes && zone(lane.index + 1)}
                </div>
                {rowsOf(lane.steps).map((row, ri, allRows) => {
                  const nextRow = allRows[ri + 1] || [];
                  const branches = flow.type === "guide" && row.length === 1 && !!row[0].item.decision && nextRow.length > 1;
                  const line = (
                    <div className={flow.type === "guide" ? "tp-fan tp-norail" : "tp-fan"}>
                      {row.map(({ item, index }) => (
                        <Fragment key={item.id}>
                          <div className="tp-fan-cell">{stepRow(item, index, branches ? BRANCH_H : ROW_GAP)}</div>
                          {/* A guide branches by dropping a card onto a card,
                              so there is no "beside" target to compete with it
                              and squeeze the cards while a drag is on. */}
                          {drag && drag.id !== item.id && flow.type !== "guide" && besideTarget(index)}
                        </Fragment>
                      ))}
                    </div>
                  );
                  return (
                    <Fragment key={row[0].item.id}>
                      {line}
                      {branches && <BranchConnector count={nextRow.length} rail={0} />}
                      {/* The decision connector already occupies the full
                          gap to its branch cards. Do not add the normal 18px
                          row spacer after it; keep the drop target expandable
                          while dragging. */}
                      {zone(row[row.length - 1].index + 1,
                        branches || (feedsRoutes && ri === allRows.length - 1) ? 0 : ROW_GAP)}
                    </Fragment>
                  );
                })}
                </>)}
                {li === tailLane && (
                  <span aria-hidden="true" style={{
                    flex: "1 1 auto", width: 2, minHeight: 0, alignSelf: "center",
                    background: BRANCH_COLOR, marginBottom: -1,
                  }} />
                )}
              </div>
              );
            })}
          </div>
        );

        if (!fanned) return <Fragment key={`st${si}`}>{lanes}</Fragment>;

        /* A fanned stage is drawn as one band, so it reads as a single moment
           in the playbook rather than as three separate sections. In a guide
           the same band holds the routes out of a decision, and says so. */
        return (
          <div key={`st${si}`} className="mb-2">
            {/* the decision's line, dropping into each route */}
            {routes && <BranchConnector count={stage.lanes.length} gap={14} pad={0} rail={0} from={outOf} />}
            {/* Work running at the same time is boxed. Routes are not: the
                connector above already says they belong together. */}
            <div className={routes ? undefined : "rounded-2xl p-3.5"}
              style={routes
                ? undefined
                : { border: "1px dashed rgba(229,62,48,.3)", background: "rgba(229,62,48,.035)" }}>
              {!routes && (
                <p className="flex items-center gap-2.5 text-[11px] font-bold uppercase tracking-wider mb-3 ml-0.5"
                  style={{ color: "#F0784B" }}>
                  {`${stage.lanes.length} at the same time`}
                  {startsAt && (
                    <span className="font-medium normal-case tracking-normal text-[11.5px]" style={{ color: "var(--muted)" }}>
                      — all start {fmtDay(startsAt)}, {fmtTime(startsAt)}
                    </span>
                  )}
                </p>
              )}
              {lanes}
            </div>
            {!routes && slowest && (
              <div className="flex items-center gap-2.5 mt-3 mb-1 text-[11.5px]" style={{ color: "var(--muted)" }}>
                <span className="flex-1" style={{ height: 1, background: "var(--border)" }} />
                <span>the next step waits for the slowest lane — {fmtDay(slowest)}, {fmtTime(slowest)}</span>
                <span className="flex-1" style={{ height: 1, background: "var(--border)" }} />
              </div>
            )}
          </div>
        );
      })}
      </>)}

      <div className="flex gap-2.5 mt-4">
        <button onClick={() => (flow.type === "guide"
          ? addCardAt(null, null)
          : setStepModal({ mode: "new", index: null, step: blankStep(meta?.activeDept) }))}
          className="tp-ib flex-1 rounded-2xl px-4 py-3 text-sm font-medium flex items-center justify-center gap-2" style={{ border: "1px dashed var(--border)", color: "var(--text-2)" }}>
          <Plus size={16} /> Add a {flow.type === "guide" ? "card" : "step"}
        </button>
        {flow.type !== "guide" && (
          <button onClick={() => setSectionModal({ mode: "new", index: null, section: { kind: "section", id: newId("sec"), label: "", dept: meta?.activeDept || "" } })}
            className="tp-ib rounded-2xl px-5 py-3 text-sm font-medium flex items-center justify-center gap-2" style={{ border: "1px dashed var(--border)", color: "var(--text-2)" }}>
            <Minus size={16} /> Add a section
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- plug library ------------------------------ */

function PlugLibrary({ meta, paletteDept, setPaletteDept, libs, query, setQuery, typeFilter, setTypeFilter, setDrag, onAdd, onBlank, onSection, onManage, onClose }) {
  const lib = libs[paletteDept] || { types: [], templates: [], canEdit: false };
  const q = query.trim().toLowerCase();
  const list = lib.templates.filter((t) => (!typeFilter || t.type === typeFilter) && (!q || t.title.toLowerCase().includes(q) || (t.desc || "").toLowerCase().includes(q)));
  const dept = (meta?.departments || []).find((d) => d.id === paletteDept);

  return (
    <>
      <div className="px-4 pt-4 pb-3.5 shrink-0 grid gap-2.5" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-center gap-2">
          <h2 className="font-semibold text-sm mr-auto" style={{ color: "var(--text)" }}>Plugs</h2>
          <button onClick={onManage} title="Edit this department's plugs" className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "var(--text-2)" }}><Settings size={15} /></button>
          {/* Puts the library away, on a wide screen as much as on a phone. A
              tab against the right edge brings it back. */}
          <button onClick={onClose} title="Hide the plug library" aria-label="Hide the plug library"
            className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg" style={{ color: "var(--text-2)" }}>
            <ChevronRight size={17} />
          </button>
        </div>
        <select value={paletteDept} onChange={(e) => { setPaletteDept(e.target.value); setTypeFilter(""); }} className="w-full rounded-xl px-3 py-2 text-sm font-medium outline-none" style={field}>
          {(meta?.departments || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <div className="flex items-center gap-2 rounded-xl px-3 py-2" style={field}>
          <Search size={15} style={{ color: "var(--muted)" }} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search plugs" className="w-full text-sm outline-none bg-transparent" />
        </div>
        {lib.types.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button onClick={() => setTypeFilter("")} className="tp-pill rounded-full px-2.5 py-1 text-xs font-medium"
              style={typeFilter === "" ? { background: ACCENT, color: ON_ACCENT } : { background: "var(--col)", color: "var(--text-2)" }}>All</button>
            {lib.types.map((t) => (
              <button key={t.id} onClick={() => setTypeFilter(typeFilter === t.id ? "" : t.id)} className="tp-pill rounded-full px-2.5 py-1 text-xs font-medium"
                style={typeFilter === t.id ? { background: ACCENT, color: ON_ACCENT } : { background: "var(--col)", color: "var(--text-2)" }}>{t.name}</button>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3.5 grid gap-2.5 content-start">
        <div draggable onDragStart={() => setDrag({ kind: "blank", dept: paletteDept })} onDragEnd={() => setDrag(null)} onClick={onBlank}
          className="tp-ib rounded-xl px-3 py-2.5 text-sm font-medium flex items-center gap-2.5" style={{ border: "1px dashed var(--border)", color: "var(--text-2)", cursor: "grab" }}>
          <Plus size={15} /> Blank task (not a plug)
        </div>
        <div draggable onDragStart={() => setDrag({ kind: "section", dept: paletteDept })} onDragEnd={() => setDrag(null)} onClick={onSection}
          className="tp-ib rounded-xl px-3 py-2.5 text-sm font-medium flex items-center gap-2.5" style={{ border: "1px dashed var(--border)", color: "var(--text-2)", cursor: "grab" }}>
          <Minus size={15} /> Section divider
        </div>
        <p className="text-[11px] font-semibold pt-1 px-0.5" style={{ color: "var(--muted)" }}>{dept?.name} plugs</p>

        {list.map((tpl) => {
          const ty = lib.types.find((t) => t.id === tpl.type);
          return (
            <div key={tpl.id} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = "copy"; setDrag({ kind: "plug", id: tpl.id, dept: paletteDept }); }}
              onDragEnd={() => setDrag(null)} className="tp-card rounded-xl px-3 py-3" style={{ ...panel, cursor: "grab" }}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 mr-auto">
                  <p className="text-sm font-semibold leading-snug" style={{ color: "var(--text)" }}>{tpl.title}</p>
                  {tpl.desc && <p className="text-xs mt-1 leading-relaxed line-clamp-2" style={{ color: "var(--muted)" }}>{tpl.desc}</p>}
                </div>
                <button onClick={() => onAdd(tpl)} title="Add to the end of the playbook" className="tp-ib h-7 w-7 flex items-center justify-center rounded-lg shrink-0" style={{ color: "var(--text-2)" }}><Plus size={15} /></button>
              </div>
              <div className="flex items-center gap-2 flex-wrap mt-2.5">
                {ty && <Chip outline>{ty.name}</Chip>}
                {PRI[tpl.priority] && <Chip color={PRI[tpl.priority].color} soft={PRI[tpl.priority].soft}>{PRI[tpl.priority].name}</Chip>}
                <Chip><Clock size={11} /> {fmtDuration(tpl.duration)}</Chip>
                {(tpl.tools || []).map((t, ti) => <ToolChip key={ti} tool={t} />)}
              </div>
            </div>
          );
        })}
        {!list.length && <p className="text-sm py-6 text-center" style={{ color: "var(--muted)" }}>{lib.templates.length ? "Nothing matches that search." : "This department has no plugs yet."}</p>}
      </div>
    </>
  );
}

/* --------------------------------- modals ---------------------------------- */

function StepModal({ guide, data, departments, libs, loadLibrary, statuses, people, onClose, onSave }) {
  const [step, setStep] = useState(() => ({
    ...data.step,
    links: (data.step.links || []).map((l) => ({ ...l })),
    tools: (data.step.tools || []).map((t) => ({ ...t })),
    subtasks: (data.step.subtasks || []).map((t) => ({ ...t })),
    images: (data.step.images || []).map((im) => ({ ...im })),
  }));
  const set = (patch) => setStep((s) => ({ ...s, ...patch }));
  const [uploading, setUploading] = useState(0);
  const [imgErr, setImgErr] = useState("");

  /* How wide and how tall a picture actually is, read in the browser from the
     file itself. A picture that cannot be read comes back with nothing, and
     the card falls back to a sensible shape. */
  const imageShape = (file) => new Promise((done) => {
    const src = URL.createObjectURL(file);
    const img = new window.Image();
    const give = (out) => { URL.revokeObjectURL(src); done(out); };
    img.onload = () => give(img.naturalWidth && img.naturalHeight
      ? { w: img.naturalWidth, h: img.naturalHeight } : {});
    img.onerror = () => give({});
    img.src = src;
  });

  /* Straight from the browser to Blob storage, the same way task attachments
     go, so a screenshot of any size never passes through this server. */
  const addImages = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => /^image\//.test(f.type));
    if (!files.length) { setImgErr("Pick an image file."); return; }
    setImgErr("");
    for (const file of files) {
      if (file.size > 15 * 1024 * 1024) { setImgErr(`${file.name} is over 15 MB.`); continue; }
      setUploading((n) => n + 1);
      try {
        const safe = String(file.name || "image").replace(/[^\w.\-]+/g, "_").slice(0, 120);
        const pathname = `sdc/attachments/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`;
        const blob = await uploadToBlob(pathname, file, {
          access: "private", handleUploadUrl: "/api/upload-token", contentType: file.type || undefined,
        });
        const url = `${window.location.origin}/api/attachments/${blob.pathname}`;
        /* The picture's own proportions, read from the file before it is let
           go of. The card is drawn to them, so a board opens with its cards
           already the right height rather than settling once the pictures
           arrive. */
        const shape = await imageShape(file);
        setStep((s) => ({ ...s, images: [...(s.images || []), { url, caption: "", ...shape }].slice(0, 12) }));
      } catch (e) { setImgErr(e?.message || "That image could not be uploaded."); }
      setUploading((n) => n - 1);
    }
  };
  useEffect(() => { if (step.dept && !libs[step.dept]) loadLibrary(step.dept); }, [step.dept, libs, loadLibrary]);

  const types = libs[step.dept]?.types || [];
  const roster = people.filter((p) => !step.dept || p.dept === step.dept);

  const save = () => {
    const title = (step.title || "").trim();
    if (!title) return;
    const was = data.step; const changed = [];
    if (was.title !== title) changed.push("title");
    if (was.dept !== step.dept) changed.push("department");
    if (was.type !== step.type) changed.push("type");
    if (was.priority !== step.priority) changed.push("priority");
    if (was.duration.value !== step.duration.value || was.duration.unit !== step.duration.unit
      || (was.duration.max || 0) !== (step.duration.max || 0)) changed.push("duration");
    if (was.status !== step.status) changed.push("status");
    if ((was.assignees || []).join() !== (step.assignees || []).join()) changed.push("assignees");
    if (was.desc !== step.desc || was.notes !== step.notes) changed.push("details");
    if ((was.links || []).length !== step.links.filter((l) => (l.url || "").trim()).length) changed.push("links");
    if ((was.tools || []).map((t) => t.url).join() !== normalizeTools(step.tools).map((t) => t.url).join()) changed.push("tools");
    if ((was.subtasks || []).length !== step.subtasks.filter((t) => (t.title || "").trim()).length) changed.push("subtasks");
    if (!!was.decision !== !!step.decision) changed.push("card type");
    if ((was.images || []).map((x) => x.url + x.caption).join() !== (step.images || []).map((x) => x.url + x.caption).join()) changed.push("images");
    onSave({ ...step, images: (step.images || []).filter((x) => (x.url || "").trim()), links: step.links.filter((l) => (l.url || "").trim()),
      tools: normalizeTools(step.tools), subtasks: step.subtasks.filter((t) => (t.title || "").trim()) }, changed);
  };

  return (
    <Modal title={data.mode === "edit" ? "Edit step" : "New step"} onClose={onClose}>
      <div className="p-5 space-y-4">
        <input autoFocus value={step.title} onChange={(e) => set({ title: e.target.value })} placeholder="Step title"
          className="w-full text-lg outline-none pb-1 bg-transparent" style={{ borderBottom: "2px solid var(--border)", color: "var(--text)" }} />

        {guide && (
          <div>
            <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Card type</span>
            <div className="grid grid-cols-2 gap-2 mt-1.5">
              {[[false, "Step", "Something to do"], [true, "Decision", "A question with different paths"]].map(([val, name, hint]) => {
                const on = !!step.decision === val;
                return (
                  <button key={name} type="button" onClick={() => set({ decision: val })}
                    className="tp-pill rounded-xl px-3 py-2 text-left"
                    style={on ? { background: val ? "rgba(224,169,60,0.15)" : "var(--col)", border: `1px solid ${val ? "#E0A93C" : "#F0784B"}` }
                      : { background: "var(--col)", border: "1px solid var(--border)" }}>
                    <span className="block text-sm font-semibold" style={{ color: on && val ? "#E0A93C" : "var(--text)" }}>{name}</span>
                    <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>{hint}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Department</span>
            <select value={step.dept} onChange={(e) => set({ dept: e.target.value, type: "", assignees: [] })} className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field}>
              <option value="">No department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select></label>
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Task type</span>
            <select value={step.type} onChange={(e) => set({ type: e.target.value })} className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field}>
              <option value="">No type</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></label>
          {!guide && (<>
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Status</span>
            <select value={step.status} onChange={(e) => set({ status: e.target.value })} className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field}>
              {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Priority <span style={{ opacity: 0.7 }}>· optional</span></span>
            <select value={step.priority} onChange={(e) => set({ priority: e.target.value })} className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field}>
              <option value="">No priority</option>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRI[p].name}</option>)}
            </select></label>
          <label className="block">
            <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>
              {Number(step.duration.max) > 0 ? "Duration (low to high)" : "Duration"}
            </span>
            <span className="mt-1 flex gap-2 items-center">
              <input type="number" min="0" max="999" value={step.duration.value}
                onChange={(e) => set({ duration: { ...step.duration, value: Number(e.target.value) } })}
                className="w-full rounded-lg px-3 py-2 text-sm outline-none" style={field} />
              {Number(step.duration.max) > 0 && (
                <input type="number" min="0" max="999" value={step.duration.max}
                  onChange={(e) => set({ duration: { ...step.duration, max: Number(e.target.value) } })}
                  className="w-full rounded-lg px-3 py-2 text-sm outline-none" style={field} />
              )}
              <button type="button"
                title={Number(step.duration.max) > 0 ? "Use a single estimate" : "Add a high estimate"}
                onClick={() => set({ duration: {
                  ...step.duration,
                  max: Number(step.duration.max) > 0 ? 0 : Math.max(1, (Number(step.duration.value) || 1) * 2),
                } })}
                className="tp-ib h-9 w-9 shrink-0 flex items-center justify-center rounded-lg" style={{ color: "var(--text-2)" }}>
                {Number(step.duration.max) > 0 ? <Minus size={14} /> : <Plus size={14} />}
              </button>
            </span>
          </label>
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Unit</span>
            <select value={step.duration.unit} onChange={(e) => set({ duration: { ...step.duration, unit: e.target.value } })} className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field}>
              {UNITS.map((u) => <option key={u.id} value={u.id}>{unitLabel(u.id, step.duration)}</option>)}
            </select></label>
          </>)}
        </div>

        {!guide && (<>
        <div>
          <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Assignees</span>
          <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
            {!roster.length && <span className="text-sm" style={{ color: "var(--muted)" }}>No one listed in that department yet.</span>}
            {roster.map((p) => {
              const on = step.assignees.includes(p.id);
              return (
                <button key={p.id} onClick={() => set({ assignees: on ? step.assignees.filter((a) => a !== p.id) : [...step.assignees, p.id] })}
                  className="tp-pill flex items-center gap-1.5 rounded-full pl-1 pr-2.5 py-1 text-xs font-medium" style={on ? { background: p.c, color: "#fff" } : { background: "var(--col)", color: "var(--text-2)" }}>
                  <span className="h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-semibold" style={{ background: on ? "rgba(255,255,255,0.25)" : p.c, color: "#fff" }}>{p.i}</span>{p.name}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Subtasks</span>
          <div className="space-y-2 mt-1.5">
            {step.subtasks.map((t, i) => (
              <div key={t.id} className="flex items-center gap-2">
                <button onClick={() => set({ subtasks: step.subtasks.map((x, xi) => (xi === i ? { ...x, done: !x.done } : x)) })}
                  className="h-7 w-7 rounded-lg flex items-center justify-center shrink-0" style={t.done ? { background: "#3FA37A", color: "#fff" } : { border: "1px solid var(--border)", color: "var(--faint)" }}><Check size={13} /></button>
                <input value={t.title} onChange={(e) => set({ subtasks: step.subtasks.map((x, xi) => (xi === i ? { ...x, title: e.target.value } : x)) })}
                  placeholder="Subtask" className="flex-1 rounded-lg px-3 py-2 text-sm outline-none" style={field} />
                <select value={t.assignee || ""} onChange={(e) => set({ subtasks: step.subtasks.map((x, xi) => (xi === i ? { ...x, assignee: e.target.value } : x)) })}
                  className="rounded-lg px-2 py-2 text-xs outline-none" style={{ ...field, width: 120 }}>
                  <option value="">Unassigned</option>
                  {roster.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button onClick={() => set({ subtasks: step.subtasks.filter((_, xi) => xi !== i) })} className="tp-ib h-8 w-8 flex items-center justify-center rounded-lg shrink-0" style={{ color: "#E5536E" }}><X size={15} /></button>
              </div>
            ))}
            <button onClick={() => set({ subtasks: [...step.subtasks, { id: newId("st"), title: "", done: false, assignee: "" }] })}
              className="tp-ib rounded-lg px-3 py-1.5 text-sm font-medium flex items-center gap-1.5" style={{ color: "var(--text-2)" }}><Plus size={14} /> Add subtask</button>
          </div>
        </div>

        </>)}

        <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Task description</span>
          <textarea value={step.desc} onChange={(e) => set({ desc: e.target.value })} rows={2} placeholder="What this step delivers"
            className="mt-1 w-full rounded-lg px-3 py-2 text-sm resize-none outline-none" style={field} /></label>
        <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Notes</span>
          <textarea value={step.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} placeholder="Specs, reminders, anything the owner needs"
            className="mt-1 w-full rounded-lg px-3 py-2 text-sm resize-none outline-none" style={field} /></label>

        {guide && (
          <div>
            <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Images <span style={{ opacity: 0.7 }}>· screenshots, photos, examples</span></span>
            <div className="grid grid-cols-2 gap-2.5 mt-1.5">
              {(step.images || []).map((im, i) => (
                <div key={im.url + i} className="rounded-xl overflow-hidden" style={{ background: "var(--col)", border: "1px solid var(--border)" }}>
                  <div className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={im.url} alt={im.caption || ""} style={{ width: "100%", height: 110, objectFit: "cover", display: "block" }} />
                    <button type="button" onClick={() => set({ images: step.images.filter((_, xi) => xi !== i) })} title="Remove"
                      className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,.6)", color: "#fff" }}><X size={13} /></button>
                  </div>
                  <input value={im.caption || ""} placeholder="Caption (optional)" maxLength={160}
                    onChange={(e) => set({ images: step.images.map((x, xi) => (xi === i ? { ...x, caption: e.target.value } : x)) })}
                    className="w-full bg-transparent outline-none px-2.5 py-1.5 text-xs" style={{ color: "var(--text-2)" }} />
                </div>
              ))}
              {uploading > 0 && (
                <div className="rounded-xl flex items-center justify-center text-xs" style={{ height: 110, border: "1px dashed var(--border)", color: "var(--muted)" }}>Uploading…</div>
              )}
            </div>
            <label className="tp-ib mt-2 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer" style={{ color: "var(--text-2)" }}>
              <Plus size={14} /> Add images
              <input type="file" accept="image/*" multiple className="hidden" disabled={(step.images || []).length >= 12}
                onChange={(e) => { addImages(e.target.files); e.target.value = ""; }} />
            </label>
            {imgErr && <p className="text-xs mt-1" style={{ color: "#E5536E" }}>{imgErr}</p>}
          </div>
        )}

        {/* Optional. Paste the address of each tool the step is done in and
            the site's own icon shows, on the card and in the export. */}
        <div>
          <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Tools used <span style={{ opacity: 0.7 }}>· optional</span></span>
          <div className="mt-1.5">
            <ToolsEditor tools={step.tools} onChange={(tools) => set({ tools })} />
          </div>
        </div>

        <div>
          <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Links</span>
          <div className="space-y-2 mt-1.5">
            {step.links.map((link, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={link.label} placeholder="Label" onChange={(e) => set({ links: step.links.map((l, li) => (li === i ? { ...l, label: e.target.value } : l)) })}
                  className="w-1/3 rounded-lg px-3 py-2 text-sm outline-none" style={field} />
                <input value={link.url} placeholder="https://" onChange={(e) => set({ links: step.links.map((l, li) => (li === i ? { ...l, url: e.target.value } : l)) })}
                  className="flex-1 rounded-lg px-3 py-2 text-sm outline-none" style={field} />
                <button onClick={() => set({ links: step.links.filter((_, li) => li !== i) })} className="tp-ib h-8 w-8 flex items-center justify-center rounded-lg shrink-0" style={{ color: "#E5536E" }}><X size={15} /></button>
              </div>
            ))}
            <button onClick={() => set({ links: [...step.links, { label: "", url: "" }] })} className="tp-ib rounded-lg px-3 py-1.5 text-sm font-medium flex items-center gap-1.5" style={{ color: "var(--text-2)" }}><Plus size={14} /> Add link</button>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="tp-ib rounded-xl px-4 py-2 text-sm font-medium" style={{ color: "var(--text-2)" }}>Cancel</button>
          <button onClick={save} className="tp-pill rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: ACCENT, color: ON_ACCENT }}>{data.mode === "edit" ? "Save step" : "Add step"}</button>
        </div>
      </div>
    </Modal>
  );
}

/* The products a playbook covers.

   Paste a code, or a whole column from a sheet: one per line, or separated by
   commas or tabs. A line may carry a description after the code, which is how
   a list pasted from the SKU master keeps its names. */
/* One saved SKU, which can be typed over in place. The boxes hold their own
   text while being edited and hand it over on leaving the box or pressing
   Enter, so a change is one write rather than one per keystroke. Escape puts
   the row back as it was. */
function SkuRow({ item, first, onEdit, onRemove }) {
  const read = () => ({
    sku: item.sku,
    name: item.name || "",
    desc: item.desc || "",
    qty: item.qty ? String(item.qty) : "",
  });
  const [draft, setDraft] = useState(read);
  useEffect(() => { setDraft(read()); }, [item.sku, item.name, item.desc, item.qty]);   // follow the saved copy

  const commit = () => { if (!onEdit(item, draft)) setDraft(read()); };
  const keys = (e) => {
    if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
    if (e.key === "Escape") { setDraft(read()); e.currentTarget.blur(); }
  };
  const box = {
    background: "transparent", border: "1px solid transparent", borderRadius: 7,
    padding: "3px 6px", outline: "none", minWidth: 0,
  };

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-2 tp-skurow"
      style={{ borderTop: first ? "none" : "1px solid var(--border)" }}>
      <input value={draft.sku} onChange={(e) => setDraft((d) => ({ ...d, sku: e.target.value }))}
        onBlur={commit} onKeyDown={keys} aria-label="SKU code"
        className="text-[12.5px] font-bold tabular-nums shrink-0"
        style={{ ...box, color: "var(--text)", width: 160, textTransform: "uppercase" }} />
      <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
        onBlur={commit} onKeyDown={keys} placeholder="No name" aria-label="Name"
        className="text-xs flex-1 min-w-[140px]" style={{ ...box, color: "var(--text)" }} />
      <input value={draft.desc} onChange={(e) => setDraft((d) => ({ ...d, desc: e.target.value }))}
        onBlur={commit} onKeyDown={keys} placeholder="No description" aria-label="Description"
        className="text-xs flex-1 min-w-[140px]" style={{ ...box, color: "var(--text-2)" }} />
      <input value={draft.qty} inputMode="numeric"
        onChange={(e) => setDraft((d) => ({ ...d, qty: e.target.value.replace(/\D/g, "") }))}
        onBlur={commit} onKeyDown={keys} placeholder="Qty" aria-label="Quantity"
        className="text-xs tabular-nums shrink-0" style={{ ...box, color: "var(--muted)", width: 70, textAlign: "right" }} />
      <span className="flex items-center gap-1.5 shrink-0" style={{ width: 24 }}>
        {item.via === "sku-app" && (
          <span title="Came from the SKU app" className="h-1.5 w-1.5 rounded-full shrink-0" style={{ background: "#3FA37A" }} />
        )}
        <button onClick={onRemove} title="Remove"
          className="tp-ib h-6 w-6 flex items-center justify-center rounded-lg shrink-0" style={{ color: "#E5536E" }}><X size={13} /></button>
      </span>
    </div>
  );
}

function SkuStrip({ flow, patchFlow }) {
  const skus = flow.skus || [];
  const [open, setOpen] = useState(true);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [qty, setQty] = useState("");

  const save = (next, verb, subject) =>
    patchFlow(flow.id, { skus: next }, { verb, subject, kind: "edit" });

  /* One code at a time, with its own fields beside it. Several lines pasted
     into the code box are taken as several codes, which is what happens when
     someone copies a column out of a sheet. */
  const add = () => {
    const codes = code.split(/[\n\r,;\t]+/).map((x) => x.trim()).filter(Boolean);
    if (!codes.length) return;
    const known = new Set(skus.map((s) => s.sku.toUpperCase()));
    const fresh = [];
    for (const one of codes) {
      if (known.has(one.toUpperCase())) continue;
      known.add(one.toUpperCase());
      fresh.push({
        sku: one,
        // The name, the description and the count belong to a single code,
        // not to a pasted column of them.
        name: codes.length === 1 ? name.trim() : "",
        ...(codes.length === 1 && desc.trim() ? { desc: desc.trim() } : {}),
        ...(codes.length === 1 && Number(qty) > 0 ? { qty: Number(qty) } : {}),
      });
    }
    if (!fresh.length) { setCode(""); return; }
    save([...skus, ...fresh],
      fresh.length === 1 ? "added a SKU" : `added ${fresh.length} SKUs`,
      fresh.length === 1 ? fresh[0].sku : "");
    setCode(""); setName(""); setDesc(""); setQty("");
  };

  const remove = (one) => save(skus.filter((s) => s.sku !== one), "removed a SKU", one);

  /* Changing a saved one. The code is what tells two rows apart, so a blank
     code or one already in the list is refused and the row goes back to what
     it was. Clearing a name, a description or a count clears it for good. */
  const edit = (was, next) => {
    const code = String(next.sku || "").toUpperCase().replace(/\s+/g, " ").trim();
    if (!code) return false;
    if (code !== was.sku && skus.some((s) => s.sku.toUpperCase() === code)) return false;
    const count = Number(next.qty);
    const row = {
      sku: code,
      name: String(next.name || "").trim(),
      ...(String(next.desc || "").trim() ? { desc: String(next.desc).trim() } : {}),
      ...(Number.isFinite(count) && count > 0 ? { qty: Math.round(count) } : {}),
      ...(was.via ? { via: was.via } : {}),
    };
    if (JSON.stringify(row) === JSON.stringify(was)) return true;          // nothing actually changed
    save(skus.map((s) => (s.sku === was.sku ? row : s)), "edited a SKU", code);
    return true;
  };

  const cell = { ...field, minWidth: 0 };

  return (
    <div className="mt-3 rounded-2xl" style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
      <button onClick={() => setOpen(!open)} className="tp-ib w-full flex items-center gap-2.5 px-4 py-3 text-left">
        {open ? <ChevronDown size={15} style={{ color: "var(--text-2)" }} /> : <ChevronRight size={15} style={{ color: "var(--text-2)" }} />}
        <span className="text-xs font-semibold" style={{ color: "var(--text-2)" }}>SKUs</span>
        <span className="text-xs font-bold tabular-nums" style={{ color: "var(--text)" }}>{skus.length}</span>
        {!open && skus.length > 0 && (
          <span className="text-xs truncate min-w-0" style={{ color: "var(--muted)" }}>
            {skus.slice(0, 3).map((s) => s.sku).join(", ")}{skus.length > 3 ? ` and ${skus.length - 3} more` : ""}
          </span>
        )}
      </button>

      {open && (
        <div className="px-4 pb-4">
          {/* The list. Each row keeps its parts on one line where there is
              room and stacks them where there is not. */}
          {skus.length > 0 && (
            <div className="rounded-xl overflow-hidden" style={{ border: "1px solid var(--border)" }}>
              <div className="hidden sm:flex items-center gap-3 px-3 py-2 text-[10.5px] font-bold uppercase tracking-wide"
                style={{ background: "var(--col)", color: "var(--faint)" }}>
                <span style={{ width: 160 }}>SKU</span>
                <span className="flex-1">Name</span>
                <span className="flex-1">Description</span>
                <span style={{ width: 70, textAlign: "right" }}>Qty</span>
                <span style={{ width: 24 }} />
              </div>

              {skus.map((s, i) => (
                <SkuRow key={s.sku} item={s} first={!i} onEdit={edit} onRemove={() => remove(s.sku)} />
              ))}
            </div>
          )}

          {/* Adding one by hand. The SKU app fills this same list on its own. */}
          <div className="flex flex-wrap gap-2 mt-3">
            <input value={code} onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
              placeholder="SKU code" className="rounded-lg px-3 py-2 text-sm outline-none"
              style={{ ...cell, flex: "1 1 150px" }} />
            <input value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
              placeholder="Name" className="rounded-lg px-3 py-2 text-sm outline-none"
              style={{ ...cell, flex: "1 1 150px" }} />
            <input value={desc} onChange={(e) => setDesc(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
              placeholder="Description" className="rounded-lg px-3 py-2 text-sm outline-none"
              style={{ ...cell, flex: "1 1 170px" }} />
            <input value={qty} inputMode="numeric" onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
              placeholder="Qty" className="rounded-lg px-3 py-2 text-sm outline-none"
              style={{ ...cell, flex: "0 1 80px" }} />
            <button onClick={add} disabled={!code.trim()}
              className="tp-pill rounded-lg px-4 py-2 text-sm font-semibold"
              style={{ background: ACCENT, color: ON_ACCENT, flex: "0 0 auto" }}>Add</button>
          </div>

          <p className="text-[11px] mt-2 leading-snug" style={{ color: "var(--faint)" }}>
            {skus.length ? "" : "Nothing here yet. "}
            Type one SKU, or paste a column of codes into the first box to add them together.
            The SKU app adds to this list too when a container is announced.
          </p>
        </div>
      )}
    </div>
  );
}

/* The public link. The token is the whole credential, so the link itself is
   only shown to whoever may hand it out, and the page behind it is read only. */
function ShareModal({ flow, canShare, onClose, run, busy }) {
  const [copied, setCopied] = useState(false);
  const share = flow.share || {};
  const url = share.token && typeof window !== "undefined"
    ? `${window.location.origin}/public/playbook/${share.token}` : "";

  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1600); }
    catch { /* a browser that will not allow it: the field is selectable */ }
  };

  return (
    <Modal title="Public link" onClose={onClose} width="max-w-lg">
      <div className="p-5 space-y-4">
        <p className="text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
          A read-only page anyone with the link can open, no sign-in. A section kept to chosen
          departments and people, or held behind a PIN, stays closed unless you say otherwise below.
        </p>

        <label className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
          style={{ background: "var(--col)", border: `1px solid ${share.enabled ? "rgba(229,62,48,.35)" : "var(--border)"}` }}>
          <input type="checkbox" checked={!!share.enabled} disabled={busy || !canShare} className="mt-0.5"
            onChange={(e) => run({ enabled: e.target.checked })} />
          <span>
            <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>Anyone with the link can view this playbook</span>
            <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>
              Turn it off and the link stops working at once. Turning it back on gives the same link.
            </span>
          </span>
        </label>

        {!canShare && (
          <p className="text-xs rounded-lg px-3 py-2" style={{ background: "var(--col)", color: "var(--muted)" }}>
            Only an admin or a head of department can turn this on or change what it shows. You can copy and pass on the link.
          </p>
        )}

        {share.enabled && (url ? (
          <div className="flex gap-2">
            <input readOnly value={url} onFocus={(e) => e.target.select()}
              className="flex-1 min-w-0 rounded-lg px-3 py-2 text-xs outline-none" style={field} />
            <button onClick={copy} className="tp-pill rounded-lg px-3 py-2 text-sm font-semibold shrink-0"
              style={{ background: ACCENT, color: ON_ACCENT }}>{copied ? "Copied" : "Copy"}</button>
            <a href={url} target="_blank" rel="noopener noreferrer"
              className="tp-ib rounded-lg px-3 py-2 text-sm font-medium shrink-0 inline-flex items-center"
              style={{ color: "var(--text-2)", border: "1px solid var(--border)" }}>Open</a>
          </div>
        ) : (
          <p className="text-xs rounded-lg px-3 py-2" style={{ background: "var(--col)", color: "var(--muted)" }}>
            The link is on. Reload the page if the address does not appear here.
          </p>
        ))}

        {share.enabled && (
          <div className="space-y-2">
            <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>What this link shows</span>
            {[
              ["all", "Every card", "Every section opens, apart from the ones kept to certain people."],
              ["screen", "As it looks now", "Sections you have folded away stay closed, as they are on your board."],

            ].map(([id, title, hint]) => (
              <label key={id} className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
                style={{ background: "var(--col)", border: `1px solid ${(share.mode || "all") === id ? "rgba(229,62,48,.35)" : "var(--border)"}` }}>
                <input type="radio" name="share-mode" className="mt-0.5" disabled={busy || !canShare}
                  checked={(share.mode || "all") === id} onChange={() => run({ mode: id })} />
                <span>
                  <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>{title}</span>
                  <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>{hint}</span>
                </span>
              </label>
            ))}
            <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
              A link sent to Lark beside a picture shows whatever that picture showed, so the two always agree.
              This choice is for the plain link above.
            </p>

            {/* The one thing neither view can decide, because publishing work
                that was deliberately closed should be said out loud. */}
            <label className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
              style={{ background: "var(--col)", border: `1px solid ${share.includeClosed ? "rgba(229,83,110,.45)" : "var(--border)"}` }}>
              <input type="checkbox" checked={!!share.includeClosed} disabled={busy || !canShare} className="mt-0.5"
                onChange={(e) => run({ includeClosed: e.target.checked })} />
              <span>
                <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>Include the limited and PIN-locked sections</span>
                <span className="block text-xs mt-0.5 leading-snug" style={{ color: share.includeClosed ? "#E5536E" : "var(--muted)" }}>
                  {share.includeClosed
                    ? "On. Everything in this playbook is in the page, including the sections kept to certain people and the ones behind a PIN."
                    : "Off. Those sections show as a closed strip with a count, and their cards never leave the server."}
                </span>
              </span>
            </label>

            {share.mode === "screen" && canShare && (
              <button onClick={() => run({ mode: "screen" })} disabled={busy}
                className="tp-ib rounded-lg px-3 py-1.5 text-xs font-medium" style={{ color: "var(--text-2)" }}>
                Update it to match my board now
              </button>
            )}
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button onClick={onClose} className="tp-ib rounded-xl px-4 py-2 text-sm font-medium" style={{ color: "var(--text-2)" }}>Done</button>
        </div>
      </div>
    </Modal>
  );
}

/* The PIN on a section: entering it to get in, or setting and clearing it if
   this is your department's section or you are an admin. */
function PinModal({ data, onClose, run, busy }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const opening = data.mode === "open";
  const digits = /^\d{4,12}$/.test(pin);

  const submit = async () => {
    if (opening) {
      if (!pin) return;
      if (await run({ action: "open", flowId: data.flowId, sectionId: data.sectionId, pin })) onClose();
      return;
    }
    if (!digits || pin !== again) return;
    if (await run({ action: "lock", flowId: data.flowId, sectionId: data.sectionId, pin })) onClose();
  };

  const clear = async () => {
    if (await run({ action: "unlock", flowId: data.flowId, sectionId: data.sectionId })) onClose();
  };

  return (
    <Modal title={opening ? "Locked section" : data.hasLock ? "Change the PIN" : "Lock this section"} onClose={onClose} width="max-w-sm">
      <div className="p-5 space-y-4">
        <p className="text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
          {opening
            ? <>The cards under <b style={{ color: "var(--text)" }}>{data.label}</b> are kept behind a PIN. Enter it to open the section on this screen.</>
            : !data.canManage
              ? <>Only an admin or the head of this section&rsquo;s department can change this PIN.</>
              : <>A PIN of 4 to 12 digits. Everyone who can see <b style={{ color: "var(--text)" }}>{data.label}</b> will need it to open the section.</>}
        </p>

        {(opening || data.canManage) && (
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>{opening ? "PIN" : "New PIN"}</span>
            <input autoFocus type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              className="mt-1 w-full rounded-lg px-3 py-2 text-sm tracking-[0.3em] outline-none" style={field} /></label>
        )}

        {!opening && data.canManage && (
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Again</span>
            <input type="password" inputMode="numeric" value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, "").slice(0, 12))}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              className="mt-1 w-full rounded-lg px-3 py-2 text-sm tracking-[0.3em] outline-none" style={field} /></label>
        )}

        {!opening && data.canManage && pin && !digits && (
          <p className="text-xs" style={{ color: "#E5536E" }}>The PIN must be 4 to 12 digits.</p>
        )}
        {!opening && data.canManage && again && pin !== again && (
          <p className="text-xs" style={{ color: "#E5536E" }}>The two do not match.</p>
        )}

        <div className="flex items-center gap-2 pt-1">
          {!opening && data.canManage && data.hasLock && (
            <button onClick={clear} disabled={busy} className="tp-ib rounded-xl px-3 py-2 text-sm font-medium mr-auto" style={{ color: "#E5536E" }}>
              Take the lock off
            </button>
          )}
          <button onClick={onClose} className="tp-ib rounded-xl px-4 py-2 text-sm font-medium ml-auto" style={{ color: "var(--text-2)" }}>Cancel</button>
          {(opening || data.canManage) && (
            <button onClick={submit} disabled={busy || (opening ? !pin : !digits || pin !== again)}
              className="tp-pill rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: ACCENT, color: ON_ACCENT }}>
              {opening ? "Open section" : data.hasLock ? "Change PIN" : "Lock section"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* Who can see a section. Its own department always can; this adds the others,
   which is how a head gets at one particular section of another department. */
function SectionAccessModal({ data, departments, people, deptById, onClose, run, busy }) {
  const [mode, setMode] = useState(data.mode);
  const [depts, setDepts] = useState(data.depts);
  const [picked, setPicked] = useState(data.people);

  const owner = data.dept ? deptById[data.dept] : null;
  const toggle = (list, setList, id) =>
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const save = async () => {
    if (await run({ action: "access", flowId: data.flowId, sectionId: data.sectionId, mode, depts, people: picked })) onClose();
  };

  return (
    <Modal title="Who can see this section" onClose={onClose} width="max-w-lg">
      <div className="p-5 space-y-4">
        <p className="text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
          Everything under <b style={{ color: "var(--text)" }}>{data.label}</b>. Anyone left out never receives these cards at all,
          so the section shows as a locked strip with nothing in it. Admins always see everything.
        </p>

        <div className="space-y-2">
          {[["all", "Everyone on this playbook", "The way sections work unless you change it."],
            ["chosen", "Only the ones I choose", owner ? `${owner.name} always sees it. Add any others below.` : "Add the departments and people below."],
          ].map(([id, title, hint]) => (
            <label key={id} className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
              style={{ background: "var(--col)", border: `1px solid ${mode === id ? "rgba(229,62,48,.35)" : "var(--border)"}` }}>
              <input type="radio" name="sec-access" className="mt-0.5" checked={mode === id} onChange={() => setMode(id)} />
              <span>
                <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>{title}</span>
                <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>{hint}</span>
              </span>
            </label>
          ))}
        </div>

        {mode === "chosen" && (
          <>
            <div>
              <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Departments</span>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {departments.map((d) => {
                  const own = d.id === data.dept;
                  const on = own || depts.includes(d.id);
                  return (
                    <button key={d.id} disabled={own} onClick={() => toggle(depts, setDepts, d.id)}
                      title={own ? "This section's own department always sees it" : ""}
                      className="rounded-full px-3 py-1.5 text-xs font-medium"
                      style={{
                        border: `1px solid ${on ? d.color : "var(--border)"}`,
                        background: on ? `${d.color}1F` : "transparent",
                        color: on ? d.color : "var(--text-2)",
                        opacity: own ? 0.7 : 1,
                      }}>{d.name}{own ? " · owner" : ""}</button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>People</span>
              <div className="rounded-xl mt-1.5 max-h-56 overflow-y-auto" style={{ border: "1px solid var(--border)" }}>
                {people.map((p) => {
                  const on = picked.includes(p.id);
                  return (
                    <button key={p.id} onClick={() => toggle(picked, setPicked, p.id)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm"
                      style={{ background: on ? "var(--col)" : "transparent", color: "var(--text)" }}>
                      <span className="rounded-full flex items-center justify-center font-semibold shrink-0"
                        style={{ width: 22, height: 22, fontSize: 9.5, background: p.color, color: "#fff" }}>{p.initials}</span>
                      <span className="min-w-0 mr-auto truncate">{p.name}</span>
                      <span className="text-xs shrink-0" style={{ color: "var(--muted)" }}>{deptById[p.department]?.name || ""}</span>
                      {on && <Check size={15} style={{ color: "#3FA37A" }} />}
                    </button>
                  );
                })}
                {!people.length && <p className="px-3 py-3 text-sm" style={{ color: "var(--muted)" }}>No one to choose from.</p>}
              </div>
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="tp-ib rounded-xl px-4 py-2 text-sm font-medium" style={{ color: "var(--text-2)" }}>Cancel</button>
          <button onClick={save} disabled={busy} className="tp-pill rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: ACCENT, color: ON_ACCENT }}>Save</button>
        </div>
      </div>
    </Modal>
  );
}

function SectionModal({ data, departments, onClose, onSave }) {
  const deptName = useCallback((id) => departments.find((d) => d.id === id)?.name || "", [departments]);
  const [sec, setSec] = useState(() => ({ ...data.section, label: data.section.label || (data.mode === "new" ? deptName(data.section.dept) : "") }));

  return (
    <Modal title={data.mode === "edit" ? "Edit section" : "New section"} onClose={onClose} width="max-w-md">
      <div className="p-5 space-y-4">
        <p className="text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
          A divider is a label only — it groups the steps underneath it so everyone can see where the work hands over.
        </p>
        <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Colour &amp; hand-over hint</span>
          <select value={sec.dept} onChange={(e) => {
            const names = departments.map((d) => d.name);
            setSec((s) => ({ ...s, dept: e.target.value, label: !s.label.trim() || names.includes(s.label.trim()) ? deptName(e.target.value) : s.label }));
          }} className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field}>
            <option value="">No department — plain label</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></label>
        <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Title text</span>
          <input autoFocus value={sec.label} onChange={(e) => setSec((s) => ({ ...s, label: e.target.value }))} placeholder="e.g. Over to Marketing"
            className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field} /></label>

        {/* The one control that turns a stage into a fan-out. */}
        <label className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
          style={{ background: "var(--col)", border: `1px solid ${sec.alongside ? "rgba(229,62,48,.35)" : "var(--border)"}` }}>
          <input type="checkbox" checked={!!sec.alongside} className="mt-0.5"
            onChange={(e) => setSec((s) => ({ ...s, alongside: e.target.checked }))} />
          <span>
            <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>Runs alongside the section above</span>
            <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>
              Puts this beside it as another lane of the same step instead of below it. Both start together, and
              the step after waits for whichever lane finishes last.
            </span>
          </span>
        </label>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="tp-ib rounded-xl px-4 py-2 text-sm font-medium" style={{ color: "var(--text-2)" }}>Cancel</button>
          <button onClick={() => sec.label.trim() && onSave({ ...sec, label: sec.label.trim() })} className="tp-pill rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: ACCENT, color: ON_ACCENT }}>
            {data.mode === "edit" ? "Save" : "Add section"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function FlowModal({ data, setData, departments, flows, onClose, onSave, onCopyAsTemplate, onImportFigjam, importing }) {
  const isNew = data.mode === "new";
  const [board, setBoard] = useState("");
  // Pick order is kept: the first department picked leads.
  const toggle = (id) => setData((d) => ({ ...d, depts: d.depts.includes(id) ? d.depts.filter((x) => x !== id) : [...d.depts, id] }));

  return (
    <Modal title={isNew ? "New playbook" : "Playbook details"} onClose={onClose}>
      <div className="p-5 space-y-4">
        <input autoFocus value={data.name} onChange={(e) => setData((d) => ({ ...d, name: e.target.value }))} placeholder="Playbook name — e.g. New SKU launch"
          className="w-full text-lg outline-none pb-1 bg-transparent" style={{ borderBottom: "2px solid var(--border)", color: "var(--text)" }} />
        {isNew && !data.from && (
          <div>
            <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Type</span>
            <div className="grid grid-cols-2 gap-2 mt-1.5">
              {[["", "Playbook", "Steps with owners, dates and a run clock"], ["guide", "Guide", "A procedure read top to bottom: images, links, details and decisions"]].map(([val, name, hint]) => {
                const on = (data.type || "") === val;
                return (
                  <button key={name} type="button" onClick={() => setData((d) => ({ ...d, type: val }))}
                    className="tp-pill rounded-xl px-3 py-2.5 text-left"
                    style={{ background: "var(--col)", border: `1px solid ${on ? "#F0784B" : "var(--border)"}` }}>
                    <span className="block text-sm font-semibold" style={{ color: "var(--text)" }}>{name}</span>
                    <span className="block text-xs mt-0.5 leading-snug" style={{ color: "var(--muted)" }}>{hint}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {isNew && !data.from && data.type === "guide" && (
          <div className="rounded-xl p-3" style={{ background: "var(--col)", border: "1px solid var(--border)" }}>
            <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>
              Already drawn in FigJam? Paste the board link and it is built for you
            </span>
            <div className="flex gap-2 mt-1.5">
              <input value={board} onChange={(e) => setBoard(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onImportFigjam(board); } }}
                placeholder="https://www.figma.com/board/…" aria-label="FigJam board link"
                className="flex-1 min-w-0 rounded-lg px-3 py-2 text-sm outline-none" style={field} />
              <button type="button" onClick={() => onImportFigjam(board)} disabled={!board.trim() || importing}
                className="tp-pill rounded-lg px-3 py-2 text-sm font-semibold shrink-0"
                style={{ background: ACCENT, color: ON_ACCENT, opacity: !board.trim() || importing ? 0.5 : 1 }}>
                {importing ? "Reading…" : "Build it"}
              </button>
              {/* For a board somebody has just changed: skips the few minutes
                  the last reading is held for. */}
              <button type="button" onClick={() => onImportFigjam(board, { fresh: true })}
                disabled={!board.trim() || importing} title="Read the board again rather than reusing the last reading"
                className="tp-ib rounded-lg px-2.5 py-2 text-xs font-medium shrink-0"
                style={{ color: "var(--text-2)", border: "1px solid var(--border)", opacity: !board.trim() || importing ? 0.5 : 1 }}>
                Read again
              </button>
            </div>
            <p className="text-[11px] mt-1.5 leading-snug" style={{ color: "var(--faint)" }}>
              Stickies and shapes become cards, diamonds become decisions, the arrows set the order with whatever is
              written on them, and a FigJam section becomes a section. Pictures come across too. Figma allows only a
              handful of these readings a minute, so a board read in the last few minutes is reused.
            </p>
          </div>
        )}
        {!isNew && data.type === "guide" && (
          <p className="text-xs" style={{ color: "var(--muted)" }}>This is a guide: a procedure read top to bottom.</p>
        )}
        <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>What this process covers</span>
          <textarea value={data.desc || ""} onChange={(e) => setData((d) => ({ ...d, desc: e.target.value }))} rows={2} placeholder="When to use it, and where it ends"
            className="mt-1 w-full rounded-lg px-3 py-2 text-sm resize-none outline-none" style={field} /></label>

        <div>
          <span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Departments involved — pick every department whose work this covers</span>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {departments.map((d) => {
              const on = data.depts.includes(d.id);
              return (
                <button key={d.id} onClick={() => toggle(d.id)} className="tp-pill inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium"
                  style={on ? { background: `${d.color}1F`, color: d.color, border: `1px solid ${d.color}55` } : { background: "var(--col)", color: "var(--text-2)", border: "1px solid transparent" }}>
                  <span className="h-2 w-2 rounded-full" style={{ background: d.color }} />{d.name}
                </button>
              );
            })}
          </div>
          <p className="text-xs mt-1.5 leading-relaxed" style={{ color: "var(--muted)" }}>
            {isNew ? "A section is created for each, in the order you pick them. " : ""}The first one picked gives the playbook its colour.
          </p>
        </div>

        {/* Some playbooks are about particular products, a launch above all.
            Others are not, so the list is not forced on every one. */}
        <label className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
          style={{ background: "var(--col)", border: `1px solid ${data.tracksSkus ? "rgba(229,62,48,.35)" : "var(--border)"}` }}>
          <input type="checkbox" className="mt-0.5" checked={!!data.tracksSkus}
            onChange={(e) => setData((d) => ({ ...d, tracksSkus: e.target.checked }))} />
          <span>
            <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>This playbook covers specific SKUs</span>
            <span className="block text-xs mt-0.5 leading-snug" style={{ color: "var(--muted)" }}>
              Adds a list of products at the top of the board, which also shows in the exported picture and on the public link.
              Leave it off for a process that is not about any one product.
            </span>
          </span>
        </label>

        {isNew && (
          <label className="block"><span className="text-xs font-medium" style={{ color: "var(--muted)" }}>Start from</span>
            <select value={data.from || ""} onChange={(e) => setData((d) => ({ ...d, from: e.target.value }))} className="mt-1 w-full rounded-lg px-3 py-2 text-sm outline-none" style={field}>
              <option value="">An empty playbook</option>
              {flows.map((f) => (
                <option key={f.id} value={f.id}>{f.isTemplate ? `Template: ${f.name}` : `A copy of "${f.name}"`}</option>
              ))}
            </select>
            <span className="block text-xs mt-1.5 leading-relaxed" style={{ color: "var(--muted)" }}>
              A copy starts fresh: every step back to the beginning, no completion dates and no run clock.
            </span></label>
        )}

        {/* What makes a playbook a pattern rather than a job. Kept out of the
            active list, and what Use copies from. */}
        {!isNew && (
          <label className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
            style={{ background: "var(--col)", border: `1px solid ${data.isTemplate ? "rgba(124,111,240,.45)" : "var(--border)"}` }}>
            <input type="checkbox" className="mt-0.5" checked={!!data.isTemplate}
              onChange={(e) => setData((d) => ({ ...d, isTemplate: e.target.checked }))} />
            <span>
              <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>Use this as a template</span>
              <span className="block text-xs mt-0.5 leading-snug" style={{ color: "var(--muted)" }}>
                This playbook itself moves to the Templates list and stops counting as work in progress.
                Untick it to bring it back.
              </span>
            </span>
          </label>
        )}

        {/* Which template the SKU app copies when a container is announced. */}
        {!isNew && data.isTemplate && (
          <label className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 cursor-pointer"
            style={{ background: "var(--col)", border: `1px solid ${data.skuTemplate ? "rgba(63,163,122,.5)" : "var(--border)"}` }}>
            <input type="checkbox" className="mt-0.5" checked={!!data.skuTemplate}
              onChange={(e) => setData((d) => ({ ...d, skuTemplate: e.target.checked }))} />
            <span>
              <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>Use this one for new SKUs from the SKU app</span>
              <span className="block text-xs mt-0.5 leading-snug" style={{ color: "var(--muted)" }}>
                When a container is announced with new items, a copy of this template is made and its SKUs filled in.
                If more than one template is marked, the most recently edited one is used.
              </span>
            </span>
          </label>
        )}

        {/* The other way round: leave this one where it is and take a pattern
            from it. Which is what most people mean. */}
        {!isNew && !data.isTemplate && (
          <button onClick={onCopyAsTemplate}
            className="tp-ib w-full rounded-xl px-3 py-2.5 text-left"
            style={{ background: "var(--col)", border: "1px solid var(--border)" }}>
            <span className="block text-sm font-medium" style={{ color: "var(--text)" }}>Or save a copy as a template</span>
            <span className="block text-xs mt-0.5 leading-snug" style={{ color: "var(--muted)" }}>
              Keeps this playbook exactly as it is and puts a fresh copy of it in Templates.
            </span>
          </button>
        )}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="tp-ib rounded-xl px-4 py-2 text-sm font-medium" style={{ color: "var(--text-2)" }}>Cancel</button>
          <button onClick={onSave} className="tp-pill rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: ACCENT, color: ON_ACCENT }}>{isNew ? "Create playbook" : "Save"}</button>
        </div>
      </div>
    </Modal>
  );
}

function HistoryModal({ flow, peopleById, onClose }) {
  const events = [...(flow.history || [])].reverse();
  const dayLabel = (at) => {
    const d = new Date(at); const now = new Date();
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - day) / 864e5);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return fmtDay(at);
  };
  const ago = (at) => {
    const m = Math.round((Date.now() - at) / 6e4);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    return h < 24 ? `${h}h ago` : fmtTime(new Date(at));
  };

  let lastDay = "";
  return (
    <Modal title={`History — ${flow.name}`} onClose={onClose} width="max-w-2xl">
      <div className="p-5 pt-2">
        {!events.length && <p className="text-sm text-center py-6" style={{ color: "var(--muted)" }}>Nothing has happened in this playbook yet.</p>}
        {events.map((e) => {
          const who = peopleById[e.who] || { i: "?", c: "#8E8A96", name: "Someone" };
          const label = dayLabel(e.at);
          const header = label !== lastDay ? label : null;
          if (header) lastDay = label;
          return (
            <React.Fragment key={e.id}>
              {header && <p className="text-[11px] font-semibold pt-3.5 pb-1.5 px-1 sticky top-0" style={{ color: "var(--muted)", background: "var(--card)" }}>{header}</p>}
              <div className="flex items-start gap-2.5 px-1.5 py-2 rounded-xl">
                <span className="rounded-full flex items-center justify-center text-[9.5px] font-semibold shrink-0 mt-0.5" style={{ height: 24, width: 24, background: who.c, color: "#fff" }}>{who.i}</span>
                <span className="flex-1 min-w-0 text-sm leading-relaxed" style={{ color: "var(--text-2)" }}>
                  {who.name.split(" ")[0]} {e.verb}{e.subject ? <> <b style={{ color: "var(--text)" }}>{e.subject}</b></> : null}
                </span>
                <span className="text-xs whitespace-nowrap mt-1" style={{ color: "var(--muted)" }}>{ago(e.at)}</span>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </Modal>
  );
}


export default function PlugPlayPage(props) {
  return (
    <PageAccess page="plugplay">
      <PlugPlayPageInner {...props} />
    </PageAccess>
  );
}
