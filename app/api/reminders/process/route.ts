import { getRuntimeEnv } from "../../../../db";
import { apiError, assertSameOrigin, requireActor, requirePermission } from "../../../../lib/auth";
import { processNotificationJobs } from "../../../../lib/telegram";

function safeEqual(a: string, b: string) {
  const aa = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let index = 0; index < aa.length; index += 1) diff |= aa[index] ^ bb[index];
  return diff === 0;
}

export async function POST(request: Request) {
  try {
    const { REMINDER_JOB_SECRET } = await getRuntimeEnv();
    const authorization = request.headers.get("authorization") ?? "";
    const secretAuthorized = Boolean(REMINDER_JOB_SECRET && authorization.startsWith("Bearer ") && safeEqual(authorization.slice(7), REMINDER_JOB_SECRET));
    if (!secretAuthorized) {
      assertSameOrigin(request);
      const actor = await requireActor();
      requirePermission(actor, "canConfigure");
    }
    return Response.json({ ok: true, ...(await processNotificationJobs(50)) });
  } catch (error) {
    return apiError(error);
  }
}
