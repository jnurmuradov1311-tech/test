export type IjroRuntimeEnv = {
  DB: D1Database;
  BUCKET: R2Bucket;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_BOT_USERNAME?: string;
  REMINDER_JOB_SECRET?: string;
  SITE_BASE_URL?: string;
  APP_TIMEZONE?: string;
};

export async function getRuntimeEnv() {
  const { env } = await import("cloudflare:workers");
  return env as unknown as IjroRuntimeEnv;
}

export async function getD1() {
  return (await getRuntimeEnv()).DB;
}
