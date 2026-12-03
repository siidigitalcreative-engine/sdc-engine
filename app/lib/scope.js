import "server-only";

import { departmentForMember, readDepartmentsState } from "./department-store";
import { readMembersState } from "./member-store";

/* Per-department views for tasks and projects.

   An admin department sees everything, and may narrow the view with a
   ?department= parameter. Everyone else only ever receives their own
   department's rows, so the filtering is enforced here rather than trusted
   to the page. */

export async function viewerScope(member, request) {
  const department = await departmentForMember(member);
  /* Who sees other departments' rows is decided by the member's access level
     alone. A department's Admin flag only governs page access, such as
     Settings: letting it widen the data view meant everyone in a department
     marked Admin saw every department's work. */
  const level = String(member?.accessLevel || "").trim() || "member";
  const isAdmin = level === "admin";
  const requested = request ? new URL(request.url).searchParams.get("department") : null;

  return {
    department,
    departmentId: department?.id || "sdc",
    level,
    isHod: level === "hod",
    isAdmin,
    // Which department's rows to return: admins may ask for one or for all.
    filterId: isAdmin ? (requested && requested !== "all" ? requested : null) : (department?.id || "sdc"),
  };
}

const departmentOf = (row, fallback = "sdc") => String(row?.department || fallback).trim() || fallback;

const refKey = (ref) => String(ref || "").trim().toLowerCase();

/* Which department each member belongs to, keyed by every reference a row can
   hold: the member id and the legacy initials. A member's stored department may
   be an id or a name, so it is resolved against the department list the same
   way resolveMemberDepartment does for a single member. */
export async function memberDepartmentMap() {
  const [{ state: memberState }, { state: departmentState }] = await Promise.all([
    readMembersState(),
    readDepartmentsState(),
  ]);
  const departments = Array.isArray(departmentState?.departments) ? departmentState.departments : [];
  const resolve = (stored) => {
    const value = String(stored || "").trim();
    if (!value) return departments[0]?.id || "sdc";
    const byId = departments.find((d) => d.id === value);
    if (byId) return byId.id;
    const byName = departments.find((d) => String(d.name || "").toLowerCase() === value.toLowerCase());
    if (byName) return byName.id;
    // Unknown id: keep it rather than letting the member inherit another department.
    return value;
  };

  const map = new Map();
  for (const member of (Array.isArray(memberState?.members) ? memberState.members : [])) {
    const departmentId = resolve(member?.department);
    for (const ref of [member?.id, member?.i]) {
      const key = refKey(ref);
      if (key) map.set(key, departmentId);
    }
  }
  return map;
}

/* A task belongs to the department it was created in, but anyone assigned to it
   should find it in their own department's view as well. So a task crosses into
   a second department as soon as someone from that department is an assignee.
   Pass memberDepartments to enable that; without it only the owning department
   matches, which is what the diagnostics route wants. */
export function filterTasks(tasks, scope, memberDepartments) {
  if (!scope.filterId) return tasks;
  return tasks.filter((task) => {
    // Every department the task was put on, not just the one it was made in.
    const owners = Array.isArray(task?.departments) && task.departments.length
      ? task.departments.map((d) => String(d || "").trim()).filter(Boolean)
      : [departmentOf(task)];
    if (owners.includes(scope.filterId)) return true;

    if (!memberDepartments) return false;
    /* Anyone on the task brings it onto their own board, whether they are on
       the task itself or on one of its steps. */
    const subAssignees = (Array.isArray(task?.subtasks) ? task.subtasks : [])
      .flatMap((s) => (Array.isArray(s?.assignees) ? s.assignees : []));
    const people = [...(Array.isArray(task?.assignees) ? task.assignees : []), ...subAssignees];
    return people.some((ref) => memberDepartments.get(refKey(ref)) === scope.filterId);
  });
}

// The same filter, resolving the member list itself. Use this from route handlers.
export async function filterTasksForScope(tasks, scope) {
  if (!scope.filterId) return tasks;
  return filterTasks(tasks, scope, await memberDepartmentMap());
}

// Calendar events carry a department the same way tasks do.
export const filterEvents = filterTasks;

// Projects are names; their department lives in a side map.
export function filterProjects(projects, departments, scope) {
  if (!scope.filterId) return projects;
  return projects.filter((name) => departmentOf({ department: departments?.[name] }) === scope.filterId);
}
