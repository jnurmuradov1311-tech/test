import { getD1 } from "../db";
import { type Actor, scopedEmployeeIds } from "./auth";

type DbRow = Record<string, unknown>;

function placeholders(values: unknown[]) {
  return values.map(() => "?").join(",");
}

export async function listTasks(actor: Actor) {
  const db = await getD1();
  const scopedIds = await scopedEmployeeIds(actor, actor.permissions.viewScope);
  const all = actor.permissions.viewScope === "all";
  const ownOnly = actor.permissions.viewScope === "own";
  const where = all
    ? "t.archived=0"
    : `t.archived=0 AND ${ownOnly ? "" : "(t.created_by_employee_id=? OR "}EXISTS (
        SELECT 1 FROM app_task_assignments scope_a
         WHERE scope_a.task_id=t.id AND scope_a.employee_id IN (${placeholders(scopedIds)})
      )${ownOnly ? "" : ")"}`;
  const binds = all ? [] : ownOnly ? scopedIds : [actor.id, ...scopedIds];
  const tasksResult = await db.prepare(
    `SELECT t.*, creator.full_name AS creator_name, creator.position AS creator_position,
            CASE WHEN pin.task_id IS NULL THEN 0 ELSE 1 END AS pinned,
            (SELECT COUNT(*) FROM app_attachments f WHERE f.task_id=t.id) AS attachments_count
       FROM app_tasks t
       JOIN app_employees creator ON creator.id=t.created_by_employee_id
       LEFT JOIN app_task_pins pin ON pin.task_id=t.id AND pin.employee_id=?
      WHERE ${where}
      ORDER BY pinned DESC,
               CASE WHEN t.deadline_iso IS NULL THEN 1 ELSE 0 END,
               t.deadline_iso, t.created_at DESC
      LIMIT 300`,
  ).bind(actor.id, ...binds).all<DbRow>();

  const taskIds = tasksResult.results.map((row) => Number(row.id));
  if (!taskIds.length) return [];
  const assignmentRows = await db.prepare(
    `SELECT a.*, e.full_name AS employee_name, e.position, r.name AS role_name,
            d.name AS department
       FROM app_task_assignments a
       JOIN app_employees e ON e.id=a.employee_id
       JOIN app_roles r ON r.id=e.role_id
       LEFT JOIN app_departments d ON d.id=e.department_id
      WHERE a.task_id IN (${placeholders(taskIds)}) ORDER BY a.id`,
  ).bind(...taskIds).all<DbRow>();
  const routeRows = await db.prepare(
    `SELECT tr.*, f.full_name AS from_name, fr.name AS from_role,
            e.full_name AS to_name, er.name AS to_role
       FROM app_task_routes tr
       LEFT JOIN app_employees f ON f.id=tr.from_employee_id
       LEFT JOIN app_roles fr ON fr.id=f.role_id
       JOIN app_employees e ON e.id=tr.to_employee_id
       JOIN app_roles er ON er.id=e.role_id
      WHERE tr.task_id IN (${placeholders(taskIds)}) ORDER BY tr.id`,
  ).bind(...taskIds).all<DbRow>();
  const fileRows = await db.prepare(
    `SELECT id, task_id, file_name, content_type, size, uploaded_by_employee_id, created_at FROM app_attachments
      WHERE task_id IN (${placeholders(taskIds)}) ORDER BY created_at`,
  ).bind(...taskIds).all<DbRow>();

  const scopedSet = new Set(scopedIds);
  return tasksResult.results.map((row) => {
    const taskId = Number(row.id);
    const assignments = assignmentRows.results.filter((item) => Number(item.task_id) === taskId).map((item) => ({
      id: Number(item.id),
      employeeId: Number(item.employee_id),
      name: String(item.employee_name),
      position: String(item.position ?? ""),
      role: String(item.role_name),
      department: String(item.department ?? ""),
      status: String(item.assignment_status),
      progress: Number(item.progress ?? 0),
    }));
    let routes = routeRows.results.filter((item) => Number(item.task_id) === taskId);
    if (actor.permissions.viewScope === "own") {
      const byId = new Map(routes.map((item) => [Number(item.id), item]));
      const keep = new Set<number>();
      for (const route of routes.filter((item) => scopedSet.has(Number(item.to_employee_id)))) {
        let current: DbRow | undefined = route;
        while (current) {
          keep.add(Number(current.id));
          current = current.parent_route_id == null ? undefined : byId.get(Number(current.parent_route_id));
        }
      }
      routes = routes.filter((item) => keep.has(Number(item.id)));
    }
    return {
      id: taskId,
      title: String(row.title),
      description: String(row.description ?? ""),
      deadlineIso: row.deadline_iso ? String(row.deadline_iso) : null,
      priority: String(row.priority),
      status: String(row.status),
      progress: Number(row.progress ?? 0),
      recurring: Boolean(row.recurring),
      recurrence: row.recurrence ? String(row.recurrence) : null,
      notifyTelegram: Boolean(row.notify_telegram),
      pinned: Boolean(row.pinned),
      creator: { id: Number(row.created_by_employee_id), name: String(row.creator_name), position: String(row.creator_position ?? "") },
      assignments,
      routes: routes.map((item) => ({
        id: Number(item.id),
        parentRouteId: item.parent_route_id == null ? null : Number(item.parent_route_id),
        fromEmployeeId: item.from_employee_id == null ? null : Number(item.from_employee_id),
        fromName: String(item.from_name ?? "Tizim"),
        fromRole: String(item.from_role ?? ""),
        toEmployeeId: Number(item.to_employee_id),
        toName: String(item.to_name),
        toRole: String(item.to_role),
        action: String(item.action),
        note: String(item.note ?? ""),
        createdAt: String(item.created_at),
      })),
      attachments: fileRows.results.filter((item) => Number(item.task_id) === taskId).map((item) => ({
        id: Number(item.id),
        fileName: String(item.file_name),
        contentType: item.content_type ? String(item.content_type) : null,
        size: Number(item.size ?? 0),
        uploadedByEmployeeId: Number(item.uploaded_by_employee_id),
        createdAt: String(item.created_at),
      })),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  });
}

export async function listMeetings(actor: Actor, from?: string | null, to?: string | null) {
  const db = await getD1();
  const seesAll = actor.permissions.viewScope === "all" || actor.permissions.canManageOrganization;
  const conditions = [seesAll
    ? "1=1"
    : "(m.created_by_employee_id=? OR EXISTS (SELECT 1 FROM app_meeting_participants x WHERE x.meeting_id=m.id AND x.employee_id=?))"];
  const binds: unknown[] = seesAll ? [] : [actor.id, actor.id];
  if (from) { conditions.push("m.starts_at >= ?"); binds.push(from); }
  if (to) { conditions.push("m.starts_at <= ?"); binds.push(to); }
  const meetings = await db.prepare(
    `SELECT m.*, e.full_name AS creator_name FROM app_meetings m
      JOIN app_employees e ON e.id=m.created_by_employee_id
      WHERE ${conditions.join(" AND ")} ORDER BY m.starts_at LIMIT 300`,
  ).bind(...binds).all<DbRow>();
  const ids = meetings.results.map((row) => Number(row.id));
  if (!ids.length) return [];
  const participants = await db.prepare(
    `SELECT p.meeting_id, p.employee_id, p.response_status, e.full_name, e.position,
            d.name AS department FROM app_meeting_participants p
      JOIN app_employees e ON e.id=p.employee_id
      LEFT JOIN app_departments d ON d.id=e.department_id
      WHERE p.meeting_id IN (${placeholders(ids)}) ORDER BY e.full_name`,
  ).bind(...ids).all<DbRow>();
  return meetings.results.map((row) => ({
    id: Number(row.id),
    title: String(row.title),
    startsAt: String(row.starts_at),
    endsAt: row.ends_at ? String(row.ends_at) : null,
    timezone: String(row.timezone),
    place: String(row.place),
    format: String(row.format),
    reminderMinutes: Number(row.reminder_minutes),
    notifyTelegram: Boolean(row.notify_telegram),
    creator: String(row.creator_name),
    participants: participants.results.filter((item) => Number(item.meeting_id) === Number(row.id)).map((item) => ({
      employeeId: Number(item.employee_id),
      name: String(item.full_name),
      position: String(item.position ?? ""),
      department: String(item.department ?? ""),
      responseStatus: String(item.response_status),
    })),
    createdAt: String(row.created_at),
  }));
}
