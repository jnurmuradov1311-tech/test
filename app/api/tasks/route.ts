import { getD1 } from "../../../db";
import { apiError, assertSameOrigin, audit, canAccessTask, requireActor, requirePermission, scopedEmployeeIds } from "../../../lib/auth";
import { listTasks } from "../../../lib/data";
import { enqueueTaskChangeNotifications, enqueueTaskNotifications, processNotificationJobs } from "../../../lib/telegram";
import { createNextRecurringTask } from "../../../lib/recurrence";

const priorities = new Set(["Yuqori", "O‘rta", "Oddiy"]);
const statuses = new Set(["Jarayonda", "Ko‘rib chiqilmoqda", "Kechikkan", "Davomiy", "Bajarildi"]);
const recurrences = new Set(["Har kuni", "Har hafta", "Har oy", "Har chorak"]);

export async function GET() {
  try {
    return Response.json({ tasks: await listTasks(await requireActor()) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    requirePermission(actor, "canCreateTask");
    const payload = await request.json() as Record<string, unknown>;
    const title = String(payload.title ?? "").trim();
    const assigneeIds = Array.from(new Set(Array.isArray(payload.assigneeIds) ? payload.assigneeIds.map(Number).filter(Boolean) : []));
    if (title.length < 3 || title.length > 240) return Response.json({ error: "Topshiriq nomi 3–240 belgidan iborat bo‘lishi kerak" }, { status: 400 });
    if (!assigneeIds.length) return Response.json({ error: "Kamida bitta ijrochini tanlang" }, { status: 400 });
    const allowed = new Set(await scopedEmployeeIds(actor, actor.permissions.assignScope));
    allowed.delete(actor.id);
    if (assigneeIds.some((id) => !allowed.has(id))) return Response.json({ error: "Tanlangan ijrochilardan biri vakolatingiz doirasiga kirmaydi" }, { status: 403 });

    const deadlineIso = payload.deadlineIso ? new Date(String(payload.deadlineIso)) : null;
    if (deadlineIso && Number.isNaN(deadlineIso.getTime())) return Response.json({ error: "Muddat sanasi noto‘g‘ri" }, { status: 400 });
    if (deadlineIso && deadlineIso <= new Date()) return Response.json({ error: "Topshiriq muddati kelajak vaqtga belgilanadi" }, { status: 400 });
    const priority = priorities.has(String(payload.priority)) ? String(payload.priority) : "O‘rta";
    const recurring = Boolean(payload.recurring);
    const recurrence = recurrences.has(String(payload.recurrence)) ? String(payload.recurrence) : "Har hafta";
    if (recurring && !deadlineIso) return Response.json({ error: "Davomiy topshiriq uchun birinchi muddatni kiriting" }, { status: 400 });
    const db = await getD1();
    const result = await db.prepare(
      `INSERT INTO app_tasks
        (title, description, deadline_iso, priority, status, progress, recurring, recurrence, notify_telegram, created_by_employee_id)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    ).bind(
      title,
      String(payload.description ?? "").trim().slice(0, 5000),
      deadlineIso?.toISOString() ?? null,
      priority,
      recurring ? "Davomiy" : "Jarayonda",
      recurring ? 1 : 0,
      recurring ? recurrence : null,
      payload.notifyTelegram === false ? 0 : 1,
      actor.id,
    ).run();
    const taskId = Number(result.meta.last_row_id);
    const note = String(payload.routeNote ?? "").trim().slice(0, 1000);
    await db.batch(assigneeIds.flatMap((employeeId) => [
      db.prepare("INSERT INTO app_task_assignments (task_id, employee_id, assigned_by_employee_id) VALUES (?, ?, ?)").bind(taskId, employeeId, actor.id),
      db.prepare("INSERT INTO app_task_routes (task_id, from_employee_id, to_employee_id, action, note) VALUES (?, ?, ?, 'Topshiriq berildi', ?)").bind(taskId, actor.id, employeeId, note),
    ]));
    if (Boolean(payload.pinned)) await db.prepare("INSERT OR IGNORE INTO app_task_pins (task_id, employee_id) VALUES (?, ?)").bind(taskId, actor.id).run();
    if (payload.notifyTelegram !== false) {
      await enqueueTaskNotifications({ id: taskId, title, deadlineIso: deadlineIso?.toISOString() ?? null, priority }, assigneeIds);
      await processNotificationJobs(10);
    }
    await audit(actor, "task.created", "task", taskId, { assigneeIds, priority, recurring });
    const task = (await listTasks(actor)).find((item) => item.id === taskId);
    return Response.json({ task }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    const payload = await request.json() as Record<string, unknown>;
    const taskId = Number(payload.id);
    const action = String(payload.action ?? "update");
    if (!taskId) return Response.json({ error: "Topshiriq ID majburiy" }, { status: 400 });
    if (!(await canAccessTask(actor, taskId))) return Response.json({ error: "Topshiriq topilmadi" }, { status: 404 });
    const db = await getD1();

    if (action === "pin") {
      if (Boolean(payload.pinned)) await db.prepare("INSERT OR IGNORE INTO app_task_pins (task_id, employee_id) VALUES (?, ?)").bind(taskId, actor.id).run();
      else await db.prepare("DELETE FROM app_task_pins WHERE task_id=? AND employee_id=?").bind(taskId, actor.id).run();
      return Response.json({ ok: true });
    }

    if (action === "progress") {
      const requestedProgress = Number(payload.progress);
      if (!Number.isFinite(requestedProgress)) return Response.json({ error: "Bajarilish foizi noto‘g‘ri" }, { status: 400 });
      let progress = Math.max(0, Math.min(100, Math.round(requestedProgress)));
      let status = statuses.has(String(payload.status)) ? String(payload.status) : progress === 100 ? "Bajarildi" : "Jarayonda";
      if (status === "Bajarildi") progress = 100;
      if (progress === 100) status = "Bajarildi";
      const assignment = await db.prepare("SELECT id FROM app_task_assignments WHERE task_id=? AND employee_id=?").bind(taskId, actor.id).first();
      if (!assignment && !actor.permissions.canUpdateAnyTask) return Response.json({ error: "Faqat o‘zingizga biriktirilgan topshiriqni yangilashingiz mumkin" }, { status: 403 });
      let completed = false;
      if (assignment) {
        await db.prepare("UPDATE app_task_assignments SET progress=?, assignment_status=? WHERE task_id=? AND employee_id=?")
          .bind(progress, status, taskId, actor.id).run();
        const average = await db.prepare("SELECT CAST(AVG(progress) AS INTEGER) AS progress, MIN(progress) AS min_progress FROM app_task_assignments WHERE task_id=?")
          .bind(taskId).first<{ progress: number; min_progress: number }>();
        completed = Number(average?.min_progress ?? progress) === 100;
        await db.prepare("UPDATE app_tasks SET progress=?, status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
          .bind(Number(average?.progress ?? progress), completed ? "Bajarildi" : status === "Bajarildi" ? "Jarayonda" : status, taskId).run();
      } else {
        await db.batch([
          db.prepare("UPDATE app_task_assignments SET progress=?, assignment_status=? WHERE task_id=?").bind(progress, status, taskId),
          db.prepare("UPDATE app_tasks SET progress=?, status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(progress, status, taskId),
        ]);
        completed = progress === 100 || status === "Bajarildi";
      }
      if (completed) {
        await db.prepare(
          `UPDATE app_notification_jobs SET status='cancelled', last_error='Topshiriq bajarildi'
            WHERE entity_type='task' AND entity_id=? AND status IN ('pending','failed','waiting_link','processing')`,
        ).bind(taskId).run();
        const next = await createNextRecurringTask(taskId);
        if (next?.created && next.notifyTelegram && next.employeeIds.length) {
          await enqueueTaskNotifications(next, next.employeeIds);
          await processNotificationJobs(10);
        }
      }
      await audit(actor, "task.progress", "task", taskId, { progress, status });
      return Response.json({ ok: true });
    }

    if (action === "update") {
      const current = await db.prepare("SELECT * FROM app_tasks WHERE id=?").bind(taskId).first<Record<string, unknown>>();
      if (!current) return Response.json({ error: "Topshiriq topilmadi" }, { status: 404 });
      if (Number(current.created_by_employee_id) !== actor.id && !actor.permissions.canUpdateAnyTask) {
        return Response.json({ error: "Topshiriq ma’lumotlarini faqat topshiriq beruvchi yoki vakolatli rahbar o‘zgartira oladi" }, { status: 403 });
      }
      if (String(current.status) === "Bajarildi") return Response.json({ error: "Bajarilgan topshiriq ma’lumotlarini o‘zgartirib bo‘lmaydi" }, { status: 409 });
      const title = String(payload.title ?? current.title).trim();
      const description = String(payload.description ?? current.description ?? "").trim().slice(0, 5000);
      const priority = priorities.has(String(payload.priority)) ? String(payload.priority) : String(current.priority);
      const deadlineIso = payload.deadlineIso === null ? null : payload.deadlineIso
        ? new Date(String(payload.deadlineIso))
        : current.deadline_iso ? new Date(String(current.deadline_iso)) : null;
      if (title.length < 3 || title.length > 240) return Response.json({ error: "Topshiriq nomi 3–240 belgidan iborat bo‘lishi kerak" }, { status: 400 });
      if (deadlineIso && (Number.isNaN(deadlineIso.getTime()) || deadlineIso <= new Date())) {
        return Response.json({ error: "Topshiriq muddati kelajak vaqtga belgilanadi" }, { status: 400 });
      }
      const recurring = payload.recurring == null ? Boolean(current.recurring) : Boolean(payload.recurring);
      const recurrence = recurrences.has(String(payload.recurrence)) ? String(payload.recurrence) : String(current.recurrence ?? "Har hafta");
      if (recurring && !deadlineIso) return Response.json({ error: "Davomiy topshiriq uchun muddat majburiy" }, { status: 400 });
      const notifyTelegram = payload.notifyTelegram == null ? Boolean(current.notify_telegram) : Boolean(payload.notifyTelegram);
      await db.prepare(
        `UPDATE app_tasks SET title=?, description=?, deadline_iso=?, priority=?, recurring=?, recurrence=?,
          notify_telegram=?, status=CASE WHEN ?=1 THEN 'Davomiy' WHEN status='Davomiy' THEN 'Jarayonda' ELSE status END,
          updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      ).bind(
        title,
        description,
        deadlineIso?.toISOString() ?? null,
        priority,
        recurring ? 1 : 0,
        recurring ? recurrence : null,
        notifyTelegram ? 1 : 0,
        recurring ? 1 : 0,
        taskId,
      ).run();
      await db.prepare(
        `UPDATE app_notification_jobs SET status='cancelled', last_error='Topshiriq yangilandi'
          WHERE entity_type='task' AND entity_id=? AND status IN ('pending','failed','waiting_link','processing')`,
      ).bind(taskId).run();
      if (notifyTelegram) {
        const assignments = await db.prepare("SELECT employee_id FROM app_task_assignments WHERE task_id=?")
          .bind(taskId).all<{ employee_id: number }>();
        const employeeIds = assignments.results.map((row) => Number(row.employee_id));
        await enqueueTaskChangeNotifications({ id: taskId, title, deadlineIso: deadlineIso?.toISOString() ?? null, priority }, employeeIds);
        await enqueueTaskNotifications({ id: taskId, title, deadlineIso: deadlineIso?.toISOString() ?? null, priority }, employeeIds);
        await processNotificationJobs(10);
      }
      await audit(actor, "task.updated", "task", taskId, { title, deadlineIso: deadlineIso?.toISOString() ?? null, priority, recurring });
      return Response.json({ ok: true });
    }

    if (action === "forward") {
      requirePermission(actor, "canCreateTask");
      const assigneeIds = Array.from(new Set(Array.isArray(payload.assigneeIds) ? payload.assigneeIds.map(Number).filter(Boolean) : []));
      if (!assigneeIds.length) return Response.json({ error: "Yo‘naltirish uchun ijrochini tanlang" }, { status: 400 });
      const allowed = new Set(await scopedEmployeeIds(actor, actor.permissions.assignScope));
      allowed.delete(actor.id);
      if (assigneeIds.some((id) => !allowed.has(id))) return Response.json({ error: "Tanlangan ijrochi vakolatingiz doirasiga kirmaydi" }, { status: 403 });
      const parentRoute = await db.prepare("SELECT id FROM app_task_routes WHERE task_id=? AND to_employee_id=? ORDER BY id DESC LIMIT 1")
        .bind(taskId, actor.id).first<{ id: number }>();
      const note = String(payload.note ?? "").trim().slice(0, 1000);
      await db.batch(assigneeIds.flatMap((employeeId) => [
        db.prepare(`INSERT INTO app_task_assignments (task_id, employee_id, assigned_by_employee_id, parent_assignment_id)
          VALUES (?, ?, ?, (SELECT id FROM app_task_assignments WHERE task_id=? AND employee_id=? LIMIT 1))
          ON CONFLICT(task_id,employee_id) DO UPDATE SET assigned_by_employee_id=excluded.assigned_by_employee_id, assignment_status='Faol'`)
          .bind(taskId, employeeId, actor.id, taskId, actor.id),
        db.prepare("INSERT INTO app_task_routes (task_id, from_employee_id, to_employee_id, parent_route_id, action, note) VALUES (?, ?, ?, ?, 'Yo‘naltirildi', ?)")
          .bind(taskId, actor.id, employeeId, parentRoute?.id ?? null, note),
      ]));
      await db.prepare("UPDATE app_task_assignments SET assignment_status='Yo‘naltirildi' WHERE task_id=? AND employee_id=?").bind(taskId, actor.id).run();
      const task = await db.prepare("SELECT title, deadline_iso, priority, notify_telegram FROM app_tasks WHERE id=?").bind(taskId).first<Record<string, unknown>>();
      if (task && Boolean(task.notify_telegram)) {
        await enqueueTaskNotifications({ id: taskId, title: String(task.title), deadlineIso: task.deadline_iso ? String(task.deadline_iso) : null, priority: String(task.priority) }, assigneeIds);
        await processNotificationJobs(10);
      }
      await audit(actor, "task.forwarded", "task", taskId, { assigneeIds, note });
      return Response.json({ ok: true });
    }

    if (action === "archive") {
      if (!actor.permissions.canUpdateAnyTask) return Response.json({ error: "Arxivlash uchun vakolat yetarli emas" }, { status: 403 });
      await db.prepare("UPDATE app_tasks SET archived=1, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(taskId).run();
      await db.prepare(
        `UPDATE app_notification_jobs SET status='cancelled', last_error='Topshiriq arxivlandi'
          WHERE entity_type='task' AND entity_id=? AND status IN ('pending','failed','waiting_link','processing')`,
      ).bind(taskId).run();
      await audit(actor, "task.archived", "task", taskId);
      return Response.json({ ok: true });
    }

    return Response.json({ error: "Noma’lum amal" }, { status: 400 });
  } catch (error) {
    return apiError(error);
  }
}
