import { getD1 } from "../../../db";
import { activeEmployees, apiError, assertSameOrigin, audit, requireActor, requirePermission } from "../../../lib/auth";
import { listMeetings } from "../../../lib/data";
import { enqueueMeetingChangeNotifications, enqueueMeetingNotifications, processNotificationJobs } from "../../../lib/telegram";

const meetingFormats = new Set(["Oflayn", "Onlayn", "Aralash"]);

async function validateParticipants(participantIds: number[]) {
  if (!participantIds.length) throw new Error("Kamida bitta ishtirokchini tanlang");
  const employees = await activeEmployees();
  const activeIds = new Set(employees.filter((employee) => employee.active).map((employee) => employee.id));
  if (participantIds.some((id) => !activeIds.has(id))) throw new Error("Noma’lum yoki faol bo‘lmagan ishtirokchi tanlandi");
}

function meetingValidationError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return [
    "Kamida bitta ishtirokchini tanlang",
    "Noma’lum yoki faol bo‘lmagan ishtirokchi tanlandi",
  ].includes(message) ? Response.json({ error: message }, { status: 400 }) : null;
}

export async function GET(request: Request) {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    return Response.json({ meetings: await listMeetings(actor, url.searchParams.get("from"), url.searchParams.get("to")) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    requirePermission(actor, "canCreateMeeting");
    const payload = await request.json() as Record<string, unknown>;
    const title = String(payload.title ?? "").trim();
    const place = String(payload.place ?? "").trim();
    const startsAt = new Date(String(payload.startsAt ?? ""));
    const endsAt = payload.endsAt ? new Date(String(payload.endsAt)) : null;
    const participantIds = Array.from(new Set(Array.isArray(payload.participantIds) ? payload.participantIds.map(Number).filter(Boolean) : []));
    if (title.length < 3 || title.length > 240 || place.length < 2 || place.length > 500 || Number.isNaN(startsAt.getTime())) {
      return Response.json({ error: "Yig‘ilish mavzusi, vaqti va joyi to‘liq kiritilishi kerak" }, { status: 400 });
    }
    if (endsAt && (Number.isNaN(endsAt.getTime()) || endsAt <= startsAt)) {
      return Response.json({ error: "Yig‘ilish tugash vaqti boshlanish vaqtidan keyin bo‘lishi kerak" }, { status: 400 });
    }
    if (startsAt <= new Date()) return Response.json({ error: "Yig‘ilish vaqti kelajak vaqtga belgilanadi" }, { status: 400 });
    await validateParticipants(participantIds);
    const requestedReminder = Number(payload.reminderMinutes ?? 30);
    if (!Number.isFinite(requestedReminder)) return Response.json({ error: "Eslatma vaqti noto‘g‘ri" }, { status: 400 });
    const reminderMinutes = Math.round(Math.max(0, Math.min(10080, requestedReminder)));
    const db = await getD1();
    const result = await db.prepare(
      `INSERT INTO app_meetings
        (title, starts_at, ends_at, place, format, reminder_minutes, notify_telegram, created_by_employee_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      title,
      startsAt.toISOString(),
      endsAt?.toISOString() ?? null,
      place,
      meetingFormats.has(String(payload.format)) ? String(payload.format) : "Oflayn",
      reminderMinutes,
      payload.notifyTelegram === false ? 0 : 1,
      actor.id,
    ).run();
    const meetingId = Number(result.meta.last_row_id);
    await db.batch(participantIds.map((employeeId) => db.prepare("INSERT INTO app_meeting_participants (meeting_id, employee_id) VALUES (?, ?)").bind(meetingId, employeeId)));
    if (payload.notifyTelegram !== false) {
      await enqueueMeetingNotifications({ id: meetingId, title, startsAt: startsAt.toISOString(), place, reminderMinutes }, participantIds);
      await processNotificationJobs(10);
    }
    await audit(actor, "meeting.created", "meeting", meetingId, { participantIds, startsAt: startsAt.toISOString() });
    const meeting = (await listMeetings(actor)).find((item) => item.id === meetingId);
    return Response.json({ meeting }, { status: 201 });
  } catch (error) {
    const validation = meetingValidationError(error);
    if (validation) return validation;
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    requirePermission(actor, "canCreateMeeting");
    const payload = await request.json() as Record<string, unknown>;
    const id = Number(payload.id);
    if (!id) return Response.json({ error: "Yig‘ilish ID majburiy" }, { status: 400 });
    const db = await getD1();
    const current = await db.prepare("SELECT * FROM app_meetings WHERE id=?").bind(id).first<Record<string, unknown>>();
    if (!current) return Response.json({ error: "Yig‘ilish topilmadi" }, { status: 404 });

    const title = String(payload.title ?? current.title).trim();
    const place = String(payload.place ?? current.place).trim();
    const startsAt = payload.startsAt ? new Date(String(payload.startsAt)) : new Date(String(current.starts_at));
    const endsAt = payload.endsAt === null ? null : payload.endsAt ? new Date(String(payload.endsAt)) : current.ends_at ? new Date(String(current.ends_at)) : null;
    const participantIds = Array.from(new Set(Array.isArray(payload.participantIds) ? payload.participantIds.map(Number).filter(Boolean) : []));
    if (title.length < 3 || title.length > 240 || place.length < 2 || place.length > 500 || Number.isNaN(startsAt.getTime())) {
      return Response.json({ error: "Yig‘ilish mavzusi, vaqti va joyi to‘liq kiritilishi kerak" }, { status: 400 });
    }
    if (startsAt <= new Date()) return Response.json({ error: "Yig‘ilish vaqti kelajak vaqtga belgilanadi" }, { status: 400 });
    if (endsAt && (Number.isNaN(endsAt.getTime()) || endsAt <= startsAt)) {
      return Response.json({ error: "Yig‘ilish tugash vaqti boshlanish vaqtidan keyin bo‘lishi kerak" }, { status: 400 });
    }
    await validateParticipants(participantIds);
    const requestedReminder = Number(payload.reminderMinutes ?? current.reminder_minutes);
    if (!Number.isFinite(requestedReminder)) return Response.json({ error: "Eslatma vaqti noto‘g‘ri" }, { status: 400 });
    const reminderMinutes = Math.round(Math.max(0, Math.min(10080, requestedReminder)));
    const notifyTelegram = payload.notifyTelegram == null ? Boolean(current.notify_telegram) : Boolean(payload.notifyTelegram);
    const format = meetingFormats.has(String(payload.format)) ? String(payload.format) : String(current.format);
    const previousParticipants = await db.prepare("SELECT employee_id FROM app_meeting_participants WHERE meeting_id=?")
      .bind(id).all<{ employee_id: number }>();
    const previousIds = previousParticipants.results.map((row) => Number(row.employee_id));
    const removedIds = previousIds.filter((employeeId) => !participantIds.includes(employeeId));

    await db.batch([
      db.prepare(
        `UPDATE app_meetings SET title=?, starts_at=?, ends_at=?, place=?, format=?, reminder_minutes=?,
          notify_telegram=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      ).bind(title, startsAt.toISOString(), endsAt?.toISOString() ?? null, place, format, reminderMinutes, notifyTelegram ? 1 : 0, id),
      db.prepare("DELETE FROM app_meeting_participants WHERE meeting_id=?").bind(id),
      ...participantIds.map((employeeId) => db.prepare(
        "INSERT INTO app_meeting_participants (meeting_id, employee_id) VALUES (?, ?)",
      ).bind(id, employeeId)),
      db.prepare(
        `UPDATE app_notification_jobs SET status='cancelled', last_error='Yig‘ilish yangilandi'
          WHERE entity_type='meeting' AND entity_id=? AND status IN ('pending','failed','waiting_link','processing')`,
      ).bind(id),
    ]);
    const meeting = { id, title, startsAt: startsAt.toISOString(), place, reminderMinutes };
    if (notifyTelegram) {
      if (removedIds.length) await enqueueMeetingChangeNotifications(meeting, removedIds, "removed");
      await enqueueMeetingChangeNotifications(meeting, participantIds, "updated");
      await enqueueMeetingNotifications(meeting, participantIds);
      await processNotificationJobs(20);
    }
    await audit(actor, "meeting.updated", "meeting", id, { participantIds, startsAt: startsAt.toISOString() });
    return Response.json({ ok: true });
  } catch (error) {
    const validation = meetingValidationError(error);
    if (validation) return validation;
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    requirePermission(actor, "canCreateMeeting");
    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!id) return Response.json({ error: "Yig‘ilish ID majburiy" }, { status: 400 });
    const db = await getD1();
    const meeting = await db.prepare("SELECT * FROM app_meetings WHERE id=?").bind(id).first<Record<string, unknown>>();
    if (!meeting) return Response.json({ error: "Yig‘ilish topilmadi" }, { status: 404 });
    const participantRows = await db.prepare("SELECT employee_id FROM app_meeting_participants WHERE meeting_id=?")
      .bind(id).all<{ employee_id: number }>();
    const participantIds = participantRows.results.map((row) => Number(row.employee_id));
    await db.batch([
      db.prepare(
        `UPDATE app_notification_jobs SET status='cancelled', last_error='Yig‘ilish bekor qilindi'
          WHERE entity_type='meeting' AND entity_id=? AND status IN ('pending','failed','waiting_link','processing')`,
      ).bind(id),
      db.prepare("DELETE FROM app_meeting_participants WHERE meeting_id=?").bind(id),
      db.prepare("DELETE FROM app_meetings WHERE id=?").bind(id),
    ]);
    if (Boolean(meeting.notify_telegram) && participantIds.length) {
      await enqueueMeetingChangeNotifications({
        id,
        title: String(meeting.title),
        startsAt: String(meeting.starts_at),
        place: String(meeting.place),
      }, participantIds, "cancelled");
      await processNotificationJobs(20);
    }
    await audit(actor, "meeting.deleted", "meeting", id, { participantIds, startsAt: String(meeting.starts_at) });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
