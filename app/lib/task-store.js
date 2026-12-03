import "server-only";

import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { randomUUID } from "node:crypto";

const PATHNAME = "sdc/tasks.json";

const pad = (n) => String(n).padStart(2, "0");
const dateOffset = (days) => {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

const DEFAULT_TASKS = [
  { id: "seed-1", title: "Wireframe Quencha PDP", project: "Quencha", desc: "Two-column layout with sticky add-to-cart", status: "inprogress", priority: "high", assignees: ["cn"], start: dateOffset(-1), due: dateOffset(2), time: "", tags: ["web", "ux"], attachments: [{ name: "pdp-wireframe.fig", size: 2415000 }], progress: 45 },
  { id: "seed-2", title: "Update brand colors — CRYSALIS", project: "CRYSALIS", desc: "Apply rebrand palette across the catalog", status: "todo", priority: "medium", assignees: [], start: dateOffset(0), due: dateOffset(4), time: "", tags: ["brand"], attachments: [], progress: 0 },
  { id: "seed-3", title: "Checkout flow redesign", project: "Website Revamp", desc: "Reduce checkout from 4 steps to 2", status: "inreview", priority: "high", assignees: ["cn", "jl", "sp"], start: dateOffset(-4), due: dateOffset(1), time: "14:00", tags: ["web", "cro"], attachments: [{ name: "flow.pdf", size: 530000 }, { name: "specs.docx", size: 82000 }], progress: 85 },
  { id: "seed-4", title: "Reel edits — FITSPIRE", project: "FITSPIRE", desc: "Three reels for launch week", status: "done", priority: "low", assignees: ["sp"], start: dateOffset(-6), due: dateOffset(-2), time: "", tags: ["content"], attachments: [], progress: 100 },
  { id: "seed-5", title: "Email template QA", project: "Daily Tasks", desc: "Check rendering in Outlook and mobile", status: "inreview", priority: "medium", assignees: [], start: dateOffset(-2), due: dateOffset(0), time: "", tags: ["email", "qa"], attachments: [], progress: 80 },
  { id: "seed-6", title: "Product shoot — SCRUBZ", project: "SCRUBZ", desc: "Studio booking and shot list", status: "todo", priority: "medium", assignees: ["sp"], start: dateOffset(1), due: dateOffset(5), time: "09:00", tags: ["shoot"], attachments: [], progress: 0 },
  { id: "seed-7", title: "Design system audit", project: "Sunbeams Lifestyle", desc: "Consolidate button and form tokens", status: "inprogress", priority: "medium", assignees: ["cn"], start: dateOffset(-3), due: dateOffset(3), time: "", tags: ["design", "system"], attachments: [{ name: "audit.xlsx", size: 120000 }], progress: 50 },
  { id: "seed-8", title: "Fix nav overflow bug", project: "Website Revamp", desc: "Mobile menu clips on iOS Safari", status: "todo", priority: "high", assignees: ["jl"], start: dateOffset(-2), due: dateOffset(-1), time: "", tags: ["bug", "web"], attachments: [], progress: 0 },
  { id: "seed-9", title: "Landing hero animation", project: "PRIMEO", desc: "Subtle parallax on scroll", status: "inprogress", priority: "low", assignees: ["cn"], start: dateOffset(0), due: dateOffset(6), time: "", tags: ["web", "motion"], attachments: [], progress: 35 },
  { id: "seed-10", title: "Publish blog — Nest Design Lab", project: "Nest Design Lab", desc: "SEO pass and hero image", status: "done", priority: "low", assignees: [], start: dateOffset(-8), due: dateOffset(-5), time: "", tags: ["content", "seo"], attachments: [], progress: 100 },
];

const cleanDate = (value) => {
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
};

/* Tasks made before a creation date was ever recorded do not have one. Both
   the Tasks page and the Time Blocking page fill in the start date on the day
   a task is written, so it stands in for those, and only when it is not in the
   future: a start someone set ahead of time says nothing about when the task
   was made. Anything derived this way is marked, so it is never presented as
   an exact record. */
const inferredCreatedAt = (task) => {
  const start = cleanDate(task?.start);
  if (!start) return 0;
  const ms = Date.parse(`${start}T00:00:00Z`);
  if (!Number.isFinite(ms) || ms > Date.now()) return 0;
  return ms;
};

// A subtask carries its own status and due date. The done flag stays in step
// with the status, because the cards, progress bars and the Monday archive all
// read done, and two sources of truth would drift.
const cleanSubtasks = (items) => (
  Array.isArray(items)
    ? items
        .map((s) => {
          const status = String(s?.status || "").trim();
          const done = status ? status === "done" : Boolean(s?.done);
          const due = String(s?.due || "").trim();
          return {
            id: String(s?.id || `st-${randomUUID()}`),
            title: String(s?.title || "").trim().slice(0, 200),
            done,
            status: status || (done ? "done" : "todo"),
            due: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : "",
            // Who is on this step. A step may be someone else's work entirely.
            assignees: [...new Set(Array.isArray(s?.assignees)
              ? s.assignees.map(String).map((x) => x.trim()).filter(Boolean)
              : [])].slice(0, 20),
          };
        })
        .filter((s) => s.title)
        .slice(0, 100)
    : []
);

const cleanAttachments = (items) => (
  Array.isArray(items)
    ? items
        .filter((item) => !item?.uploading)
        .map((item) => {
          const out = {
            name: String(item?.name || "Attachment").slice(0, 255),
            size: Math.max(0, Number(item?.size) || 0),
          };
          if (item?.url) out.url = String(item.url);
          if (item?.contentType) out.contentType = String(item.contentType);
          return out;
        })
    : []
);

function normalizeTask(task = {}) {
  const progress = task.progress == null || task.progress === ""
    ? undefined
    : Math.min(100, Math.max(0, Number(task.progress) || 0));

  const statusRaw = String(task.status || "").trim();
  const status = /^[a-z0-9][a-z0-9_-]*$/i.test(statusRaw) ? statusRaw : "todo";

  /* The departments this task sits on. A task saved before this took more than
     one keeps the single one it had, so nothing needs migrating. The first is
     the home department and is never dropped. */
  const departments = (() => {
    const listed = Array.isArray(task.departments)
      ? [...new Set(task.departments.map((d) => String(d || "").trim()).filter(Boolean))]
      : [];
    if (listed.length) return listed.slice(0, 12);
    const home = String(task.department || "").trim();
    return home ? [home] : ["sdc"];
  })();

  const recorded = Number(task.createdAt) > 0 ? Number(task.createdAt) : 0;
  const inferred = recorded ? 0 : inferredCreatedAt(task);
  const createdAt = recorded || inferred;
  // Stays marked once derived, so an edit does not quietly promote it to exact.
  const createdApprox = createdAt ? (inferred ? true : task.createdAtApprox === true) : false;

  return {
    id: String(task.id || `task-${randomUUID()}`),
    title: String(task.title || "Untitled task").trim() || "Untitled task",
    project: String(task.project || "Daily Tasks"),
    /* A task can belong to more than one department, so it shows on each of
       their boards. `department` stays the first one, which is the department
       it was made in, and is what everything written before this still reads. */
    department: departments[0],
    departments,
    // Who made it, so a task can be traced to a member and their department.
    createdBy: String(task.createdBy || "").trim(),
    desc: String(task.desc || ""),
    notes: String(task.notes || ""),
    status,
    priority: ["low", "medium", "high"].includes(task.priority) ? task.priority : "medium",
    assignees: [...new Set(Array.isArray(task.assignees) ? task.assignees.map(String).filter(Boolean) : [])],
    start: cleanDate(task.start),
    due: cleanDate(task.due),
    time: /^\d{2}:\d{2}$/.test(String(task.time || "")) ? String(task.time) : "",
    tags: [...new Set(Array.isArray(task.tags) ? task.tags.map((tag) => String(tag).trim()).filter(Boolean) : [])],
    attachments: cleanAttachments(task.attachments),
    subtasks: cleanSubtasks(task.subtasks),
    // When the task was made, kept for reference only.
    ...(createdAt ? { createdAt } : {}),
    ...(createdApprox ? { createdAtApprox: true } : {}),

    /* In the trash rather than gone. Deleting puts a task here so it can be
       put back; emptying the trash is what actually removes it. */
    ...(task.deleted ? {
      deleted: true,
      deletedAt: Number(task.deletedAt) > 0 ? Number(task.deletedAt) : Date.now(),
      deletedBy: String(task.deletedBy || "").trim(),
    } : {}),
    ...(progress == null ? {} : { progress }),
    ...(task.larkRecordId ? { larkRecordId: String(task.larkRecordId) } : {}),
    ...(task.doneAt ? { doneAt: Number(task.doneAt) } : {}),
    ...(task.archived ? { archived: true } : {}),
  };
}

function makeInitialState() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    tasks: DEFAULT_TASKS.map(normalizeTask),
  };
}

async function parseResult(result) {
  if (!result?.stream) return null;
  const text = await new Response(result.stream).text();
  const parsed = JSON.parse(text);
  return {
    version: 1,
    updatedAt: parsed.updatedAt || new Date().toISOString(),
    tasks: Array.isArray(parsed.tasks) ? parsed.tasks.map(normalizeTask) : [],
  };
}

async function createInitialBlob() {
  const state = makeInitialState();
  const blob = await put(PATHNAME, JSON.stringify(state), {
    access: "private",
    contentType: "application/json",
    allowOverwrite: true,
    addRandomSuffix: false,
    cacheControlMaxAge: 0,
  });
  return { state, etag: blob.etag };
}

export async function readTasksState({ ifNoneMatch } = {}) {
  const result = await get(PATHNAME, {
    access: "private",
    useCache: false,
    ifNoneMatch: ifNoneMatch || undefined,
  });

  if (!result) return createInitialBlob();
  if (result.statusCode === 304) return { notModified: true, etag: result.blob.etag };

  const state = await parseResult(result);
  if (!state) return createInitialBlob();
  return { state, etag: result.blob.etag, notModified: false };
}

function isEtagConflict(error) {
  return error instanceof BlobPreconditionFailedError ||
    error?.name === "BlobPreconditionFailedError" ||
    /precondition failed|etag mismatch/i.test(String(error?.message || ""));
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// How long a deleted task waits in the trash before it goes for good.
export const TRASH_DAYS = 30;
const TRASH_MS = TRASH_DAYS * 24 * 60 * 60 * 1000;

export const trashExpiresAt = (task) =>
  (Number(task?.deletedAt) > 0 ? Number(task.deletedAt) + TRASH_MS : 0);

/* Anything that has sat in the trash past its time is removed on the next
   write, so the store does not grow without end and nobody has to remember to
   empty it. A task with no recorded date is kept rather than guessed at. */
const dropExpiredTrash = (tasks) => {
  const now = Date.now();
  return tasks.filter((task) => {
    if (!task?.deleted) return true;
    const expires = trashExpiresAt(task);
    return !expires || expires > now;
  });
};

export async function mutateTasks(mutator, maxAttempts = 12) {
  let lastError;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const current = await readTasksState();
    const nextTasks = await mutator(current.state.tasks.map((task) => ({
      ...task,
      assignees: [...task.assignees],
      tags: [...task.tags],
      attachments: task.attachments.map((attachment) => ({ ...attachment })),
    })));
    const nextState = {
      version: 1,
      updatedAt: new Date().toISOString(),
      // The trash clears itself as the board is used, so it needs no schedule.
      tasks: dropExpiredTrash(nextTasks.map(normalizeTask)),
    };

    try {
      const blob = await put(PATHNAME, JSON.stringify(nextState), {
        access: "private",
        contentType: "application/json",
        allowOverwrite: true,
        addRandomSuffix: false,
        cacheControlMaxAge: 0,
        ifMatch: current.etag,
      });
      return { state: nextState, etag: blob.etag };
    } catch (error) {
      if (!isEtagConflict(error)) throw error;
      lastError = error;
      await wait(25 * (attempt + 1));
    }
  }

  const latest = await readTasksState();
  const finalTasks = await mutator(latest.state.tasks.map((task) => ({
    ...task,
    assignees: [...task.assignees],
    tags: [...task.tags],
    attachments: task.attachments.map((attachment) => ({ ...attachment })),
  })));
  const finalState = {
    version: 1,
    updatedAt: new Date().toISOString(),
    tasks: finalTasks.map(normalizeTask),
  };

  try {
    const blob = await put(PATHNAME, JSON.stringify(finalState), {
      access: "private",
      contentType: "application/json",
      allowOverwrite: true,
      addRandomSuffix: false,
      cacheControlMaxAge: 0,
    });
    return { state: finalState, etag: blob.etag };
  } catch (error) {
    throw lastError || error;
  }
}

// A completion date typed in by hand: must be a real past (or today) time.
function validDoneAt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 946684800000 && n <= Date.now() + 86400000 ? n : null;
}

export function createTask(data = {}) {
  // Stamped once, here, so it records when the task was actually made.
  const task = { ...data, id: `task-${randomUUID()}`, createdAt: Date.now(), createdAtApprox: false };
  const chosen = validDoneAt(task.doneAt);
  if (task.status === "done") task.doneAt = chosen ?? Date.now();
  else delete task.doneAt;
  return normalizeTask(task);
}

export function updateTask(existing, data = {}) {
  if (!existing) throw new Error("Task not found.");
  // The creation date is a record, not something an edit may rewrite.
  const merged = { ...existing, ...data, id: existing.id,
    createdAt: existing.createdAt, createdAtApprox: existing.createdAtApprox };

  /* An edit that names a single department, the way everything did before a
     task could sit on several, means exactly that one. Without this the old
     list would survive the merge and quietly win. */
  if (data.department !== undefined && data.departments === undefined) {
    merged.departments = [String(data.department || "").trim()].filter(Boolean);
  }
  const wasDone = existing.status === "done";
  const isDone = merged.status === "done";
  const chosen = validDoneAt(data.doneAt);              // a date set by hand wins
  if (!isDone) delete merged.doneAt;                    // reopened → clear
  else if (chosen != null) merged.doneAt = chosen;
  else if (!wasDone) merged.doneAt = Date.now();        // just completed → stamp now
  // if it was and still is done, keep the original doneAt
  return normalizeTask(merged);
}
