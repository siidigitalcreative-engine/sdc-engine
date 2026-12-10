import "server-only";

import { getSharedFlow } from "./flow-store";
import { readTemplatesState } from "./flow-template-store";
import { listDepartments } from "./department-store";
import { readMembersState } from "./member-store";
import { readStatusesState } from "./status-store";
import { bandRoute, laneName, rowsOf, scheduleItems, stagesOf } from "./work-calendar";
import { itemsFromGraph } from "./flow-graph";
import { placeCards } from "./guide-board";
import { toolIcon } from "./tool-links";

/* The board behind a public link.

   Everything is worked out here and handed over ready to draw, so the page
   behind the link needs nothing but what it is given: no departments to look
   up, no people, no plug libraries, and no way to ask for more.

   Two sections never travel: one kept to chosen departments and people, and
   one held behind a PIN. Both come out as a closed strip with a count, and
   their cards are not in the answer at all. A link made from the board as it
   looked also closes whatever the person who shared it had folded away. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const UNIT_SHORT = { m: "min", h: "hr", d: "day", w: "week" };

const fmtDuration = (d) => {
  if (!d || !d.value) return "";
  const unit = UNIT_SHORT[d.unit] || "day";
  const high = Number(d.max) || 0;
  if (high > d.value) return `${d.value}–${high} ${unit}${high === 1 ? "" : "s"}`;
  return `${d.value} ${unit}${d.value === 1 ? "" : "s"}`;
};
const fmtDay = (date) => `${MONTHS[date.getMonth()]} ${date.getDate()}`;
const fmtTime = (date) => date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const PRI = {
  low: { name: "Low", color: "#5BBE8A" },
  medium: { name: "Medium", color: "#E0A93C" },
  high: { name: "High", color: "#F0738C" },
};

/* `view` overrides what the link normally shows: "all" opens every section,
   "screen" leaves the folded ones closed. It is how a link sent beside a
   picture shows the same board as the picture. It can only change which
   sections are folded away: a section kept to chosen people, or held behind a
   PIN, is left out whatever is asked for. */
export async function getPublicPlaybook(token, view) {
  const hit = await getSharedFlow(token);
  if (!hit) return null;
  const { flow } = hit;

  const mode = view === "all" || view === "screen" ? view : (flow.share?.mode || "all");
  const closed = mode === "screen" ? new Set(flow.share.folded || []) : new Set();
  /* Whether the sections kept to chosen people, and the ones behind a PIN, go
     in the page as well. Set on the playbook, never by the address, so a
     visitor can never ask for them. */
  const open = Boolean(flow.share?.includeClosed);

  // Only what the cards actually refer to is looked up.
  const [departments, members, statuses] = await Promise.all([
    listDepartments(),
    readMembersState(),
    readStatusesState(),
  ]);
  const deptById = Object.fromEntries(departments.map((d) => [d.id, d]));
  const personById = Object.fromEntries((members.state.members || []).map((m) => [m.id, m]));
  const statusById = Object.fromEntries((statuses.state.statuses || []).map((s) => [s.id, s]));
  const doneStatus = (statuses.state.statuses || []).find((s) => s.id === "done")?.id
    || (statuses.state.statuses || [])[(statuses.state.statuses || []).length - 1]?.id;

  /* Plug libraries, for the type each card carries. Only the departments the
     cards belong to, and a library that will not load is simply left out. */
  const typeDepts = [...new Set((flow.items || []).map((i) => i.dept).filter(Boolean))];
  const typeNames = {};
  await Promise.all(typeDepts.map(async (id) => {
    try {
      const lib = await readTemplatesState({ dept: id });
      (lib.state.types || []).forEach((t) => { typeNames[`${id}:${t.id}`] = t.name; });
    } catch { /* a department without a library just shows no type */ }
  }));

  /* A guide drawn as a flowchart is read from its lines, the same way the
     board reads it, so the link shows what the board shows. */
  const drawn = flow.type === "guide" && flow.lines?.length
    ? { ...flow, items: itemsFromGraph(flow.items, flow.lines) }
    : flow;
  const schedule = flow.hideDates ? {} : scheduleItems(drawn);
  const person = (id) => {
    const m = personById[id];
    return m ? { i: m.i || "?", c: m.c || "#9A9CA6", name: m.name || "" } : null;
  };

  let n = 0;
  /* A guide is a board: its cards travel with their places and their lines,
     and the page draws the board rather than rows. */
  const board = flow.type === "guide" ? {
    cards: placeCards(flow.items, flow.lines || [])
      .filter((x) => x.kind === "step")
      .map((step) => ({
        id: step.id, x: Number(step.x) || 0, y: Number(step.y) || 0,
        title: step.title, desc: step.desc || "", decision: !!step.decision,
        images: (step.images || []).map((img) => ({
          url: img.url, caption: img.caption || "",
          ...(img.w && img.h ? { w: img.w, h: img.h } : {}),
        })),
        tools: (step.tools || []).length,
        subtasks: (step.subtasks || []).length,
      })),
    lines: flow.lines || [],
  } : null;

  const stages = stagesOf(drawn).map((stage) => {
    /* An imported band names each lane "<question> > <answer>": the question
       is shown once on the band, so each lane keeps only its answer. */
    const asked = bandRoute(stage.lanes.map((ln) => ln.section?.label || ""));
    return {
    routeFrom: asked,
    lanes: stage.lanes.map((lane) => {
      const sec = lane.section;
      const limited = !open && sec?.access?.mode === "chosen";
      const locked = !open && Boolean(sec?.lock);
      const reason = limited ? "restricted" : locked ? "locked" : (sec && closed.has(sec.id)) ? "folded" : "";

      const rows = rowsOf(lane.steps).map((row) => {
        n += 1;
        const at = n;
        // A closed section's cards are counted for the numbering and dropped.
        return reason ? [] : row.map(({ item }, k) => {
          const st = statusById[item.status] || {};
          const end = schedule[item.id]?.end;
          const tools = item.tools?.length ? item.tools : [];
          return {
            /* A guide is read by following the routes, not by counting, so its
               markers keep their shape and carry no number. */
            no: k === 0 ? (flow.type === "guide" ? "" : at) : null,
            title: item.title,
            desc: item.desc || "",
            ...(flow.type === "guide" ? {
              guide: true, decision: !!item.decision, notes: item.notes || "",
              images: (item.images || []).map((im) => ({ url: im.url, caption: im.caption || "" })),
              links: (item.links || []).map((l) => ({ label: l.label, url: l.url })),
            } : {}),
            priority: PRI[item.priority] ? item.priority : "",
            priorityName: PRI[item.priority]?.name || "",
            priorityColor: PRI[item.priority]?.color || "",
            deptName: deptById[item.dept]?.name || "",
            deptColor: deptById[item.dept]?.color || "",
            typeName: typeNames[`${item.dept}:${item.type}`] || "",
            duration: fmtDuration(item.duration),
            statusName: st.name || "",
            statusColor: st.color || "#8E8A96",
            done: item.status === doneStatus,
            when: end ? { day: fmtDay(end), time: fmtTime(end) } : null,
            people: (item.assignees || []).map(person).filter(Boolean),
            tools: tools.map((t) => ({ name: t.name, url: t.url, icon: toolIcon(t.url, 64) })),
            subtasks: (item.subtasks || []).map((t) => ({
              title: t.title, done: !!t.done, people: (t.assignees || []).map(person).filter(Boolean),
            })),
          };
        });
      });

      return {
        label: reason === "restricted" ? "Restricted section" : laneName(sec?.label || "", asked),
        color: sec?.dept ? (deptById[sec.dept]?.color || "") : "",
        closed: reason || null,
        count: lane.steps.length,
        rows: reason ? [] : rows,
      };
    }),
    };
  });

  const steps = (flow.items || []).filter((i) => i.kind === "step").length;
  const done = (flow.items || []).filter((i) => i.kind === "step" && i.status === doneStatus).length;

  return {
    name: flow.name,
    type: flow.type || "playbook",
    desc: flow.desc || "",
    // The products this playbook covers, when it covers any.
    skus: flow.tracksSkus ? (flow.skus || []).map((x) => ({ sku: x.sku, name: x.name || "", desc: x.desc || "" })) : [],
    depts: (flow.depts || []).map((d) => deptById[d]).filter(Boolean).map((d) => ({ name: d.name, color: d.color })),
    state: !flow.startedAt ? "not started" : flow.pausedAt ? "on hold" : "running",
    hideDates: !!flow.hideDates,
    subtasksOpen: !!flow.subtasksOpen,
    steps,
    done,
    stages,
    ...(board ? { board } : {}),
    updatedAt: flow.updatedAt || 0,
  };
}
