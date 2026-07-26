import { getD1 } from "../db";

const recurrences = new Set(["Har kuni", "Har hafta", "Har oy", "Har chorak"]);

function addMonthsClamped(date: Date, months: number) {
  const next = new Date(date);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

function advance(date: Date, recurrence: string) {
  const next = new Date(date);
  if (recurrence === "Har kuni") next.setUTCDate(next.getUTCDate() + 1);
  else if (recurrence === "Har hafta") next.setUTCDate(next.getUTCDate() + 7);
  else if (recurrence === "Har oy") return addMonthsClamped(next, 1);
  else return addMonthsClamped(next, 3);
  return next;
}

export function nextRecurringDeadline(deadlineIso: string, recurrence: string, now = new Date()) {
  if (!recurrences.has(recurrence)) return null;
  let next = advance(new Date(deadlineIso), recurrence);
  if (Number.isNaN(next.getTime())) return null;
  for (let index = 0; index < 1000 && next <= now; index += 1) next = advance(next, recurrence);
  return next.toISOString();
}

export async function createNextRecurringTask(sourceTaskId: number) {
  const db = await getD1();
  const source = await db.prepare(
    `SELECT * FROM app_tasks
      WHERE id=? AND recurring=1 AND archived=0 AND status='Bajarildi'
        AND deadline_iso IS NOT NULL AND recurrence IS NOT NULL`,
  ).bind(sourceTaskId).first<Record<string, unknown>>();
  if (!source) return null;

  const deadlineIso = nextRecurringDeadline(String(source.deadline_iso), String(source.recurrence));
  if (!deadlineIso) return null;

  const result = await db.prepare(
    `INSERT OR IGNORE INTO app_tasks
      (title, description, deadline_iso, priority, status, progress, recurring, recurrence,
       notify_telegram, created_by_employee_id, recurrence_parent_task_id)
     VALUES (?, ?, ?, ?, 'Davomiy', 0, 1, ?, ?, ?, ?)`,
  ).bind(
    String(source.title),
    String(source.description ?? ""),
    deadlineIso,
    String(source.priority),
    String(source.recurrence),
    Boolean(source.notify_telegram) ? 1 : 0,
    Number(source.created_by_employee_id),
    sourceTaskId,
  ).run();

  const nextTask = await db.prepare(
    "SELECT id, title, deadline_iso, priority, notify_telegram FROM app_tasks WHERE recurrence_parent_task_id=? LIMIT 1",
  ).bind(sourceTaskId).first<Record<string, unknown>>();
  if (!nextTask || !result.meta.changes) return nextTask ? {
    id: Number(nextTask.id),
    title: String(nextTask.title),
    deadlineIso: String(nextTask.deadline_iso),
    priority: String(nextTask.priority),
    notifyTelegram: Boolean(nextTask.notify_telegram),
    employeeIds: [] as number[],
    created: false,
  } : null;

  const assignments = await db.prepare(
    `SELECT employee_id, assigned_by_employee_id
       FROM app_task_assignments
      WHERE task_id=? AND parent_assignment_id IS NULL
      ORDER BY id`,
  ).bind(sourceTaskId).all<{ employee_id: number; assigned_by_employee_id: number }>();
  const employeeIds = assignments.results.map((row) => Number(row.employee_id));
  if (assignments.results.length) {
    await db.batch(assignments.results.flatMap((row) => [
      db.prepare(
        "INSERT INTO app_task_assignments (task_id, employee_id, assigned_by_employee_id) VALUES (?, ?, ?)",
      ).bind(Number(nextTask.id), Number(row.employee_id), Number(row.assigned_by_employee_id)),
      db.prepare(
        "INSERT INTO app_task_routes (task_id, from_employee_id, to_employee_id, action, note) VALUES (?, ?, ?, 'Davomiy topshiriq yangilandi', ?)",
      ).bind(Number(nextTask.id), Number(row.assigned_by_employee_id), Number(row.employee_id), `${sourceTaskId}-topshiriqning keyingi davri`),
    ]));
  }

  await db.prepare(
    "INSERT INTO app_audit_logs (actor_employee_id, action, entity_type, entity_id, detail_json) VALUES (NULL, 'task.recurrence_created', 'task', ?, ?)",
  ).bind(Number(nextTask.id), JSON.stringify({ sourceTaskId, deadlineIso })).run();

  return {
    id: Number(nextTask.id),
    title: String(nextTask.title),
    deadlineIso,
    priority: String(nextTask.priority),
    notifyTelegram: Boolean(nextTask.notify_telegram),
    employeeIds,
    created: true,
  };
}
