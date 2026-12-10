import "server-only";
import { backoff, isEtagConflict, MAX_ATTEMPTS } from "./blob-retry";

import { get, put } from "@vercel/blob";
import { randomBytes, randomUUID } from "node:crypto";

import { deptBlobPath, LEGACY_DEPT, isValidDeptId } from "./dept-path";
import { listDepartments } from "./department-store";
import { normalizeDuration, normalizeLinks, normalizePriority } from "./flow-template-store";
import { normalizeTools } from "./tool-links";

// A playbook is one process from start to finish — "new SKU launch", "monthly
// campaign refresh". Its items are an ordered mix of steps and section
// dividers, and each step carries the department that owns it, so one playbook
// runs across E-commerce, Marketing and Digital Creative.
//   sdc/flows.json   depts/<id>/flows.json
const FILE = "flows";
const pathFor = (dept) => deptBlobPath(dept, FILE);

const EVENT_KINDS = ["run", "plug", "step", "sub", "edit"];

const clean = (value, max) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const multiline = (value, max) => String(value ?? "").trim().slice(0, max);
const id = (prefix) => `${prefix}-${randomUUID()}`;
const stamp = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null);

function normalizeSubtask(task = {}) {
  return {
    id: String(task.id || id("st")),
    title: clean(task.title, 160) || "Untitled subtask",
    done: !!task.done,
    /* Several people may be on one subtask. A subtask saved when it held a
       single person keeps that person as the first of the list, so nothing
       already written needs migrating. */
    assignees: [...new Set([
      ...(Array.isArray(task.assignees) ? task.assignees : []),
      ...(task.assignee ? [task.assignee] : []),
    ].map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 20),
  };
}

/* Pictures on a guide card. Each is a link (an upload from this app, or any
   web address) with an optional caption. Kept off the step entirely when there
   are none, so a card without pictures is stored exactly as it was before. */
function normalizeImages(list) {
  /* How wide and how tall the picture is, when whoever added it could read it.
     A card is drawn to the picture's own proportions, so keeping these means a
     board opens at the right height rather than settling as pictures load. */
  const side = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Math.min(20000, Math.round(Number(n))) : 0);
  return (Array.isArray(list) ? list : [])
    .map((img) => ({
      url: /^https?:\/\//i.test(String(img?.url || "")) ? clean(img.url, 600) : "",
      caption: clean(img?.caption, 160),
      ...(side(img?.w) && side(img?.h) ? { w: side(img.w), h: side(img.h) } : {}),
    }))
    .filter((img) => img.url)
    .slice(0, 12);
}

const clampPos = (value) => Math.max(-40000, Math.min(40000, Math.round(Number(value) || 0)));

function normalizeStep(step = {}) {
  const statusRaw = String(step.status || "").trim();
  const images = normalizeImages(step.images);
  return {
    kind: "step",
    id: String(step.id || id("step")),
    title: clean(step.title, 160) || "Untitled step",
    dept: isValidDeptId(step.dept) ? String(step.dept) : "",
    type: String(step.type || "").replace(/[^a-z0-9-]/gi, "").toLowerCase().slice(0, 30),
    status: /^[a-z0-9][a-z0-9_-]*$/i.test(statusRaw) ? statusRaw : "todo",
    priority: normalizePriority(step.priority),
    duration: normalizeDuration(step.duration),
    assignees: [...new Set(Array.isArray(step.assignees) ? step.assignees.map(String).filter(Boolean) : [])].slice(0, 20),
    subtasks: (Array.isArray(step.subtasks) ? step.subtasks : []).map(normalizeSubtask).slice(0, 50),
    desc: multiline(step.desc, 2000),
    notes: multiline(step.notes, 4000),
    links: normalizeLinks(step.links),
    /* Optional: the sites the work is done in. Kept as links only, with the
       name and the icon worked out from each one. */
    tools: normalizeTools(step.tools),
    /* Guides only: the card is a decision (a question with branches) rather
       than an actual step. Absent means an ordinary step. */
    ...(step.decision ? { decision: true } : {}),
    ...(images.length ? { images } : {}),
    /* Runs beside the step before it rather than after it. A run of these
       makes one row of columns, which is how a stage fans out. Set by
       dropping a card on the right-hand edge of another. */
    ...(step.beside ? { beside: true } : {}),
    /* Guides drawn as a board: where the card sits on it. Kept to whole
       pixels and within a sane range, so a stray number cannot throw a card
       a million pixels away. A card without them has not been placed yet. */
    ...(Number.isFinite(Number(step.x)) && Number.isFinite(Number(step.y))
      ? { x: clampPos(step.x), y: clampPos(step.y) }
      : {}),
    ...(stamp(step.doneAt) ? { doneAt: stamp(step.doneAt) } : {}),
    ...(step.templateId ? { templateId: String(step.templateId).slice(0, 60) } : {}),
    ...(step.taskId ? { taskId: String(step.taskId).slice(0, 60) } : {}),
  };
}

/* Who may see a section's work.

   "all" is how every section starts and how every section saved before this
   behaves: anyone who can open the playbook sees it. "chosen" closes it to the
   department that owns it, plus whatever other departments and people are
   named here. An admin always sees everything. */
function normalizeAccess(access = {}) {
  const mode = access?.mode === "chosen" ? "chosen" : "all";
  if (mode === "all") return { mode: "all", depts: [], people: [] };
  return {
    mode,
    depts: [...new Set((Array.isArray(access.depts) ? access.depts : []).filter(isValidDeptId).map(String))].slice(0, 20),
    people: [...new Set((Array.isArray(access.people) ? access.people : [])
      .map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 60),
  };
}

/* The PIN on a locked section. `pin` is the salted hash, never the code, and
   it is stripped before a playbook is sent to a browser. */
function normalizeLock(lock) {
  const pin = String(lock?.pin || "").trim();
  if (!pin) return null;
  return {
    pin: pin.slice(0, 200),
    by: String(lock?.by || "").slice(0, 40),
    at: stamp(lock?.at) || Date.now(),
  };
}

// A divider is a label only: it groups the steps under it so everyone can see
// where the work hands over.
function normalizeSection(section = {}) {
  const lock = normalizeLock(section.lock);
  return {
    kind: "section",
    id: String(section.id || id("sec")),
    label: clean(section.label, 80) || "Section",
    dept: isValidDeptId(section.dept) ? String(section.dept) : "",
    /* A lane of the stage above rather than a stage of its own. Consecutive
       sections marked this way sit side by side and all start together; the
       next unmarked section closes the band and waits for the slowest lane. */
    ...(section.alongside ? { alongside: true } : {}),
    access: normalizeAccess(section.access),
    ...(lock ? { lock } : {}),
  };
}

const normalizeItem = (item = {}) => (item.kind === "section" ? normalizeSection(item) : normalizeStep(item));

function normalizeEvent(event = {}) {
  return {
    id: String(event.id || id("ev")),
    at: stamp(event.at) || Date.now(),
    who: String(event.who || "").slice(0, 40),
    verb: clean(event.verb, 120),
    subject: clean(event.subject, 180),
    kind: EVENT_KINDS.includes(event.kind) ? event.kind : "edit",
  };
}

/* A read-only link anyone can open. The token is the whole credential, so it
   is long and random, and it is kept even while sharing is off so turning it
   back on gives back the same link.

   `mode` is which board the link shows: "all" opens every section that is not
   limited or locked, "screen" also leaves closed whichever sections the person
   who shared it had folded away, which is the list in `folded`. */
function normalizeShare(share = {}) {
  return {
    enabled: Boolean(share?.enabled),
    token: clean(share?.token, 60) || randomBytes(24).toString("hex"),
    mode: share?.mode === "screen" ? "screen" : "all",
    folded: [...new Set((Array.isArray(share?.folded) ? share.folded : [])
      .map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 200),
    /* Off unless someone says otherwise: a section kept to chosen people, or
       held behind a PIN, is closed on the public page. Turning this on puts
       those cards in front of anyone with the link, which is a decision worth
       making on purpose rather than inheriting. */
    includeClosed: Boolean(share?.includeClosed),
  };
}

/* The products a playbook covers.

   Some playbooks are about particular SKUs, a launch above all, and some are
   not: a monthly refresh covers no product in particular. `tracksSkus` is that
   choice, kept apart from the list itself so a playbook can be marked as
   covering products before anyone has typed one in. */
function normalizeSku(entry = {}) {
  const code = String(entry.sku ?? entry.code ?? "").toUpperCase().replace(/\s+/g, " ").trim().slice(0, 60);
  if (!code) return null;
  const qty = Number(entry.qty);
  return {
    sku: code,
    /* The product's name, and a line about it. A record from before there was
       a name field kept its text under name, which is where it stays. */
    name: clean(entry.name, 160),
    ...(clean(entry.desc ?? entry.description, 240) ? { desc: clean(entry.desc ?? entry.description, 240) } : {}),
    ...(Number.isFinite(qty) && qty > 0 ? { qty: Math.round(qty) } : {}),
    // Where it came from: typed in here, or handed over by the SKU app.
    ...(entry.via === "sku-app" ? { via: "sku-app" } : {}),
  };
}

function normalizeSkus(list) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const item = normalizeSku(entry);
    if (!item || seen.has(item.sku)) continue;
    seen.add(item.sku);
    out.push(item);
  }
  return out.slice(0, 300);
}

/* Where a playbook came from, when something else made it. Kept so the same
   announcement arriving twice does not make a second playbook, and so the
   board can say where this one came from. */
function normalizeSource(source) {
  const app = clean(source?.app, 30);
  if (!app) return null;
  return {
    app,
    ...(source?.key ? { key: clean(source.key, 120) } : {}),
    ...(source?.label ? { label: clean(source.label, 120) } : {}),
    at: stamp(source?.at) || Date.now(),
  };
}

/* The lines between a guide's cards: both ends must be cards of this guide,
   nothing points at itself, and the same line is never kept twice. Named
   apart from a step's own links, which are web addresses. */
function normalizeLines(lines, items) {
  const ids = new Set((Array.isArray(items) ? items : [])
    .filter((x) => x && x.kind !== "section" && x.id).map((x) => String(x.id)));
  const out = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    const from = String(line?.from || "");
    const to = String(line?.to || "");
    if (!ids.has(from) || !ids.has(to) || from === to) continue;
    if (out.some((l) => l.from === from && l.to === to)) continue;
    /* What the route is called: the "Yes" or "No" written on the arrow in a
       flowchart. Kept short, since it is drawn on the line itself. */
    const label = clean(line?.label, 40);
    out.push(label ? { from, to, label } : { from, to });
  }
  return out.slice(0, 900);
}

function normalizeFlow(flow = {}) {
  const source = normalizeSource(flow.source);
  const depts = [...new Set((Array.isArray(flow.depts) ? flow.depts : []).filter(isValidDeptId).map(String))].slice(0, 12);
  return {
    id: String(flow.id || id("flow")),
    name: clean(flow.name, 120) || "Untitled playbook",
    desc: multiline(flow.desc, 1000),
    depts,
    /* Two kinds of playbook. Absent is the ordinary one: steps that are
       scheduled, assigned and played. "guide" is a reference procedure, read
       top to bottom, whose cards carry pictures, links and details and can be
       marked as a decision. */
    ...(flow.type === "guide" ? { type: "guide" } : {}),
    items: (Array.isArray(flow.items) ? flow.items : []).map(normalizeItem).slice(0, 300),
    /* A guide drawn as a flowchart keeps the lines between its cards, and the
       rows and columns on screen are worked out from them. A guide with no
       lines is still read in the order its cards are in. */
    ...(normalizeLines(flow.lines, flow.items).length
      ? { lines: normalizeLines(flow.lines, flow.items) }
      : {}),
    history: (Array.isArray(flow.history) ? flow.history : []).map(normalizeEvent).slice(-300),
    createdAt: stamp(flow.createdAt) || Date.now(),
    updatedAt: stamp(flow.updatedAt) || Date.now(),
    share: normalizeShare(flow.share),
    ...(flow.tracksSkus ? { tracksSkus: true } : {}),
    skus: normalizeSkus(flow.skus),
    ...(stamp(flow.startedAt) ? { startedAt: stamp(flow.startedAt) } : {}),
    ...(stamp(flow.pausedAt) ? { pausedAt: stamp(flow.pausedAt) } : {}),
    ...(Number(flow.pausedMs) > 0 ? { pausedMs: Number(flow.pausedMs) } : {}),
    /* Whether a step shows its subtasks without being opened. Off by default,
       so a long playbook stays readable; on, every step is expanded. */
    ...(flow.subtasksOpen ? { subtasksOpen: true } : {}),
    /* Some playbooks are a checklist rather than a schedule, so the projected
       dates can be put away on the board and in the exported picture. */
    ...(flow.hideDates ? { hideDates: true } : {}),
    /* A pattern rather than a job. A template is kept out of the ordinary
       list, has no run clock of its own, and is what new playbooks are copied
       from, by hand or by another tool handing over a new product. */
    ...(flow.isTemplate ? { isTemplate: true } : {}),
    /* The one template the SKU app copies when a container is announced.
       Only meaningful on a template. */
    ...(flow.skuTemplate ? { skuTemplate: true } : {}),
    ...(source ? { source } : {}),
    ...(flow.archived ? { archived: true } : {}),
    ...(flow.deleted ? { deleted: true } : {}),
    ...(stamp(flow.deletedAt) ? { deletedAt: stamp(flow.deletedAt) } : {}),
    ...(flow.createdBy ? { createdBy: String(flow.createdBy).slice(0, 40) } : {}),
  };
}

function makeInitialState() {
  return { version: 1, updatedAt: new Date().toISOString(), flows: [] };
}

async function createInitialBlob(dept) {
  const state = makeInitialState();
  const blob = await put(pathFor(dept), JSON.stringify(state), {
    access: "private",
    contentType: "application/json",
    allowOverwrite: true,
    addRandomSuffix: false,
    cacheControlMaxAge: 0,
  });
  return { state, etag: blob.etag };
}

export async function readFlowsState({ dept = LEGACY_DEPT, ifNoneMatch } = {}) {
  // On the very first run there is no blob yet, and a private blob that does
  // not exist throws rather than returning empty — seed it instead of failing.
  let result = null;
  try {
    result = await get(pathFor(dept), {
      access: "private",
      useCache: false,
      ifNoneMatch: ifNoneMatch || undefined,
    });
  } catch (error) {
    const message = String(error?.message || "");
    if (!/not.?found|404|does not exist/i.test(message)) throw error;
  }
  if (!result) return createInitialBlob(dept);
  if (result.statusCode === 304) return { notModified: true, etag: result.blob.etag };
  if (!result.stream) return createInitialBlob(dept);

  let parsed;
  try {
    parsed = JSON.parse(await new Response(result.stream).text());
  } catch {
    return createInitialBlob(dept); // unreadable blob — start it again
  }

  return {
    state: {
      version: 1,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      flows: (Array.isArray(parsed.flows) ? parsed.flows : []).map(normalizeFlow),
    },
    etag: result.blob.etag,
    notModified: false,
  };
}

/* A playbook stays in the department it was made in, but it belongs to every
   department named on it, so the list has to be gathered from all of them.
   Read side by side, and a department whose file cannot be read is skipped
   rather than taking the whole list down with it. */
export async function readFlowsEverywhere() {
  const departments = await listDepartments();
  const ids = [...new Set([LEGACY_DEPT, ...departments.map((d) => d.id)])].filter(isValidDeptId);

  return Promise.all(ids.map(async (dept) => {
    try {
      const result = await readFlowsState({ dept });
      return { dept, flows: result.state.flows, etag: result.etag || "" };
    } catch (error) {
      console.error(`Playbooks: could not read ${dept}`, error?.message || error);
      return { dept, flows: [], etag: "" };
    }
  }));
}

/* Which department's file holds this playbook. The board says where it read it
   from, which is right almost every time; the search is there for a stale
   browser and for anything that asks without saying. */
export async function findFlowHome(flowId, preferred) {
  if (preferred && isValidDeptId(preferred)) {
    try {
      const result = await readFlowsState({ dept: preferred });
      if (result.state.flows.some((flow) => flow.id === flowId)) return preferred;
    } catch { /* fall through to the search */ }
  }
  const everywhere = await readFlowsEverywhere();
  return everywhere.find(({ flows }) => flows.some((flow) => flow.id === flowId))?.dept || null;
}

export async function mutateFlows(dept, mutator, maxAttempts = MAX_ATTEMPTS) {
  let lastError;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const current = await readFlowsState({ dept });
    const next = await mutator(current.state.flows.map((flow) => JSON.parse(JSON.stringify(flow))));
    const nextState = { version: 1, updatedAt: new Date().toISOString(), flows: next.map(normalizeFlow) };
    try {
      const blob = await put(pathFor(dept), JSON.stringify(nextState), {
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
      await backoff(attempt);
    }
  }

  // Fallback: re-apply to the newest copy and save unconditionally, so a
  // person's change never fails outright on a busy playbook.
  const latest = await readFlowsState({ dept });
  const finalFlows = await mutator(latest.state.flows.map((flow) => JSON.parse(JSON.stringify(flow))));
  const finalState = { version: 1, updatedAt: new Date().toISOString(), flows: finalFlows.map(normalizeFlow) };
  try {
    const blob = await put(pathFor(dept), JSON.stringify(finalState), {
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

/* The playbook behind a public link, and the department whose file holds it.
   A playbook in the trash stops answering, so a link dies with it. */
export async function getSharedFlow(token) {
  const wanted = String(token || "").trim();
  if (!/^[a-f0-9]{24,64}$/i.test(wanted)) return null;

  const everywhere = await readFlowsEverywhere();
  for (const { dept, flows } of everywhere) {
    const found = flows.find((flow) => flow.share?.enabled && flow.share.token === wanted && !flow.deleted);
    if (found) return { flow: found, dept };
  }
  return null;
}

/* A copy is a fresh playbook, so it does not inherit the original's link. */
export function createFlow(data = {}) {
  const now = Date.now();
  return normalizeFlow({ ...data, id: id("flow"), createdAt: now, updatedAt: now, share: undefined });
}

export function updateFlow(existing, data = {}) {
  if (!existing) throw new Error("Playbook not found.");
  return normalizeFlow({
    ...existing,
    ...data,
    id: existing.id,
    createdAt: existing.createdAt,
    history: existing.history,
    updatedAt: Date.now(),
  });
}

// The log is append-only: who did what, when. The server stamps the actor and
// the time so a client can't claim either.
export function appendEvent(flow, event, actorId) {
  if (!event || !event.verb) return flow;
  const entry = normalizeEvent({ ...event, who: actorId, at: Date.now() });
  const history = [...(flow.history || []), entry].slice(-300);
  return { ...flow, history };
}

// A copy is a fresh run of the process, not a record of the old one: new ids,
// every status back to the start, no completion dates, no run clock.
export function reseedItems(items) {
  return (Array.isArray(items) ? items : []).map((item) => {
    if (item?.kind === "section") return normalizeSection({ ...item, id: id("sec") });
    const { taskId: _t, doneAt: _d, ...rest } = item || {};
    return normalizeStep({
      ...rest,
      id: id("step"),
      status: "todo",
      subtasks: (rest.subtasks || []).map((task) => ({ ...task, id: id("st"), done: false })),
    });
  });
}
