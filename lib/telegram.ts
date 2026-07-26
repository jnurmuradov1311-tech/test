import { getD1, getRuntimeEnv } from "../db";
import { createNextRecurringTask } from "./recurrence";

type TelegramResponse = {
  ok: boolean;
  result?: { message_id?: number };
  description?: string;
  parameters?: { retry_after?: number };
};

type TelegramUpdate = {
  update_id: number;
  message?: {
    text?: string;
    chat: { id: number; type: string };
    from?: { id: number; username?: string };
  };
  callback_query?: {
    id: string;
    data?: string;
    from: { id: number; username?: string };
    message?: { chat: { id: number } };
  };
};

function json(value: unknown) {
  return JSON.stringify(value);
}

export async function telegramStatus() {
  const env = await getRuntimeEnv();
  const db = await getD1();
  const linked = await db.prepare("SELECT COUNT(*) AS count FROM app_telegram_accounts WHERE blocked_at IS NULL").first<{ count: number }>();
  const pending = await db.prepare("SELECT COUNT(*) AS count FROM app_notification_jobs WHERE status IN ('pending','failed','waiting_link')").first<{ count: number }>();
  return {
    configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET),
    botUsername: env.TELEGRAM_BOT_USERNAME ?? null,
    linkedEmployees: Number(linked?.count ?? 0),
    pendingJobs: Number(pending?.count ?? 0),
  };
}

export async function sendTelegram(chatId: string, text: string, replyMarkup?: unknown) {
  const { TELEGRAM_BOT_TOKEN } = await getRuntimeEnv();
  if (!TELEGRAM_BOT_TOKEN) return { ok: false, permanent: false, error: "Bot tokeni sozlanmagan" };

  try {
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: json({ chat_id: chatId, text, reply_markup: replyMarkup }),
    });
    const body = await response.json() as TelegramResponse;
    if (response.ok && body.ok) return { ok: true, messageId: String(body.result?.message_id ?? "") };
    return {
      ok: false,
      permanent: response.status === 400 || response.status === 403,
      retryAfter: body.parameters?.retry_after,
      error: body.description ?? `Telegram ${response.status}`,
    };
  } catch (error) {
    return { ok: false, permanent: false, error: error instanceof Error ? error.message : "Telegram tarmoq xatosi" };
  }
}

export async function enqueueNotification(input: {
  kind: string;
  entityType: "task" | "meeting";
  entityId: number;
  recipientEmployeeId: number;
  scheduledAt: string;
  idempotencyKey: string;
  text: string;
  replyMarkup?: unknown;
}) {
  await (await getD1()).prepare(
    `INSERT INTO app_notification_jobs
      (kind, entity_type, entity_id, recipient_employee_id, scheduled_at, next_attempt_at, idempotency_key, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(idempotency_key) DO UPDATE SET
       scheduled_at=excluded.scheduled_at,
       next_attempt_at=excluded.next_attempt_at,
       payload_json=excluded.payload_json,
       status=CASE
         WHEN app_notification_jobs.status IN ('sent','failed_permanent') THEN app_notification_jobs.status
         ELSE 'pending'
       END,
       attempts=CASE
         WHEN app_notification_jobs.status IN ('sent','failed_permanent') THEN app_notification_jobs.attempts
         ELSE 0
       END,
       last_error=CASE
         WHEN app_notification_jobs.status IN ('sent','failed_permanent') THEN app_notification_jobs.last_error
         ELSE NULL
       END`,
  ).bind(
    input.kind,
    input.entityType,
    input.entityId,
    input.recipientEmployeeId,
    input.scheduledAt,
    input.scheduledAt,
    input.idempotencyKey,
    json({ text: input.text, replyMarkup: input.replyMarkup }),
  ).run();
}

export async function enqueueTaskNotifications(task: {
  id: number;
  title: string;
  deadlineIso: string | null;
  priority: string;
}, employeeIds: number[]) {
  const now = new Date();
  const deadline = task.deadlineIso ? new Date(task.deadlineIso) : null;
  for (const employeeId of employeeIds) {
    const keyboard = { inline_keyboard: [[
      { text: "✅ Qabul qildim", callback_data: `task:${task.id}:accepted` },
      { text: "🏁 Bajarildi", callback_data: `task:${task.id}:done` },
    ]] };
    await enqueueNotification({
      kind: "task_created",
      entityType: "task",
      entityId: task.id,
      recipientEmployeeId: employeeId,
      scheduledAt: now.toISOString(),
      idempotencyKey: `task:${task.id}:employee:${employeeId}:created`,
      text: `📌 Yangi topshiriq\n${task.title}\nUstuvorlik: ${task.priority}${deadline ? `\nMuddat: ${formatTashkent(deadline)}` : ""}`,
      replyMarkup: keyboard,
    });
    if (deadline) {
      for (const [kind, offset] of [["due_24h", 24 * 60], ["due_1h", 60]] as const) {
        const at = new Date(deadline.getTime() - offset * 60_000);
        if (at > now) await enqueueNotification({
          kind,
          entityType: "task",
          entityId: task.id,
          recipientEmployeeId: employeeId,
          scheduledAt: at.toISOString(),
          idempotencyKey: `task:${task.id}:employee:${employeeId}:${kind}:${deadline.toISOString()}`,
          text: `⏰ Topshiriq muddati yaqin\n${task.title}\nMuddat: ${formatTashkent(deadline)}`,
          replyMarkup: keyboard,
        });
      }
    }
  }
}

export async function enqueueTaskChangeNotifications(task: {
  id: number;
  title: string;
  deadlineIso: string | null;
  priority: string;
}, employeeIds: number[]) {
  const changeId = crypto.randomUUID();
  for (const employeeId of employeeIds) {
    await enqueueNotification({
      kind: "task_updated",
      entityType: "task",
      entityId: task.id,
      recipientEmployeeId: employeeId,
      scheduledAt: new Date().toISOString(),
      idempotencyKey: `task:${task.id}:employee:${employeeId}:updated:${changeId}`,
      text: `✏️ Topshiriq yangilandi\n${task.title}\nUstuvorlik: ${task.priority}${task.deadlineIso ? `\nMuddat: ${formatTashkent(new Date(task.deadlineIso))}` : ""}`,
    });
  }
}

export async function enqueueMeetingNotifications(meeting: {
  id: number;
  title: string;
  startsAt: string;
  place: string;
  reminderMinutes: number;
}, employeeIds: number[]) {
  const startsAt = new Date(meeting.startsAt);
  const offsets = Array.from(new Set([1440, 60, 15, meeting.reminderMinutes])).filter((value) => value > 0).sort((a, b) => b - a);
  for (const employeeId of employeeIds) {
    await enqueueNotification({
      kind: "meeting_created",
      entityType: "meeting",
      entityId: meeting.id,
      recipientEmployeeId: employeeId,
      scheduledAt: new Date().toISOString(),
      idempotencyKey: `meeting:${meeting.id}:employee:${employeeId}:created`,
      text: `📅 Yangi yig‘ilish\n${meeting.title}\n${formatTashkent(startsAt)}\n📍 ${meeting.place}`,
    });
    for (const offset of offsets) {
      const at = new Date(startsAt.getTime() - offset * 60_000);
      if (at > new Date()) await enqueueNotification({
        kind: `meeting_${offset}m`,
        entityType: "meeting",
        entityId: meeting.id,
        recipientEmployeeId: employeeId,
        scheduledAt: at.toISOString(),
        idempotencyKey: `meeting:${meeting.id}:employee:${employeeId}:${offset}:${startsAt.toISOString()}`,
        text: `🔔 Yig‘ilish eslatmasi\n${meeting.title}\n${formatTashkent(startsAt)}\n📍 ${meeting.place}`,
      });
    }
  }
}

export async function enqueueMeetingChangeNotifications(meeting: {
  id: number;
  title: string;
  startsAt: string;
  place: string;
}, employeeIds: number[], change: "updated" | "cancelled" | "removed" = "updated") {
  const changeId = crypto.randomUUID();
  for (const employeeId of employeeIds) {
    await enqueueNotification({
      kind: change === "cancelled" ? "meeting_cancelled" : change === "removed" ? "meeting_participant_removed" : "meeting_updated",
      entityType: "meeting",
      entityId: meeting.id,
      recipientEmployeeId: employeeId,
      scheduledAt: new Date().toISOString(),
      idempotencyKey: `meeting:${meeting.id}:employee:${employeeId}:${change}:${changeId}`,
      text: change === "cancelled"
        ? `❌ Yig‘ilish bekor qilindi\n${meeting.title}\n${formatTashkent(new Date(meeting.startsAt))}\n📍 ${meeting.place}`
        : change === "removed"
          ? `ℹ️ Siz yig‘ilish ishtirokchilari ro‘yxatidan chiqarildingiz\n${meeting.title}\n${formatTashkent(new Date(meeting.startsAt))}\n📍 ${meeting.place}`
        : `✏️ Yig‘ilish ma’lumotlari yangilandi\n${meeting.title}\n${formatTashkent(new Date(meeting.startsAt))}\n📍 ${meeting.place}`,
    });
  }
}

export async function processNotificationJobs(limit = 25) {
  const db = await getD1();
  const result = await db.prepare(
    `SELECT j.*, ta.chat_id
       FROM app_notification_jobs j
       JOIN app_employees recipient ON recipient.id=j.recipient_employee_id AND recipient.active=1
       LEFT JOIN app_telegram_accounts ta ON ta.employee_id=j.recipient_employee_id AND ta.blocked_at IS NULL AND ta.notifications_enabled=1
      WHERE j.status IN ('pending','failed','waiting_link','processing')
        AND datetime(j.next_attempt_at) <= datetime('now') AND j.attempts < 6
        AND (
          (j.entity_type='task' AND EXISTS (
            SELECT 1 FROM app_tasks t WHERE t.id=j.entity_id AND t.archived=0 AND t.status!='Bajarildi'
          ))
          OR
          (j.entity_type='meeting' AND (
            j.kind IN ('meeting_cancelled','meeting_participant_removed')
            OR EXISTS (
              SELECT 1 FROM app_meetings m WHERE m.id=j.entity_id AND datetime(m.starts_at) >= datetime('now','-5 minutes')
            )
          ))
        )
      ORDER BY j.next_attempt_at LIMIT ?`,
  ).bind(limit).all<Record<string, unknown>>();

  let sent = 0;
  for (const job of result.results) {
    const id = Number(job.id);
    const claimed = await db.prepare(
      `UPDATE app_notification_jobs SET status='processing', next_attempt_at=datetime('now','+10 minutes')
        WHERE id=? AND status IN ('pending','failed','waiting_link','processing') AND datetime(next_attempt_at) <= datetime('now')`,
    ).bind(id).run();
    if (!claimed.meta.changes) continue;
    if (!job.chat_id) {
      await db.prepare("UPDATE app_notification_jobs SET status='waiting_link', next_attempt_at=datetime('now','+1 hour') WHERE id=?").bind(id).run();
      continue;
    }
    const payload = JSON.parse(String(job.payload_json)) as { text: string; replyMarkup?: unknown };
    const delivered = await sendTelegram(String(job.chat_id), payload.text, payload.replyMarkup);
    if (delivered.ok) {
      sent += 1;
      await db.prepare("UPDATE app_notification_jobs SET status='sent', sent_at=CURRENT_TIMESTAMP, telegram_message_id=?, last_error=NULL WHERE id=?")
        .bind(delivered.messageId ?? null, id).run();
    } else if (delivered.permanent) {
      await db.batch([
        db.prepare("UPDATE app_notification_jobs SET status='failed_permanent', attempts=attempts+1, last_error=? WHERE id=?").bind(delivered.error ?? "Telegram rad etdi", id),
        db.prepare("UPDATE app_telegram_accounts SET blocked_at=CURRENT_TIMESTAMP WHERE employee_id=?").bind(Number(job.recipient_employee_id)),
      ]);
    } else {
      const attempts = Number(job.attempts ?? 0) + 1;
      const delay = delivered.retryAfter ?? Math.min(3600, 30 * (2 ** attempts));
      await db.prepare("UPDATE app_notification_jobs SET status='failed', attempts=?, last_error=?, next_attempt_at=datetime('now', ?) WHERE id=?")
        .bind(attempts, delivered.error ?? "Yuborilmadi", `+${delay} seconds`, id).run();
    }
  }
  return { processed: result.results.length, sent };
}

export async function createTelegramLink(employeeId: number, createdByEmployeeId: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = base64Url(bytes);
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  const db = await getD1();
  await db.batch([
    db.prepare("DELETE FROM app_telegram_link_tokens WHERE datetime(expires_at) <= datetime('now') OR used_at IS NOT NULL"),
    db.prepare("DELETE FROM app_telegram_link_tokens WHERE employee_id=? AND used_at IS NULL").bind(employeeId),
    db.prepare(
      "INSERT INTO app_telegram_link_tokens (token_hash, employee_id, expires_at, created_by_employee_id) VALUES (?, ?, ?, ?)",
    ).bind(tokenHash, employeeId, expiresAt, createdByEmployeeId),
  ]);
  const { TELEGRAM_BOT_USERNAME } = await getRuntimeEnv();
  return {
    token,
    expiresAt,
    url: TELEGRAM_BOT_USERNAME ? `https://t.me/${TELEGRAM_BOT_USERNAME.replace(/^@/, "")}?start=${token}` : null,
  };
}

export async function verifyWebhookSecret(value: string | null) {
  const { TELEGRAM_WEBHOOK_SECRET } = await getRuntimeEnv();
  if (!TELEGRAM_WEBHOOK_SECRET || !value) return false;
  const a = new TextEncoder().encode(TELEGRAM_WEBHOOK_SECRET);
  const b = new TextEncoder().encode(value);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

export async function handleTelegramUpdate(update: TelegramUpdate) {
  const db = await getD1();
  const inserted = await db.prepare("INSERT OR IGNORE INTO app_telegram_updates (update_id, status) VALUES (?, 'processing')")
    .bind(update.update_id).run();
  if (!inserted.meta.changes) {
    const previous = await db.prepare("SELECT status FROM app_telegram_updates WHERE update_id=?").bind(update.update_id).first<{ status: string }>();
    if (previous?.status !== "failed") return { duplicate: true };
    await db.prepare("UPDATE app_telegram_updates SET status='processing', detail=NULL, processed_at=NULL WHERE update_id=?")
      .bind(update.update_id).run();
  }

  try {
    if (update.callback_query) await handleCallback(update.callback_query);
    else if (update.message?.text && update.message.from && update.message.chat.type === "private") {
      await handleCommand(update.message.text.trim(), String(update.message.chat.id), String(update.message.from.id), update.message.from.username);
    }
    await db.prepare("UPDATE app_telegram_updates SET status='processed', processed_at=CURRENT_TIMESTAMP WHERE update_id=?").bind(update.update_id).run();
    await processNotificationJobs(10);
    return { ok: true };
  } catch (error) {
    await db.prepare("UPDATE app_telegram_updates SET status='failed', detail=?, processed_at=CURRENT_TIMESTAMP WHERE update_id=?")
      .bind(error instanceof Error ? error.message : "Noma’lum xato", update.update_id).run();
    throw error;
  }
}

async function handleCommand(text: string, chatId: string, telegramUserId: string, username?: string) {
  const db = await getD1();
  const [command, argument] = text.split(/\s+/, 2);
  if (command === "/start" && argument) {
    const tokenHash = await sha256(argument);
    const token = await db.prepare(
      "SELECT * FROM app_telegram_link_tokens WHERE token_hash=? AND used_at IS NULL AND datetime(expires_at) > datetime('now') LIMIT 1",
    ).bind(tokenHash).first<Record<string, unknown>>();
    if (!token) {
      await sendTelegram(chatId, "Ulash havolasi yaroqsiz yoki muddati tugagan. Administrator yangi havola yaratishi kerak.");
      return;
    }
    const claimed = await db.prepare("UPDATE app_telegram_link_tokens SET used_at=CURRENT_TIMESTAMP WHERE id=? AND used_at IS NULL")
      .bind(Number(token.id)).run();
    if (!claimed.meta.changes) {
      await sendTelegram(chatId, "Ulash havolasi allaqachon ishlatilgan. Administrator yangi havola yaratishi kerak.");
      return;
    }
    await db.batch([
      db.prepare("DELETE FROM app_telegram_accounts WHERE telegram_user_id=? AND employee_id!=?")
        .bind(telegramUserId, Number(token.employee_id)),
      db.prepare("DELETE FROM app_telegram_accounts WHERE chat_id=? AND employee_id!=?")
        .bind(chatId, Number(token.employee_id)),
      db.prepare(`INSERT INTO app_telegram_accounts (employee_id, telegram_user_id, chat_id, username)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(employee_id) DO UPDATE SET telegram_user_id=excluded.telegram_user_id, chat_id=excluded.chat_id,
          username=excluded.username, notifications_enabled=1, blocked_at=NULL, last_seen_at=CURRENT_TIMESTAMP`)
        .bind(Number(token.employee_id), telegramUserId, chatId, username ?? null),
      db.prepare("UPDATE app_notification_jobs SET status='pending', next_attempt_at=CURRENT_TIMESTAMP WHERE recipient_employee_id=? AND status='waiting_link'").bind(Number(token.employee_id)),
    ]);
    const employee = await db.prepare("SELECT full_name FROM app_employees WHERE id=?").bind(Number(token.employee_id)).first<{ full_name: string }>();
    await sendTelegram(chatId, `✅ ${employee?.full_name ?? "Xodim"}, Ijro nazorati botiga muvaffaqiyatli ulandingiz.\n\n/vazifalar — topshiriqlar\n/bugun — bugungi muddatlar\n/yigilishlar — yig‘ilishlar\n/yordam — barcha buyruqlar`);
    return;
  }

  const account = await db.prepare(
    `SELECT ta.employee_id, e.full_name FROM app_telegram_accounts ta
      JOIN app_employees e ON e.id=ta.employee_id AND e.active=1
      WHERE ta.telegram_user_id=? AND ta.blocked_at IS NULL LIMIT 1`,
  ).bind(telegramUserId).first<Record<string, unknown>>();
  if (!account) {
    await sendTelegram(chatId, "Avval administrator bergan havola orqali botga ulaning.");
    return;
  }
  await db.prepare("UPDATE app_telegram_accounts SET last_seen_at=CURRENT_TIMESTAMP, username=? WHERE employee_id=?")
    .bind(username ?? null, Number(account.employee_id)).run();

  if (["/vazifalar", "/tasks", "/bugun", "/kechikkan"].includes(command)) {
    const filter = command === "/bugun"
      ? "AND date(t.deadline_iso, '+5 hours')=date('now', '+5 hours')"
      : command === "/kechikkan"
        ? "AND datetime(t.deadline_iso) < datetime('now') AND t.status != 'Bajarildi'"
        : "AND t.status != 'Bajarildi'";
    const tasks = await db.prepare(
      `SELECT t.id, t.title, t.deadline_iso, t.status, a.progress FROM app_tasks t
        JOIN app_task_assignments a ON a.task_id=t.id
       WHERE a.employee_id=? ${filter} ORDER BY t.deadline_iso LIMIT 15`,
    ).bind(Number(account.employee_id)).all<Record<string, unknown>>();
    const lines = tasks.results.map((task) => `• #${task.id} ${task.title} — ${task.progress}%${task.deadline_iso ? `, ${formatTashkent(new Date(String(task.deadline_iso)))}` : ""}`);
    await sendTelegram(chatId, lines.length ? `📌 Sizning topshiriqlaringiz\n${lines.join("\n")}` : "Sizda ushbu bo‘lim bo‘yicha topshiriq yo‘q.");
    return;
  }
  if (["/yigilishlar", "/meetings"].includes(command)) {
    const meetings = await db.prepare(
      `SELECT m.title, m.starts_at, m.place FROM app_meetings m
        JOIN app_meeting_participants p ON p.meeting_id=m.id
       WHERE p.employee_id=? AND datetime(m.starts_at) >= datetime('now') ORDER BY datetime(m.starts_at) LIMIT 10`,
    ).bind(Number(account.employee_id)).all<Record<string, unknown>>();
    const lines = meetings.results.map((meeting) => `• ${formatTashkent(new Date(String(meeting.starts_at)))} — ${meeting.title} (${meeting.place})`);
    await sendTelegram(chatId, lines.length ? `📅 Yaqin yig‘ilishlar\n${lines.join("\n")}` : "Yaqin yig‘ilish topilmadi.");
    return;
  }
  if (command === "/uzish") {
    await db.prepare("DELETE FROM app_telegram_accounts WHERE employee_id=?").bind(Number(account.employee_id)).run();
    await sendTelegram(chatId, "Telegram hisobi tizimdan uzildi. Qayta ulash uchun yangi havola oling.");
    return;
  }
  await sendTelegram(chatId, `Salom, ${account.full_name}!\n\n/vazifalar — faol topshiriqlar\n/bugun — bugungi muddatlar\n/kechikkan — kechikkan topshiriqlar\n/yigilishlar — yaqin yig‘ilishlar\n/uzish — hisobni uzish`);
}

async function handleCallback(callback: NonNullable<TelegramUpdate["callback_query"]>) {
  const chatId = String(callback.message?.chat.id ?? callback.from.id);
  const db = await getD1();
  const account = await db.prepare("SELECT employee_id FROM app_telegram_accounts WHERE telegram_user_id=? AND blocked_at IS NULL")
    .bind(String(callback.from.id)).first<{ employee_id: number }>();
  const match = callback.data?.match(/^task:(\d+):(accepted|done)$/);
  if (!account || !match) {
    await answerCallback(callback.id, "Amal tasdiqlanmadi");
    return;
  }
  const taskId = Number(match[1]);
  const assignment = await db.prepare("SELECT id FROM app_task_assignments WHERE task_id=? AND employee_id=?")
    .bind(taskId, account.employee_id).first();
  if (!assignment) {
    await answerCallback(callback.id, "Bu topshiriq sizga biriktirilmagan");
    return;
  }
  const done = match[2] === "done";
  await db.prepare(`UPDATE app_task_assignments SET assignment_status=?, progress=?
    WHERE task_id=? AND employee_id=?`)
    .bind(done ? "Bajarildi" : "Jarayonda", done ? 100 : Math.max(10, Number((await db.prepare(
      "SELECT progress FROM app_task_assignments WHERE task_id=? AND employee_id=?",
    ).bind(taskId, account.employee_id).first<{ progress: number }>())?.progress ?? 0)), taskId, account.employee_id).run();
  const average = await db.prepare("SELECT CAST(AVG(progress) AS INTEGER) AS progress, MIN(progress) AS min_progress FROM app_task_assignments WHERE task_id=?")
    .bind(taskId).first<{ progress: number; min_progress: number }>();
  const completed = Number(average?.min_progress ?? 0) === 100;
  await db.prepare("UPDATE app_tasks SET progress=?, status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
    .bind(Number(average?.progress ?? 0), completed ? "Bajarildi" : "Jarayonda", taskId).run();
  if (completed) {
    await db.prepare(
      `UPDATE app_notification_jobs SET status='cancelled', last_error='Topshiriq bajarildi'
        WHERE entity_type='task' AND entity_id=? AND status IN ('pending','failed','waiting_link','processing')`,
    ).bind(taskId).run();
    const next = await createNextRecurringTask(taskId);
    if (next?.created && next.notifyTelegram && next.employeeIds.length) {
      await enqueueTaskNotifications(next, next.employeeIds);
    }
  }
  await db.prepare("INSERT INTO app_audit_logs (actor_employee_id, action, entity_type, entity_id, detail_json) VALUES (?, ?, 'task', ?, ?)")
    .bind(account.employee_id, done ? "task.telegram_done" : "task.telegram_accepted", taskId, json({ source: "telegram" })).run();
  await answerCallback(callback.id, done ? "Bajarildi deb belgilandi" : "Topshiriq qabul qilindi");
  await sendTelegram(chatId, done ? `🏁 #${taskId} topshiriq bajarildi deb belgilandi.` : `✅ #${taskId} topshiriq qabul qilindi.`);
}

async function answerCallback(callbackQueryId: string, text: string) {
  const { TELEGRAM_BOT_TOKEN } = await getRuntimeEnv();
  if (!TELEGRAM_BOT_TOKEN) return;
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: json({ callback_query_id: callbackQueryId, text }),
  }).catch(() => undefined);
}

export function formatTashkent(date: Date) {
  return new Intl.DateTimeFormat("uz-UZ", {
    timeZone: "Asia/Tashkent",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function sha256(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
