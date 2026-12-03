import { NextResponse } from "next/server";
import { filterTasksForScope, viewerScope } from "../../lib/scope";
import { getAuthenticatedMember } from "../../lib/auth-token";
import {
  createTask,
  mutateTasks,
  readTasksState,
  updateTask,
} from "../../lib/task-store";
import { isBaseConfigured, syncCreate, syncUpdate, syncDelete } from "../../lib/lark-base";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body, status = 200, etag) {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate");
  if (etag) response.headers.set("ETag", etag);
  return response;
}

async function requireAuth(request) {
  return getAuthenticatedMember(request);
}

/* A task in the trash is off the board everywhere: the Tasks page, the
   Archive, Time Blocking, every read. Only the trash view asks for it, and it
   asks by name with ?trash=1. */
const wantsTrash = (request) => {
  try { return new URL(request.url).searchParams.get("trash") === "1"; }
  catch { return false; }
};
const forView = (tasks, scope, request) => {
  const trash = wantsTrash(request);
  return filterTasksForScope(tasks.filter((t) => (trash ? !!t?.deleted : !t?.deleted)), scope);
};

export async function GET(request) {
  try {
    const actor = await requireAuth(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const currentEtag = request.headers.get("if-none-match") || undefined;
    const result = await readTasksState({ ifNoneMatch: currentEtag });

    if (result.notModified) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: result.etag,
          "Cache-Control": "private, no-cache, no-store, must-revalidate",
        },
      });
    }

    // Only this member's department, unless they are in an admin department.
    const scope = await viewerScope(actor, request);
    return json({ tasks: await forView(result.state.tasks, scope, request), scope: { departmentId: scope.departmentId, isAdmin: scope.isAdmin } }, 200, result.etag);
  } catch (error) {
    console.error("GET /api/tasks", error);
    // The detail goes in the body so a failure can be read from the browser
    // rather than only from the server log.
    return json({ error: "Unable to load tasks.", detail: String(error?.message || error) }, 500);
  }
}

export async function POST(request) {
  try {
    const actor = await requireAuth(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const body = await request.json();
    const scope = await viewerScope(actor, request);
    const incoming = body.data || body;
    const task = createTask({
      ...incoming,
      /* A task belongs to the department of whoever made it, so a Digital
         Creative member's task only ever shows in the Digital Creative view.
         The exception is Management, Admin or HOD Admin working inside another
         department's view: the task belongs where they are looking. */
      department: scope.isAdmin
        ? (scope.filterId || incoming.department || scope.departmentId)
        : scope.departmentId,
      createdBy: actor.id,
    });
    if (isBaseConfigured()) {
      try { const recordId = await syncCreate(task); if (recordId) task.larkRecordId = recordId; }
      catch (e) { console.error("Lark Base create sync failed", e); }
    }
    const result = await mutateTasks((tasks) => [...tasks, task]);
    return json({ tasks: await forView(result.state.tasks, scope, request), task }, 201, result.etag);
  } catch (error) {
    console.error("POST /api/tasks", error);
    return json({ error: error.message || "Unable to create task." }, 400);
  }
}

export async function PATCH(request) {
  try {
    const actor = await requireAuth(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const body = await request.json();
    const id = String(body.id || "");
    if (!id) return json({ error: "Task ID is required." }, 400);

    const patchScope = await viewerScope(actor, request);
    const patch = { ...(body.data || {}) };
    // Which departments a task sits on is an admin's call, as it always was.
    if (patch.department !== undefined && !patchScope.isAdmin) delete patch.department;
    if (patch.departments !== undefined && !patchScope.isAdmin) delete patch.departments;

    let updated = null;
    const result = await mutateTasks((tasks) => {
      const index = tasks.findIndex((task) => String(task.id) === id);
      if (index < 0) throw new Error("Task not found.");
      updated = updateTask(tasks[index], patch);
      const next = [...tasks];
      next[index] = updated;
      return next;
    });

    if (isBaseConfigured() && updated) {
      try {
        if (updated.larkRecordId) {
          await syncUpdate(updated);
        } else {
          const recordId = await syncCreate(updated);
          if (recordId) {
            updated = { ...updated, larkRecordId: recordId };
            await mutateTasks((tasks) => tasks.map((t) => (String(t.id) === id ? { ...t, larkRecordId: recordId } : t)));
          }
        }
      } catch (e) { console.error("Lark Base update sync failed", e); }
    }

    return json({ tasks: await forView(result.state.tasks, patchScope, request), task: updated }, 200, result.etag);
  } catch (error) {
    console.error("PATCH /api/tasks", error);
    return json({ error: error.message || "Unable to update task." }, 400);
  }
}

export async function DELETE(request) {
  try {
    const actor = await requireAuth(request);
    if (!actor) return json({ error: "Unauthorized." }, 401);

    const body = await request.json();
    const scope = await viewerScope(actor, request);

    /* Deleting puts a task in the trash, where it can be put back. Only an
       explicit permanent delete, or emptying the trash, actually removes it. */
    const permanent = body.permanent === true;
    const emptyTrash = body.emptyTrash === true;

    if (emptyTrash) {
      // Only what this department's trash actually shows, never the whole store.
      const { state } = await readTasksState();
      const inTrash = await filterTasksForScope(state.tasks.filter((t) => t?.deleted), scope);
      const ids = new Set(inTrash.map((t) => String(t.id)));

      if (ids.size && isBaseConfigured()) {
        for (const task of inTrash) {
          try { if (task.larkRecordId) await syncDelete(task.larkRecordId); }
          catch (e) { console.error("Lark Base delete sync failed", e); }
        }
      }

      const result = await mutateTasks((tasks) => tasks.filter((task) => !ids.has(String(task.id))));
      return json({
        emptied: ids.size,
        tasks: await forView(result.state.tasks, scope, request),
        scope: { departmentId: scope.departmentId, isAdmin: scope.isAdmin },
      }, 200, result.etag);
    }

    const id = String(body.id || "");
    if (!id) return json({ error: "Task ID is required." }, 400);

    if (permanent && isBaseConfigured()) {
      /* Lark only hears about a removal that is final. A task in the trash may
         still come back, and syncing that would lose its row for good. */
      try {
        const { state } = await readTasksState();
        const target = state.tasks.find((task) => String(task.id) === id);
        if (target?.larkRecordId) await syncDelete(target.larkRecordId);
      } catch (e) { console.error("Lark Base delete sync failed", e); }
    }

    const result = await mutateTasks((tasks) => {
      if (!tasks.some((task) => String(task.id) === id)) throw new Error("Task not found.");
      if (permanent) return tasks.filter((task) => String(task.id) !== id);
      return tasks.map((task) => (String(task.id) === id
        ? { ...task, deleted: true, deletedAt: Date.now(), deletedBy: String(actor?.id || actor?.i || "") }
        : task));
    });

    // Only this member's department, unless they are in an admin department.
    return json({
      trashed: !permanent,
      tasks: await forView(result.state.tasks, scope, request),
      scope: { departmentId: scope.departmentId, isAdmin: scope.isAdmin },
    }, 200, result.etag);
  } catch (error) {
    console.error("DELETE /api/tasks", error);
    return json({ error: error.message || "Unable to delete task." }, 400);
  }
}
