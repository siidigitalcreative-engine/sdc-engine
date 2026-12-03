import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { isAdmin, isHod } from "./access";
import { readFlowsEverywhere } from "./flow-store";

/* Who sees which part of a playbook.

   A section is open to everyone by default. Closed, it belongs to the
   department that owns it, plus whatever departments and people are named on
   it; an admin sees every section everywhere. On top of that a section can
   carry a PIN, set by an admin or by the head of the department that owns it,
   and its work stays hidden until the PIN is entered.

   None of this is done in the browser. A section a person may not see is
   emptied out before the playbook leaves the server, and anything they could
   not see is put back when they save, so a change made from a partial view can
   never wipe the rest. */

const OPEN_COOKIE = "sdc_pb_open";
const OPEN_HOURS = 12;
const MAX_OPEN = 60;

const deptOf = (m) => String(m?.department || m?.dept || "").trim();

/* May this person set the lock and the viewer list on this section: an admin
   anywhere, the head of the department that owns it, and the head of the
   playbook's own department for a section that names none. */
export function canManageSection(actor, section, flowDept) {
  if (isAdmin(actor)) return true;
  if (!isHod(actor)) return false;
  const owner = String(section?.dept || "") || String(flowDept || "");
  return Boolean(owner) && deptOf(actor) === owner;
}

/* The playbooks of one department: the ones made there, and the ones made
   elsewhere that name it among the departments involved. Each carries the
   department whose file holds it, so a save from any of them goes back to the
   right place, and one combined tag for the browser's cache. */
export async function flowsInvolving(dept) {
  const everywhere = await readFlowsEverywhere();
  const flows = [];
  for (const home of everywhere) {
    for (const flow of home.flows) {
      if (home.dept === dept || (flow.depts || []).includes(dept)) flows.push({ ...flow, home: home.dept });
    }
  }
  return { flows, etag: everywhere.map((h) => h.etag).join(".") };
}

/* A playbook belongs to the department it was made in and to every department
   named on it, so anyone in one of those may open it and save their part of
   it. An admin may open any of them. */
export function canTouchFlow(actor, flow, home) {
  if (isAdmin(actor)) return true;
  const mine = deptOf(actor);
  if (!mine) return false;
  return home === mine || (flow?.depts || []).includes(mine);
}

export function canSeeSection(actor, section) {
  if (isAdmin(actor)) return true;
  const access = section?.access;
  if (!access || access.mode !== "chosen") return true;
  const mine = deptOf(actor);
  if (mine && section.dept && mine === section.dept) return true;         // their own department's work
  if (mine && (access.depts || []).includes(mine)) return true;
  return (access.people || []).includes(String(actor?.id || ""));
}

/* A locked section opens for whoever may change the lock — they can reset the
   PIN anyway, so keeping them out would only invite lockouts — and for anyone
   who has entered it. */
export function isSectionOpen(actor, section, flowId, opened, flowDept) {
  if (!section?.lock) return true;
  if (canManageSection(actor, section, flowDept)) return true;
  return opened.has(`${flowId}:${section.id}`);
}

/* ------------------------------ the cookie ------------------------------- */

/* Which sections this person has entered the PIN for. Signed with the same
   secret their login token uses, so it cannot be forged or carried to another
   account, and it expires on its own. */

const encode = (value) => Buffer.from(value).toString("base64url");
const decode = (value) => Buffer.from(value, "base64url").toString("utf8");
const sign = (payload, secret) => createHmac("sha256", String(secret || "")).update(payload).digest("base64url");

export function readOpenSections(request, member) {
  const out = new Set();
  const token = request?.cookies?.get?.(OPEN_COOKIE)?.value;
  if (!token || !member?.pinHash) return out;

  const [payload, supplied] = String(token).split(".");
  if (!payload || !supplied) return out;

  const expected = sign(payload, member.pinHash);
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return out;

  let data;
  try { data = JSON.parse(decode(payload)); } catch { return out; }
  if (data?.m !== member.id) return out;

  const now = Date.now();
  for (const entry of Array.isArray(data.k) ? data.k : []) {
    if (entry?.k && Number(entry.x) > now) out.add(String(entry.k));
  }
  return out;
}

export function writeOpenSections(response, member, keys) {
  const now = Date.now();
  const list = [...keys].slice(-MAX_OPEN).map((k) => ({ k: String(k), x: now + OPEN_HOURS * 3600 * 1000 }));
  const payload = encode(JSON.stringify({ m: member.id, k: list }));
  response.cookies.set(OPEN_COOKIE, `${payload}.${sign(payload, member.pinHash)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: OPEN_HOURS * 3600,
  });
  return response;
}

/* ------------------------------ redaction -------------------------------- */

/* The stub that stands in for a step this person may not read. It keeps the
   id, the place in the order and the length of the work, so the numbers down
   the side and the projected dates still line up with what everyone else
   sees, and carries nothing else. */
const stubStep = (step) => ({
  kind: "step",
  id: step.id,
  locked: true,
  dept: step.dept || "",
  duration: step.duration,
  ...(step.beside ? { beside: true } : {}),
});

// What a browser is allowed to know about a lock: that there is one.
const publicLock = (lock) => (lock ? { on: true, by: lock.by || "", at: lock.at || 0 } : undefined);

/* One playbook as this person may see it. `restricted` means the label itself
   is withheld; `lock.on` with hidden steps means they know the section is
   there and need the PIN. */
export function redactFlow(flow, actor, opened) {
  const items = [];
  let hiding = null;        // "restricted" | "locked" | null

  for (const item of flow.items || []) {
    if (item.kind === "section") {
      const seen = canSeeSection(actor, item);
      const open = isSectionOpen(actor, item, flow.id, opened, flow.depts?.[0]);
      hiding = !seen ? "restricted" : (!open ? "locked" : null);

      const { lock, ...rest } = item;
      items.push({
        ...rest,
        ...(hiding === "restricted"
          ? { label: "Restricted", dept: item.dept, restricted: true, access: { mode: "chosen", depts: [], people: [] } }
          : {}),
        ...(lock ? { lock: publicLock(lock), locked: hiding === "locked" } : {}),
      });
      continue;
    }
    items.push(hiding ? stubStep(item) : item);
  }

  /* While the link is on, the address is already public, so anyone on the
     playbook may have it and pass it on. While it is off, the token is a
     credential waiting to be used, so it stays with the people who may turn
     sharing on. */
  const shareOn = Boolean(flow.share?.enabled);
  const share = flow.share && (shareOn || isAdmin(actor) || isHod(actor))
    ? flow.share
    : { enabled: false, mode: flow.share?.mode || "all", token: "", folded: [] };

  return { ...flow, items, share };
}

export const redactFlows = (flows, actor, opened) => flows.map((flow) => redactFlow(flow, actor, opened));

/* ---------------------------- write protection ---------------------------- */

/* Everything in the stored copy this person could not see, in order, each with
   the visible item it sat between. A piece that never reached their browser
   goes back in front of whatever used to follow it, which survives their
   moving the cards around it. */
function protectedList(stored, actor, opened) {
  const items = stored.items || [];
  const hidden = [];
  let hiding = false;

  items.forEach((item, i) => {
    if (item.kind === "section") {
      const seen = canSeeSection(actor, item);
      hiding = !seen || !isSectionOpen(actor, item, stored.id, opened, stored.depts?.[0]);
      // The section's own row stays unless they may not see it at all.
      hidden[i] = !seen;
      return;
    }
    hidden[i] = hiding;
  });

  const out = [];
  items.forEach((item, i) => {
    if (!hidden[i]) return;
    let after = null;
    for (let k = i - 1; k >= 0; k -= 1) if (!hidden[k]) { after = items[k].id; break; }
    let before = null;
    for (let k = i + 1; k < items.length; k += 1) if (!hidden[k]) { before = items[k].id; break; }
    out.push({ item, after, before });
  });
  return out;
}

/* The items to save, built from what this person sent plus everything they
   were never shown.

   Three things happen here. A stub comes back as the real step. A protected
   item they dropped is put back after whatever it used to follow. And the
   lock and the viewer list on every section they did not create are taken
   from the stored copy, so those only ever change through their own route. */
export function protectItems(stored, incoming, actor, opened) {
  const safe = Array.isArray(incoming) ? incoming : [];
  const entries = protectedList(stored, actor, opened);
  const guarded = new Set(entries.map((e) => e.item.id));
  const byId = new Map((stored.items || []).map((item) => [item.id, item]));

  const out = [];
  const placed = new Set();

  // A section's own settings are never taken from the board.
  const asSent = (item) => {
    if (item?.kind !== "section") return item;
    const was = byId.get(item.id);
    const { access: _a, lock: _l, restricted: _r, locked: _k, ...rest } = item || {};
    return was && was.kind === "section"
      ? { ...rest, access: was.access, ...(was.lock ? { lock: was.lock } : {}) }
      : rest;
  };

  // Whatever used to sit in front of this item goes back in front of it.
  const putBefore = (id) => {
    for (const entry of entries) {
      if (entry.before === id && !placed.has(entry.item.id)) {
        placed.add(entry.item.id);
        out.push(entry.item);
      }
    }
  };

  for (const item of safe) {
    if (guarded.has(item?.id)) continue;           // a stub: the real one is put back by its place
    putBefore(item?.id);
    out.push(asSent(item));
  }

  /* Whatever sat at the end, and anything whose neighbour has since been
     deleted, goes back after the item it used to follow. */
  const cursor = new Map();
  for (const entry of entries) {
    if (placed.has(entry.item.id)) continue;
    placed.add(entry.item.id);
    const key = entry.after || "";
    const found = cursor.has(key)
      ? cursor.get(key)
      : (entry.after ? out.findIndex((x) => x.id === entry.after) : -1);
    if (entry.after && found < 0) { out.push(entry.item); continue; }
    out.splice(found + 1, 0, entry.item);
    cursor.set(key, found + 1);
  }

  return out;
}
