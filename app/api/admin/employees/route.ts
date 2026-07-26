import { getD1 } from "../../../../db";
import { activeEmployees, ApiError, apiError, assertSameOrigin, audit, requireActor, requirePermission } from "../../../../lib/auth";

function validEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function validateRelations(roleId: number, departmentId: number | null, managerId: number | null, employeeId?: number) {
  const db = await getD1();
  const role = await db.prepare("SELECT id, code FROM app_roles WHERE id=? AND active=1").bind(roleId).first<{ id: number; code: string }>();
  if (!role) throw new ApiError(400, "Tanlangan rol mavjud emas yoki faol emas");
  if (departmentId != null) {
    const department = await db.prepare("SELECT id FROM app_departments WHERE id=? AND active=1").bind(departmentId).first();
    if (!department) throw new ApiError(400, "Tanlangan bo‘lim mavjud emas yoki faol emas");
  }
  if (managerId != null) {
    if (managerId === employeeId) throw new ApiError(400, "Xodim o‘ziga rahbar bo‘la olmaydi");
    const employees = await activeEmployees();
    const byId = new Map(employees.map((employee) => [employee.id, employee]));
    let current = byId.get(managerId);
    if (!current?.active) throw new ApiError(400, "Tanlangan rahbar mavjud emas yoki faol emas");
    const visited = new Set<number>();
    while (current) {
      if (current.id === employeeId) throw new ApiError(400, "Rahbarlik zanjirida aylana hosil bo‘ladi");
      if (visited.has(current.id)) break;
      visited.add(current.id);
      current = current.managerId == null ? undefined : byId.get(current.managerId);
    }
  }
  return role;
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    requirePermission(actor, "canManageOrganization");
    const payload = await request.json() as Record<string, unknown>;
    const name = String(payload.name ?? "").trim();
    const email = String(payload.email ?? "").trim().toLowerCase();
    const roleId = Number(payload.roleId);
    const departmentId = payload.departmentId ? Number(payload.departmentId) : null;
    const managerId = payload.managerId ? Number(payload.managerId) : null;
    if (name.length < 3 || !validEmail(email) || !roleId) return Response.json({ error: "F.I.Sh., email va rol to‘liq kiritilishi kerak" }, { status: 400 });
    const selectedRole = await validateRelations(roleId, departmentId, managerId);
    if (!actor.permissions.canManageRoles && selectedRole.code !== "xodim") {
      return Response.json({ error: "Rol tanlash uchun rollarni boshqarish vakolati kerak" }, { status: 403 });
    }
    const result = await (await getD1()).prepare(
      `INSERT INTO app_employees
        (full_name, email, position, role_id, department_id, manager_id, active, created_by_employee_id)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    ).bind(name, email, String(payload.position ?? ""), roleId, departmentId, managerId, actor.id).run();
    await audit(actor, "employee.created", "employee", Number(result.meta.last_row_id), { name, email, roleId });
    return Response.json({ id: Number(result.meta.last_row_id) }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Xodim saqlanmadi";
    if (message.includes("UNIQUE")) return Response.json({ error: "Bu email bilan xodim allaqachon mavjud" }, { status: 409 });
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    requirePermission(actor, "canManageOrganization");
    const payload = await request.json() as Record<string, unknown>;
    const id = Number(payload.id);
    if (!id) return Response.json({ error: "Xodim ID majburiy" }, { status: 400 });
    const db = await getD1();
    const employee = await db.prepare(
      `SELECT e.*, r.code AS role_code FROM app_employees e JOIN app_roles r ON r.id=e.role_id WHERE e.id=?`,
    ).bind(id).first<Record<string, unknown>>();
    if (!employee) return Response.json({ error: "Xodim topilmadi" }, { status: 404 });
    if (String(employee.role_code) !== "xodim" && !actor.permissions.canManageRoles) {
      return Response.json({ error: "Rahbariyat akkauntlarini o‘zgartirish uchun rollarni boshqarish vakolati kerak" }, { status: 403 });
    }

    const name = String(payload.name ?? employee.full_name).trim();
    const email = String(payload.email ?? employee.email).trim().toLowerCase();
    const roleId = Number(payload.roleId ?? employee.role_id);
    const departmentId = payload.departmentId === null ? null : payload.departmentId ? Number(payload.departmentId) : employee.department_id == null ? null : Number(employee.department_id);
    const managerId = payload.managerId === null ? null : payload.managerId ? Number(payload.managerId) : employee.manager_id == null ? null : Number(employee.manager_id);
    const active = payload.active == null ? Boolean(employee.active) : Boolean(payload.active);
    if (email !== String(employee.email).toLowerCase() && !actor.permissions.canManageRoles) {
      return Response.json({ error: "Tizimga kirish emailini o‘zgartirish uchun rollarni boshqarish vakolati kerak" }, { status: 403 });
    }
    if (roleId !== Number(employee.role_id) && !actor.permissions.canManageRoles) {
      return Response.json({ error: "Xodim rolini o‘zgartirish uchun rollarni boshqarish vakolati kerak" }, { status: 403 });
    }
    if (id === actor.id && !active) return Response.json({ error: "O‘z akkauntingizni faolsizlantira olmaysiz" }, { status: 409 });
    if (name.length < 3 || !validEmail(email)) return Response.json({ error: "F.I.Sh. yoki email noto‘g‘ri" }, { status: 400 });
    if (!active) {
      const reports = await db.prepare("SELECT COUNT(*) AS count FROM app_employees WHERE manager_id=? AND active=1")
        .bind(id).first<{ count: number }>();
      if (Number(reports?.count ?? 0) > 0) {
        return Response.json({ error: "Avval ushbu xodimga bo‘ysunuvchi xodimlarni boshqa rahbarga o‘tkazing" }, { status: 409 });
      }
    }

    const nextRole = await db.prepare("SELECT code FROM app_roles WHERE id=? AND active=1").bind(roleId).first<{ code: string }>();
    if (!nextRole) return Response.json({ error: "Tanlangan rol faol emas" }, { status: 400 });
    if (String(employee.role_code) === "admin" && (!active || nextRole.code !== "admin")) {
      const count = await db.prepare(
        `SELECT COUNT(*) AS count FROM app_employees e JOIN app_roles r ON r.id=e.role_id WHERE r.code='admin' AND e.active=1`,
      ).first<{ count: number }>();
      if (Number(count?.count ?? 0) <= 1) return Response.json({ error: "Tizimda kamida bitta faol administrator qolishi shart" }, { status: 409 });
    }
    await validateRelations(roleId, departmentId, managerId, id);
    const statements = [db.prepare(
      `UPDATE app_employees SET full_name=?, email=?, position=?, role_id=?, department_id=?, manager_id=?, active=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
    ).bind(name, email, String(payload.position ?? employee.position ?? ""), roleId, departmentId, managerId, active ? 1 : 0, id)];
    if (!active) {
      statements.push(
        db.prepare("UPDATE app_telegram_accounts SET notifications_enabled=0, blocked_at=COALESCE(blocked_at,CURRENT_TIMESTAMP) WHERE employee_id=?").bind(id),
        db.prepare("DELETE FROM app_telegram_link_tokens WHERE employee_id=? AND used_at IS NULL").bind(id),
        db.prepare(`UPDATE app_notification_jobs SET status='cancelled', last_error='Xodim faolsizlantirildi'
          WHERE recipient_employee_id=? AND status IN ('pending','failed','waiting_link','processing')`).bind(id),
      );
    }
    await db.batch(statements);
    await audit(actor, "employee.updated", "employee", id, { name, email, roleId, active });
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Xodim yangilanmadi";
    if (message.includes("UNIQUE")) return Response.json({ error: "Bu email boshqa xodimga tegishli" }, { status: 409 });
    return apiError(error);
  }
}
