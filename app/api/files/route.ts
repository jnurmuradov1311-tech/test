import { getD1, getRuntimeEnv } from "../../../db";
import { apiError, assertSameOrigin, audit, canAccessTask, requireActor } from "../../../lib/auth";

export async function GET(request: Request) {
  try {
    const actor = await requireActor();
    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!id) return Response.json({ error: "Fayl ID majburiy" }, { status: 400 });
    const row = await (await getD1()).prepare("SELECT * FROM app_attachments WHERE id=?").bind(id).first<Record<string, unknown>>();
    if (!row || !(await canAccessTask(actor, Number(row.task_id)))) return Response.json({ error: "Fayl topilmadi" }, { status: 404 });
    const object = await (await getRuntimeEnv()).BUCKET.get(String(row.object_key));
    if (!object) return Response.json({ error: "Fayl omborda topilmadi" }, { status: 404 });
    const safeName = String(row.file_name).replace(/[\r\n"]/g, "_");
    return new Response(object.body, {
      headers: {
        "Content-Type": String(row.content_type || "application/octet-stream"),
        "Content-Length": String(row.size ?? object.size),
        "Content-Disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(String(row.file_name))}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    const form = await request.formData();
    const file = form.get("file");
    const taskId = Number(form.get("taskId"));
    if (!(file instanceof File) || !taskId) return Response.json({ error: "Fayl va topshiriq ID majburiy" }, { status: 400 });
    if (!(await canAccessTask(actor, taskId))) return Response.json({ error: "Topshiriq topilmadi" }, { status: 404 });
    if (file.size <= 0 || file.size > 25 * 1024 * 1024) return Response.json({ error: "Fayl hajmi 1 bayt–25 MB oralig‘ida bo‘lishi kerak" }, { status: 413 });
    const db = await getD1();
    const canWrite = actor.permissions.canUpdateAnyTask || Boolean(await db.prepare(
      "SELECT id FROM app_task_assignments WHERE task_id=? AND employee_id=? UNION SELECT id FROM app_tasks WHERE id=? AND created_by_employee_id=?",
    ).bind(taskId, actor.id, taskId, actor.id).first());
    if (!canWrite) return Response.json({ error: "Bu topshiriqqa fayl yuklash vakolatingiz yo‘q" }, { status: 403 });
    const safeName = file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g, "-").slice(-120) || "file";
    const objectKey = `tasks/${taskId}/${crypto.randomUUID()}-${safeName}`;
    await (await getRuntimeEnv()).BUCKET.put(objectKey, file.stream(), { httpMetadata: { contentType: file.type || "application/octet-stream" } });
    const result = await db.prepare(
      "INSERT INTO app_attachments (task_id, object_key, file_name, content_type, size, uploaded_by_employee_id) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(taskId, objectKey, file.name, file.type || "application/octet-stream", file.size, actor.id).run();
    const id = Number(result.meta.last_row_id);
    await audit(actor, "file.uploaded", "attachment", id, { taskId, fileName: file.name, size: file.size });
    return Response.json({ attachment: { id, taskId, fileName: file.name, contentType: file.type, size: file.size } }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    const id = Number(new URL(request.url).searchParams.get("id"));
    const db = await getD1();
    const row = await db.prepare("SELECT * FROM app_attachments WHERE id=?").bind(id).first<Record<string, unknown>>();
    if (!row || !(await canAccessTask(actor, Number(row.task_id)))) return Response.json({ error: "Fayl topilmadi" }, { status: 404 });
    if (!actor.permissions.canUpdateAnyTask && Number(row.uploaded_by_employee_id) !== actor.id) return Response.json({ error: "Faqat o‘zingiz yuklagan faylni o‘chira olasiz" }, { status: 403 });
    await (await getRuntimeEnv()).BUCKET.delete(String(row.object_key));
    await db.prepare("DELETE FROM app_attachments WHERE id=?").bind(id).run();
    await audit(actor, "file.deleted", "attachment", id, { taskId: Number(row.task_id), fileName: String(row.file_name) });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
