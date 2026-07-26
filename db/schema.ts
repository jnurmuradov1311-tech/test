import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const departments = sqliteTable("departments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  parentId: integer("parent_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const employees = sqliteTable("employees", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email"),
  role: text("role").notNull(),
  departmentId: integer("department_id"),
  managerId: integer("manager_id"),
  telegramChatId: text("telegram_chat_id"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  assigneesJson: text("assignees_json").notNull().default("[]"),
  deadline: text("deadline").notNull(),
  deadlineIso: text("deadline_iso"),
  priority: text("priority").notNull().default("O‘rta"),
  status: text("status").notNull().default("Jarayonda"),
  progress: integer("progress").notNull().default(0),
  recurring: integer("recurring", { mode: "boolean" }).notNull().default(false),
  recurrence: text("recurrence"),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  createdBy: text("created_by"),
  notifyTelegram: integer("notify_telegram", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const meetings = sqliteTable("meetings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  meetingDate: text("meeting_date").notNull(),
  meetingTime: text("meeting_time").notNull(),
  place: text("place").notNull(),
  format: text("format").notNull().default("Oflayn"),
  participantsJson: text("participants_json").notNull().default("[]"),
  reminder: text("reminder").notNull().default("30 daqiqa oldin"),
  notifyTelegram: integer("notify_telegram", { mode: "boolean" }).notNull().default(true),
  createdBy: text("created_by"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const attachments = sqliteTable("attachments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull(),
  objectKey: text("object_key").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type"),
  size: integer("size").notNull().default(0),
  uploadedBy: text("uploaded_by"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const reminderLogs = sqliteTable("reminder_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  reminderKey: text("reminder_key").notNull(),
  channel: text("channel").notNull().default("telegram"),
  status: text("status").notNull(),
  detail: text("detail"),
  sentAt: text("sent_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

// Production application tables. The original un-prefixed tables are kept so
// existing deployments can migrate without destroying demonstration data.
export const appRoles = sqliteTable("app_roles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  level: integer("level").notNull().default(100),
  permissionsJson: text("permissions_json").notNull().default("{}"),
  isSystem: integer("is_system", { mode: "boolean" }).notNull().default(false),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("app_roles_code_unique").on(table.code)]);

export const appDepartments = sqliteTable("app_departments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  parentId: integer("parent_id"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("app_departments_name_unique").on(table.name)]);

export const appEmployees = sqliteTable("app_employees", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  fullName: text("full_name").notNull(),
  email: text("email").notNull(),
  position: text("position").notNull().default(""),
  roleId: integer("role_id").notNull(),
  departmentId: integer("department_id"),
  managerId: integer("manager_id"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdByEmployeeId: integer("created_by_employee_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("app_employees_email_unique").on(table.email),
  index("app_employees_department_idx").on(table.departmentId),
  index("app_employees_manager_idx").on(table.managerId),
]);

export const appTasks = sqliteTable("app_tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  deadlineIso: text("deadline_iso"),
  priority: text("priority").notNull().default("O‘rta"),
  status: text("status").notNull().default("Jarayonda"),
  progress: integer("progress").notNull().default(0),
  recurring: integer("recurring", { mode: "boolean" }).notNull().default(false),
  recurrence: text("recurrence"),
  notifyTelegram: integer("notify_telegram", { mode: "boolean" }).notNull().default(true),
  createdByEmployeeId: integer("created_by_employee_id").notNull(),
  recurrenceParentTaskId: integer("recurrence_parent_task_id"),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("app_tasks_creator_idx").on(table.createdByEmployeeId),
  index("app_tasks_deadline_idx").on(table.deadlineIso),
  uniqueIndex("app_tasks_recurrence_parent_unique").on(table.recurrenceParentTaskId),
]);

export const appTaskAssignments = sqliteTable("app_task_assignments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull(),
  employeeId: integer("employee_id").notNull(),
  assignedByEmployeeId: integer("assigned_by_employee_id").notNull(),
  parentAssignmentId: integer("parent_assignment_id"),
  assignmentStatus: text("assignment_status").notNull().default("Faol"),
  progress: integer("progress").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("app_task_assignment_unique").on(table.taskId, table.employeeId),
  index("app_task_assignment_employee_idx").on(table.employeeId),
]);

export const appTaskRoutes = sqliteTable("app_task_routes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull(),
  fromEmployeeId: integer("from_employee_id"),
  toEmployeeId: integer("to_employee_id").notNull(),
  parentRouteId: integer("parent_route_id"),
  action: text("action").notNull().default("Topshiriq berildi"),
  note: text("note").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("app_task_routes_task_idx").on(table.taskId)]);

export const appTaskPins = sqliteTable("app_task_pins", {
  taskId: integer("task_id").notNull(),
  employeeId: integer("employee_id").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("app_task_pins_unique").on(table.taskId, table.employeeId)]);

export const appMeetings = sqliteTable("app_meetings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at"),
  timezone: text("timezone").notNull().default("Asia/Tashkent"),
  place: text("place").notNull(),
  format: text("format").notNull().default("Oflayn"),
  reminderMinutes: integer("reminder_minutes").notNull().default(30),
  notifyTelegram: integer("notify_telegram", { mode: "boolean" }).notNull().default(true),
  createdByEmployeeId: integer("created_by_employee_id").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("app_meetings_starts_idx").on(table.startsAt)]);

export const appMeetingParticipants = sqliteTable("app_meeting_participants", {
  meetingId: integer("meeting_id").notNull(),
  employeeId: integer("employee_id").notNull(),
  responseStatus: text("response_status").notNull().default("Kutilmoqda"),
}, (table) => [uniqueIndex("app_meeting_participant_unique").on(table.meetingId, table.employeeId)]);

export const appAttachments = sqliteTable("app_attachments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull(),
  objectKey: text("object_key").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type"),
  size: integer("size").notNull().default(0),
  uploadedByEmployeeId: integer("uploaded_by_employee_id").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("app_attachments_object_key_unique").on(table.objectKey),
  index("app_attachments_task_idx").on(table.taskId),
]);

export const appTelegramAccounts = sqliteTable("app_telegram_accounts", {
  employeeId: integer("employee_id").primaryKey(),
  telegramUserId: text("telegram_user_id").notNull(),
  chatId: text("chat_id").notNull(),
  username: text("username"),
  notificationsEnabled: integer("notifications_enabled", { mode: "boolean" }).notNull().default(true),
  linkedAt: text("linked_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  lastSeenAt: text("last_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  blockedAt: text("blocked_at"),
}, (table) => [
  uniqueIndex("app_telegram_user_unique").on(table.telegramUserId),
  uniqueIndex("app_telegram_chat_unique").on(table.chatId),
]);

export const appTelegramLinkTokens = sqliteTable("app_telegram_link_tokens", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tokenHash: text("token_hash").notNull(),
  employeeId: integer("employee_id").notNull(),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdByEmployeeId: integer("created_by_employee_id").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("app_telegram_link_token_unique").on(table.tokenHash)]);

export const appTelegramUpdates = sqliteTable("app_telegram_updates", {
  updateId: integer("update_id").primaryKey(),
  status: text("status").notNull(),
  detail: text("detail"),
  receivedAt: text("received_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  processedAt: text("processed_at"),
});

export const appNotificationJobs = sqliteTable("app_notification_jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: integer("entity_id").notNull(),
  recipientEmployeeId: integer("recipient_employee_id").notNull(),
  scheduledAt: text("scheduled_at").notNull(),
  nextAttemptAt: text("next_attempt_at").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  idempotencyKey: text("idempotency_key").notNull(),
  payloadJson: text("payload_json").notNull(),
  telegramMessageId: text("telegram_message_id"),
  lastError: text("last_error"),
  sentAt: text("sent_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("app_notification_jobs_dedupe").on(table.idempotencyKey),
  index("app_notification_jobs_due_idx").on(table.status, table.nextAttemptAt),
]);

export const appAuditLogs = sqliteTable("app_audit_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorEmployeeId: integer("actor_employee_id"),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: integer("entity_id"),
  detailJson: text("detail_json").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("app_audit_logs_created_idx").on(table.createdAt)]);
