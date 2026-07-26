import { headers } from "next/headers";
import { getD1 } from "../db";

export type ViewScope = "all" | "subtree" | "department" | "own";
export type AssignScope = "all" | "subtree" | "department" | "none";

export type PermissionSet = {
  viewScope: ViewScope;
  assignScope: AssignScope;
  canCreateTask: boolean;
  canCreateMeeting: boolean;
  canExport: boolean;
  canManageOrganization: boolean;
  canManageRoles: boolean;
  canConfigure: boolean;
  canViewAudit: boolean;
  canUpdateAnyTask: boolean;
};

export type Actor = {
  id: number;
  name: string;
  email: string;
  position: string;
  departmentId: number | null;
  department: string;
  managerId: number | null;
  roleId: number;
  roleCode: string;
  roleName: string;
  roleLevel: number;
  permissions: PermissionSet;
};

const defaultPermissions: PermissionSet = {
  viewScope: "own",
  assignScope: "none",
  canCreateTask: false,
  canCreateMeeting: false,
  canExport: false,
  canManageOrganization: false,
  canManageRoles: false,
  canConfigure: false,
  canViewAudit: false,
  canUpdateAnyTask: false,
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function parsePermissions(value: unknown): PermissionSet {
  try {
    const parsed = JSON.parse(String(value ?? "{}")) as Partial<PermissionSet>;
    return { ...defaultPermissions, ...parsed };
  } catch {
    return defaultPermissions;
  }
}

export async function currentIdentityEmail(): Promise<string | null> {
  const requestHeaders = await headers();
  const forwarded = requestHeaders.get("oai-authenticated-user-email")?.trim().toLowerCase();
  if (forwarded) return forwarded;
  return process.env.NODE_ENV === "development" ? "jnurmuradov1311@gmail.com" : null;
}

export async function requireActor(): Promise<Actor> {
  const email = await currentIdentityEmail();
  if (!email) throw new ApiError(401, "Tizimga kirish talab etiladi");

  const row = await (await getD1()).prepare(
    `SELECT e.id, e.full_name, e.email, e.position, e.department_id, e.manager_id,
            d.name AS department_name, r.id AS role_id, r.code AS role_code,
            r.name AS role_name, r.level AS role_level, r.permissions_json
       FROM app_employees e
       JOIN app_roles r ON r.id = e.role_id AND r.active = 1
       LEFT JOIN app_departments d ON d.id = e.department_id
      WHERE lower(e.email) = ? AND e.active = 1
      LIMIT 1`,
  ).bind(email).first<Record<string, unknown>>();

  if (!row) {
    throw new ApiError(403, "Siz hali tashkilot xodimlari ro‘yxatiga kiritilmagansiz. Administratorga murojaat qiling.");
  }

  return {
    id: Number(row.id),
    name: String(row.full_name),
    email: String(row.email),
    position: String(row.position ?? ""),
    departmentId: row.department_id == null ? null : Number(row.department_id),
    department: String(row.department_name ?? "Bo‘lim biriktirilmagan"),
    managerId: row.manager_id == null ? null : Number(row.manager_id),
    roleId: Number(row.role_id),
    roleCode: String(row.role_code),
    roleName: String(row.role_name),
    roleLevel: Number(row.role_level),
    permissions: parsePermissions(row.permissions_json),
  };
}

export async function activeEmployees() {
  const result = await (await getD1()).prepare(
    `SELECT e.id, e.full_name, e.email, e.position, e.department_id, e.manager_id,
            e.active, d.name AS department, r.id AS role_id, r.code AS role_code,
            r.name AS role_name, r.level AS role_level,
            CASE WHEN ta.employee_id IS NULL THEN 0 ELSE 1 END AS telegram_linked,
            ta.username AS telegram_username
       FROM app_employees e
       JOIN app_roles r ON r.id=e.role_id
       LEFT JOIN app_departments d ON d.id=e.department_id
       LEFT JOIN app_telegram_accounts ta ON ta.employee_id=e.id AND ta.blocked_at IS NULL
      ORDER BY e.active DESC, r.level, e.full_name`,
  ).all<Record<string, unknown>>();
  return result.results.map((row) => ({
    id: Number(row.id),
    name: String(row.full_name),
    email: String(row.email),
    position: String(row.position ?? ""),
    departmentId: row.department_id == null ? null : Number(row.department_id),
    department: String(row.department ?? "Bo‘lim biriktirilmagan"),
    managerId: row.manager_id == null ? null : Number(row.manager_id),
    roleId: Number(row.role_id),
    roleCode: String(row.role_code),
    roleName: String(row.role_name),
    roleLevel: Number(row.role_level),
    active: Boolean(row.active),
    telegramLinked: Boolean(row.telegram_linked),
    telegramUsername: row.telegram_username ? String(row.telegram_username) : null,
  }));
}

export async function scopedEmployeeIds(actor: Actor, scope: ViewScope | AssignScope) {
  const employees = await activeEmployees();
  if (scope === "all") return employees.filter((item) => item.active).map((item) => item.id);
  if (scope === "none") return [];
  if (scope === "own") return [actor.id];
  if (scope === "department") {
    if (actor.departmentId == null) return [actor.id];
    return employees.filter((item) => item.active && item.departmentId === actor.departmentId).map((item) => item.id);
  }

  const descendants = new Set<number>([actor.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const employee of employees) {
      if (employee.active && employee.managerId != null && descendants.has(employee.managerId) && !descendants.has(employee.id)) {
        descendants.add(employee.id);
        changed = true;
      }
    }
  }
  return [...descendants];
}

export async function canAccessTask(actor: Actor, taskId: number) {
  if (actor.permissions.viewScope === "all") {
    return Boolean(await (await getD1()).prepare("SELECT id FROM app_tasks WHERE id=? LIMIT 1").bind(taskId).first());
  }
  const ids = await scopedEmployeeIds(actor, actor.permissions.viewScope);
  if (!ids.length) return false;
  const placeholders = ids.map(() => "?").join(",");
  const row = await (await getD1()).prepare(
    `SELECT t.id FROM app_tasks t
      WHERE t.id=? AND (t.created_by_employee_id=? OR EXISTS (
        SELECT 1 FROM app_task_assignments a WHERE a.task_id=t.id AND a.employee_id IN (${placeholders})
      )) LIMIT 1`,
  ).bind(taskId, actor.id, ...ids).first();
  return Boolean(row);
}

export function requirePermission(actor: Actor, permission: keyof PermissionSet) {
  if (!actor.permissions[permission]) throw new ApiError(403, "Bu amal uchun vakolatingiz yetarli emas");
}

export function assertSameOrigin(request: Request) {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite === "cross-site") throw new ApiError(403, "Tashqi so‘rov bloklandi");
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    throw new ApiError(403, "So‘rov manbasi tasdiqlanmadi");
  }
}

export async function audit(actor: Actor | null, action: string, entityType: string, entityId: number | null, detail: unknown = {}) {
  await (await getD1()).prepare(
    "INSERT INTO app_audit_logs (actor_employee_id, action, entity_type, entity_id, detail_json) VALUES (?, ?, ?, ?, ?)",
  ).bind(actor?.id ?? null, action, entityType, entityId, JSON.stringify(detail)).run();
}

export function apiError(error: unknown) {
  if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status });
  console.error("Unhandled API error", error);
  return Response.json({ error: "Serverda kutilmagan xatolik" }, { status: 500 });
}
