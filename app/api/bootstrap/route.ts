import { getD1 } from "../../../db";
import { activeEmployees, apiError, requireActor, scopedEmployeeIds } from "../../../lib/auth";
import { listMeetings, listTasks } from "../../../lib/data";
import { telegramStatus } from "../../../lib/telegram";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireActor();
    const db = await getD1();
    const [tasks, meetings, allEmployees, rolesResult, departmentsResult, telegram] = await Promise.all([
      listTasks(actor),
      listMeetings(actor),
      activeEmployees(),
      db.prepare("SELECT * FROM app_roles ORDER BY level, name").all<Record<string, unknown>>(),
      db.prepare("SELECT * FROM app_departments ORDER BY name").all<Record<string, unknown>>(),
      telegramStatus(),
    ]);
    const assignableIds = new Set(await scopedEmployeeIds(actor, actor.permissions.assignScope));
    assignableIds.delete(actor.id);
    const viewIds = new Set(await scopedEmployeeIds(actor, actor.permissions.viewScope));
    const privilegedDirectory = actor.permissions.canManageOrganization || actor.permissions.canManageRoles || actor.permissions.canConfigure;
    const directoryIds = actor.permissions.canCreateMeeting
      ? new Set(allEmployees.filter((employee) => employee.active).map((employee) => employee.id))
      : new Set([actor.id, ...viewIds, ...assignableIds]);
    const employees = allEmployees
      .filter((employee) => privilegedDirectory || (employee.active && directoryIds.has(employee.id)))
      .map((employee) => privilegedDirectory ? employee : {
        ...employee,
        email: "",
        telegramLinked: false,
        telegramUsername: null,
      });
    const auditResult = actor.permissions.canViewAudit
      ? await db.prepare(
        `SELECT l.*, e.full_name AS actor_name FROM app_audit_logs l
          LEFT JOIN app_employees e ON e.id=l.actor_employee_id
         ORDER BY l.created_at DESC LIMIT 60`,
      ).all<Record<string, unknown>>()
      : { results: [] };

    return Response.json({
      actor,
      tasks,
      meetings,
      employees,
      assignableEmployeeIds: [...assignableIds],
      roles: actor.permissions.canManageRoles || actor.permissions.canManageOrganization
        ? rolesResult.results.map((row) => ({
          id: Number(row.id),
          code: String(row.code),
          name: String(row.name),
          level: Number(row.level),
          permissions: JSON.parse(String(row.permissions_json ?? "{}")),
          isSystem: Boolean(row.is_system),
          active: Boolean(row.active),
        }))
        : [],
      departments: departmentsResult.results.map((row) => ({
        id: Number(row.id),
        name: String(row.name),
        parentId: row.parent_id == null ? null : Number(row.parent_id),
        active: Boolean(row.active),
      })),
      telegram,
      audit: auditResult.results.map((row) => ({
        id: Number(row.id),
        actorName: String(row.actor_name ?? "Tizim"),
        action: String(row.action),
        entityType: String(row.entity_type),
        entityId: row.entity_id == null ? null : Number(row.entity_id),
        detail: JSON.parse(String(row.detail_json ?? "{}")),
        createdAt: String(row.created_at),
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}
