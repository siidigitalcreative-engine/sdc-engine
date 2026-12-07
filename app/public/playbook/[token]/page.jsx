"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, ChevronDown, ChevronRight, Clock, Lock, Puzzle } from "lucide-react";

/* A playbook behind a public link: the board, read only.

   Everything on this page is handed over ready to draw, so nothing is looked
   up from here and nothing can be asked for that the link does not already
   carry. A section the playbook keeps to certain people, or holds behind a
   PIN, arrives as a closed strip with a count and no cards at all. */

const ROW_GAP = 18;
const RAIL_W = 44;     // the 30px marker plus the 14px gutter before a card
const BRANCH_H = 36;   // the room a decision's connector takes
const BRANCH = "#E0A93C";
const STEP_ACCENT = "#F0784B";
const C = {
  page: "#141217", card: "#1B191F", col: "#201E26", border: "#2E2B35", grid: "#3A3740",
  text: "#ECEAEF", text2: "#B4B0BB", muted: "#8A8693", faint: "#6B6775",
};

const Chip = ({ color, soft, outline, children }) => (
  <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap tp-clip"
    style={outline
      ? { border: `1px solid ${C.border}`, color: C.text2 }
      : { background: soft || C.col, color: color || C.text2 }}>
    {children}
  </span>
);

const Avatars = ({ list, size = 21 }) => (!list?.length ? null : (
  <span className="flex items-center">
    {list.slice(0, 5).map((m, i) => (
      <span key={i} title={m.name} className="rounded-full flex items-center justify-center font-semibold shrink-0"
        style={{ width: size, height: size, background: m.c, color: "#fff", fontSize: size * 0.42, border: `2px solid ${C.card}`, marginLeft: i ? -7 : 0 }}>
        {m.i}
      </span>
    ))}
  </span>
));

function ToolChip({ tool }) {
  const [broken, setBroken] = useState(false);
  return (
    <a href={tool.url} target="_blank" rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-full pl-1 pr-2.5 py-1 text-xs font-medium whitespace-nowrap tp-clip"
      style={{ background: C.col, color: C.text2 }}>
      {tool.icon && !broken
        ? <img src={tool.icon} alt="" width={15} height={15} onError={() => setBroken(true)} style={{ width: 15, height: 15, borderRadius: 4, display: "block" }} />
        : <span className="flex items-center justify-center rounded font-bold" style={{ width: 15, height: 15, fontSize: 9, background: C.grid, color: C.muted }}>{(tool.name || "?").charAt(0).toUpperCase()}</span>}
      {tool.name}
    </a>
  );
}

/* A guide's card: what the board shows for a step or a decision in a guide,
   which is a reading card rather than a piece of work with a status. */
function GuideCard({ step }) {
  const accent = step.decision ? BRANCH : STEP_ACCENT;
  return (
    <div className="rounded-2xl px-4 py-3.5"
      style={step.decision
        ? { background: "rgba(224,169,60,0.06)", border: `1px dashed ${BRANCH}` }
        : { background: C.card, border: `1px solid ${C.border}` }}>
      <div className="flex items-center gap-2 flex-wrap">
        <Chip color={accent} soft={step.decision ? "rgba(224,169,60,0.15)" : C.col}>{step.decision ? "Decision" : "Step"}</Chip>
        {step.deptName && <Chip color={step.deptColor} soft={`${step.deptColor}1F`}>{step.deptName}</Chip>}
      </div>
      <p className="text-[15px] font-semibold leading-snug mt-2" style={{ color: C.text }}>{step.title}</p>
      {step.desc && <p className="text-[13px] leading-relaxed mt-1.5 whitespace-pre-wrap" style={{ color: C.text2 }}>{step.desc}</p>}
      {step.notes && (
        <p className="text-[13px] leading-relaxed mt-2.5 rounded-xl px-3 py-2.5 whitespace-pre-wrap"
          style={{ background: C.col, color: C.text2 }}>{step.notes}</p>
      )}
      {step.images?.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-3">
          {step.images.map((im, i) => (
            <img key={i} src={im.url} alt={im.caption || ""} title={im.caption || ""}
              style={{ width: 128, height: 96, objectFit: "cover", borderRadius: 12, display: "block", border: `1px solid ${C.border}` }} />
          ))}
        </div>
      )}
      {step.tools?.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap mt-3">
          {step.tools.map((t, i) => <ToolChip key={i} tool={t} />)}
        </div>
      )}
      {step.links?.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap mt-2">
          {step.links.map((l, i) => (
            <a key={i} href={l.url} target="_blank" rel="noopener noreferrer"
              className="rounded-full px-2.5 py-1 text-xs font-medium tp-clip"
              style={{ background: C.col, color: C.text2 }}>{l.label || l.url}</a>
          ))}
        </div>
      )}
    </div>
  );
}

/* The marker beside a card: a diamond for a decision, a circle otherwise, both
   30px across so they line up down the page however the cards differ. */
function Marker({ step, trails }) {
  const guide = !!step.guide;
  const accent = step.decision ? BRANCH : guide ? STEP_ACCENT : step.statusColor;
  const digits = String(step.no ?? "").length;
  return (
    <div className="shrink-0 flex flex-col items-center" style={{ width: 30 }}>
      {step.decision ? (
        <span className="shrink-0 flex items-center justify-center" style={{ width: 30, height: 30, position: "relative" }}>
          <svg aria-hidden="true" width="30" height="30" viewBox="0 0 30 30" style={{ position: "absolute", inset: 0, display: "block" }}>
            <path d="M15 2 28 15 15 28 2 15Z" fill={C.card} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          </svg>
          <span className="font-semibold tabular-nums"
            style={{ position: "relative", color: accent, lineHeight: 1, fontSize: digits > 2 ? 9.5 : 11.5 }}>{step.no}</span>
        </span>
      ) : (
        <span className="rounded-full flex items-center justify-center text-xs font-semibold shrink-0"
          style={{
            height: 30, width: 30, border: `2px solid ${accent}`,
            background: !guide && step.done ? accent : C.card,
            color: !guide && step.done ? "#fff" : accent,
          }}>
          {!guide && step.done ? <Check size={14} /> : step.no}
        </span>
      )}
      {trails && <span className="flex-1" style={{ width: 2, background: C.grid, minHeight: 14, marginBottom: -ROW_GAP }} />}
    </div>
  );
}

/* The connector between a decision and its answers, drawn the way the board
   draws it: a stem from the card, a rail across, a drop onto each card. */
function BranchConnector({ count }) {
  const card = `((100% - ${(count - 1) * ROW_GAP}px) / ${count})`;
  const centre = (k) => `calc(${k} * (${card} + ${ROW_GAP}px) + ${card} / 2)`;
  const bar = { position: "absolute", background: BRANCH, borderRadius: 1 };
  const mid = BRANCH_H / 2 - 1;
  return (
    <div aria-hidden="true" className="tp-branch"
      style={{ height: BRANCH_H, marginLeft: RAIL_W, width: `calc(100% - ${RAIL_W}px)` }}>
      <span className="tp-branch-trunk" style={{ ...bar, left: "50%", top: 0, height: mid + 2, width: 2, transform: "translateX(-50%)" }} />
      <span className="tp-branch-fan" style={{ ...bar, top: mid, height: 2, left: `calc(${centre(0)} - 1px)`, right: `calc(100% - (${centre(count - 1)}) - 1px)` }} />
      {Array.from({ length: count }, (_, k) => (
        <span key={k} className="tp-branch-fan" style={{ ...bar, top: mid, bottom: 0, width: 2, left: centre(k), transform: "translateX(-50%)" }} />
      ))}
    </div>
  );
}

function Card({ step, subtasksOpen }) {
  const [open, setOpen] = useState(!!subtasksOpen);
  const subDone = (step.subtasks || []).filter((t) => t.done).length;
  const pct = step.subtasks?.length ? Math.round((subDone / step.subtasks.length) * 100) : null;

  return (
    <div className="rounded-2xl px-4 py-3.5" style={{ background: C.card, border: `1px solid ${C.border}` }}>
      {step.priorityName && (
        <Chip color={step.priorityColor} soft={`${step.priorityColor}22`}>{step.priorityName}</Chip>
      )}

      <div style={{ marginTop: step.priorityName ? 8 : 0 }}>
        <p className="text-[14.5px] font-semibold leading-snug"
          style={{ color: C.text, textDecoration: step.done ? "line-through" : "none" }}>{step.title}</p>
        {step.desc && <p className="text-xs leading-relaxed mt-1" style={{ color: C.muted }}>{step.desc}</p>}

        {step.tools?.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap mt-2">
            {step.tools.map((t, i) => <ToolChip key={i} tool={t} />)}
          </div>
        )}

        {step.subtasks?.length > 0 && (
          <button onClick={() => setOpen(!open)} className="flex items-center gap-2.5 w-full min-w-0 mt-3 text-xs" style={{ color: C.text2 }}>
            <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0">
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Subtasks
              <span className="font-semibold tabular-nums">{subDone}/{step.subtasks.length}</span>
            </span>
            <span className="rounded-full overflow-hidden" style={{ flex: "1 1 0", minWidth: 0, height: 6, background: C.grid }}>
              <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: step.statusColor }} />
            </span>
            <span className="font-semibold tabular-nums shrink-0" style={{ color: C.text }}>{pct}%</span>
          </button>
        )}

        {open && step.subtasks?.length > 0 && (
          <div className="mt-2.5 space-y-1.5">
            {step.subtasks.map((t, i) => (
              <div key={i} className="flex items-center gap-2.5">
                <span className="rounded shrink-0 flex items-center justify-center"
                  style={{ width: 14, height: 14, border: `1.5px solid ${t.done ? "#3FA37A" : C.grid}`, background: t.done ? "#3FA37A" : "transparent" }}>
                  {t.done && <Check size={10} color="#fff" />}
                </span>
                <span className="text-[13px] mr-auto" style={{ color: t.done ? C.faint : C.text2, textDecoration: t.done ? "line-through" : "none" }}>{t.title}</span>
                <Avatars list={t.people} size={17} />
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap mt-3">
          {step.deptName && <Chip color={step.deptColor} soft={`${step.deptColor}1F`}>{step.deptName}</Chip>}
          {step.typeName && <Chip outline>{step.typeName}</Chip>}
          {step.duration && <Chip><Clock size={11} /> {step.duration}</Chip>}
          <span className="ml-auto flex items-center gap-2.5">
            <Avatars list={step.people} />
            <span className="inline-flex items-center rounded-full px-3 py-1 text-xs font-medium"
              style={{ background: `${step.statusColor}1F`, color: step.statusColor }}>{step.statusName}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

export default function PublicPlaybookPage() {
  const params = useParams();
  const token = params?.token;

  const [playbook, setPlaybook] = useState(null);
  const [error, setError] = useState("");

  /* A link sent beside a picture carries ?view=, so the page shows the same
     board the picture did. Read from the address rather than through the
     router's hook, which would need the page wrapped in a boundary. */
  const load = useCallback(async () => {
    try {
      const asked = typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("view") : "";
      const view = asked === "all" || asked === "screen" ? `?view=${asked}` : "";
      const res = await fetch(`/api/public/playbook/${encodeURIComponent(token)}${view}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "That link is not available.");
      setPlaybook(body.playbook);
    } catch (e) {
      setError(e.message || "That link is not available.");
    }
  }, [token]);

  // Re-read when the tab comes back, so a link left open does not go stale.
  useEffect(() => {
    if (!token) return undefined;
    load();
    const onShow = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onShow);
    const every = setInterval(onShow, 60000);
    return () => { document.removeEventListener("visibilitychange", onShow); clearInterval(every); };
  }, [token, load]);

  if (error) {
    return (
      <main className="min-h-screen flex items-center justify-center px-6" style={{ background: C.page }}>
        <p className="text-sm" style={{ color: C.muted }}>{error}</p>
      </main>
    );
  }
  if (!playbook) {
    return (
      <main className="min-h-screen flex items-center justify-center px-6" style={{ background: C.page }}>
        <p className="text-sm" style={{ color: C.muted }}>Loading…</p>
      </main>
    );
  }

  const detail = [
    playbook.depts.map((d) => d.name).join(" · "),
    `${playbook.steps} step${playbook.steps === 1 ? "" : "s"}`,
    playbook.state,
  ].filter(Boolean).join(" · ");

  return (
    <main className="min-h-screen" style={{ background: C.page }}>
      <div className="mx-auto px-5 sm:px-8 py-8" style={{ maxWidth: 1120 }}>
        <header className="mb-7">
          <span className="inline-flex items-center justify-center rounded-2xl mb-4"
            style={{ width: 44, height: 44, background: "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)", color: "#fff" }}>
            <Puzzle size={20} />
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight" style={{ color: C.text }}>{playbook.name}</h1>
          <p className="text-sm mt-1.5" style={{ color: C.muted }}>{detail}</p>
          {playbook.desc && (
            <p className="text-sm leading-relaxed mt-3" style={{ color: C.text2, maxWidth: "62ch" }}>{playbook.desc}</p>
          )}
          {playbook.skus?.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-4">
              {playbook.skus.map((s) => (
                <span key={s.sku} title={s.name || s.sku} className="rounded-full px-2.5 py-1 text-[11px] font-semibold tp-clip"
                  style={{ background: C.col, color: C.text2 }}>{s.sku}</span>
              ))}
            </div>
          )}

          <div className="mt-4 rounded-full overflow-hidden" style={{ height: 6, background: C.grid, maxWidth: 420 }}>
            <span className="block h-full rounded-full"
              style={{ width: `${playbook.steps ? Math.round((playbook.done / playbook.steps) * 100) : 0}%`, background: "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)" }} />
          </div>
          <p className="text-xs mt-1.5" style={{ color: C.muted }}>{playbook.done} of {playbook.steps} done</p>
        </header>

        {playbook.stages.map((stage, si) => {
          const fanned = stage.lanes.length > 1;
          const lanes = (
            <div style={fanned ? { display: "flex", gap: 14, alignItems: "flex-start", overflowX: "auto" } : undefined}>
              {stage.lanes.map((lane, li) => (
                <div key={li} style={fanned ? { flex: "1 1 0", minWidth: 300 } : undefined}>
                  {lane.label && (
                    <div className="flex items-center gap-3 pt-4 pb-3" style={{ paddingLeft: 38 }}>
                      {lane.color && <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: lane.color }} />}
                      <h2 className="text-[13px] font-semibold whitespace-nowrap" style={{ color: lane.color || C.text }}>{lane.label}</h2>
                      <span className="text-xs whitespace-nowrap" style={{ color: C.muted }}>
                        {lane.count ? `${lane.count} task${lane.count === 1 ? "" : "s"}` : "No tasks yet"}
                      </span>
                      <span className="flex-1 min-w-[18px]" style={{ height: 1, background: C.border }} />
                    </div>
                  )}

                  {lane.closed ? (
                    <div className="flex items-center gap-2.5 rounded-2xl px-4 py-3 text-xs font-medium"
                      style={{ marginLeft: 38, marginBottom: ROW_GAP, border: `1px dashed ${C.border}`, color: C.muted, background: C.col }}>
                      <Lock size={14} />
                      {lane.count} task{lane.count === 1 ? "" : "s"}
                      {lane.closed === "folded" ? ", not shown in this view"
                        : lane.closed === "locked" ? ", kept behind a PIN"
                          : ", kept to certain people"}
                    </div>
                  ) : lane.rows.map((row, ri) => {
                    const last = si === playbook.stages.length - 1 && li === stage.lanes.length - 1 && ri === lane.rows.length - 1;
                    const guide = playbook.type === "guide";
                    const prevRow = lane.rows[ri - 1] || [];
                    const nextRow = lane.rows[ri + 1] || [];
                    /* A decision's answers hang from a connector; cards that
                       simply share a row run at the same time and are boxed.
                       Both are drawn the way the board draws them. */
                    const branches = guide && row.length === 1 && !!row[0]?.decision && nextRow.length > 1;
                    const alternatives = guide && row.length > 1 && prevRow.length === 1 && !!prevRow[0]?.decision;
                    const cards = (
                      <div className="tp-fan" style={{ marginBottom: 0 }}>
                        {row.map((step, k) => (
                          <div key={k} className="tp-fan-cell" style={{ display: "flex", gap: 14 }}>
                            {step.no ? <Marker step={step} trails={!last} /> : null}
                            <div className="flex-1 min-w-0">
                              {!playbook.hideDates && step.when && !step.guide && (
                                <p className="text-[11px] font-medium mb-1.5" style={{ color: C.muted }}>
                                  Target {step.when.day}, {step.when.time}
                                </p>
                              )}
                              {step.guide
                                ? <GuideCard step={step} />
                                : <Card step={step} subtasksOpen={playbook.subtasksOpen} />}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                    return (
                      <div key={ri}>
                        {/* the connector below a decision already fills the gap */}
                        {ri > 0 && !alternatives && <div aria-hidden="true" style={{ height: ROW_GAP }} />}
                        {row.length > 1 && !alternatives ? (
                          <div style={{ position: "relative" }}>
                            <span aria-hidden className="rounded-2xl" style={{
                              position: "absolute", inset: -7, pointerEvents: "none",
                              border: "1px dashed rgba(229,62,48,.3)", background: "rgba(229,62,48,.035)",
                            }} />
                            {cards}
                          </div>
                        ) : cards}
                        {branches && <BranchConnector count={nextRow.length} />}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          );

          return fanned ? (
            <div key={si} className="rounded-2xl p-2.5 mb-2" style={{ border: `1px dashed rgba(229,62,48,.3)`, background: "rgba(229,62,48,.035)" }}>{lanes}</div>
          ) : <div key={si}>{lanes}</div>;
        })}

        <p className="text-xs mt-10 pt-5" style={{ borderTop: `1px solid ${C.border}`, color: C.faint }}>
          A read-only view. Anything the playbook keeps to certain people stays closed here.
        </p>
      </div>
    </main>
  );
}
