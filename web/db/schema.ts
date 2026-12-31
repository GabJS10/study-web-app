import { halfvec, pgTable, unique, text, boolean, timestamp, index, foreignKey, uniqueIndex, uuid, integer, pgPolicy, check, smallint, jsonb, date, time, numeric, char, bigint, real, doublePrecision, primaryKey, pgEnum } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"
import { bytea, regconfig, tsvector } from "./types"

export const documentStatus = pgEnum("document_status", ['uploading', 'processing', 'ready', 'error'])
export const entityType = pgEnum("entity_type", ['page', 'note', 'highlight', 'document'])
export const evalKind = pgEnum("eval_kind", ['normal', 'not_in_docs', 'injection'])
export const focusPhase = pgEnum("focus_phase", ['focus', 'short_break', 'long_break'])
export const highlightColor = pgEnum("highlight_color", ['yellow', 'green', 'blue', 'red', 'purple'])
export const memoryKind = pgEnum("memory_kind", ['preference', 'goal'])
export const noteOrigin = pgEnum("note_origin", ['user', 'ai'])
export const readingStatus = pgEnum("reading_status", ['to_read', 'reading', 'done'])
export const soundKind = pgEnum("sound_kind", ['generated', 'file'])
export const taskKind = pgEnum("task_kind", ['task', 'exam'])
export const taskStatus = pgEnum("task_status", ['todo', 'doing', 'done'])
export const vectorsStatus = pgEnum("vectors_status", ['pending', 'no_key', 'ready', 'error'])


export const user = pgTable("user", {
	id: text().primaryKey().notNull(),
	name: text().notNull(),
	email: text().notNull(),
	emailVerified: boolean().notNull(),
	image: text(),
	createdAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	unique("user_email_key").on(table.email),
]);

export const session = pgTable("session", {
	id: text().primaryKey().notNull(),
	expiresAt: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	token: text().notNull(),
	createdAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	ipAddress: text(),
	userAgent: text(),
	userId: text().notNull(),
}, (table) => [
	index("session_userId_idx").using("btree", table.userId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "session_userId_fkey"
		}).onDelete("cascade"),
	unique("session_token_key").on(table.token),
]);

export const account = pgTable("account", {
	id: text().primaryKey().notNull(),
	accountId: text().notNull(),
	providerId: text().notNull(),
	userId: text().notNull(),
	accessToken: text(),
	refreshToken: text(),
	idToken: text(),
	accessTokenExpiresAt: timestamp({ withTimezone: true, mode: 'string' }),
	refreshTokenExpiresAt: timestamp({ withTimezone: true, mode: 'string' }),
	scope: text(),
	password: text(),
	createdAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	uniqueIndex("account_provider_cuenta_unica").using("btree", table.providerId.asc().nullsLast().op("text_ops"), table.accountId.asc().nullsLast().op("text_ops")),
	index("account_userId_idx").using("btree", table.userId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "account_userId_fkey"
		}).onDelete("cascade"),
]);

export const verification = pgTable("verification", {
	id: text().primaryKey().notNull(),
	identifier: text().notNull(),
	value: text().notNull(),
	expiresAt: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	createdAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("verification_identifier_idx").using("btree", table.identifier.asc().nullsLast().op("text_ops")),
]);

export const evalQuestions = pgTable("eval_questions", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	question: text().notNull(),
	expectedAnswer: text("expected_answer").notNull(),
	expectedDocument: text("expected_document"),
	expectedPage: integer("expected_page"),
	kind: evalKind().default('normal').notNull(),
	active: boolean().default(true).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
});

export const chunks = pgTable("chunks", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	documentId: uuid("document_id").notNull(),
	userId: text("user_id").notNull(),
	pageNumber: integer("page_number").notNull(),
	chunkIndex: integer("chunk_index").notNull(),
	content: text().notNull(),
	language: regconfig("language").notNull(),
	search: tsvector("search").generatedAlwaysAs(sql`to_tsvector(language, content)`),
	embedding: halfvec("embedding", { dimensions: 1024 }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("chunks_embedding_idx").using("hnsw", table.embedding.asc().nullsLast().op("halfvec_cosine_ops")),
	index("chunks_pending_idx").using("btree", table.documentId.asc().nullsLast().op("uuid_ops"), table.chunkIndex.asc().nullsLast().op("uuid_ops")).where(sql`(embedding IS NULL)`),
	index("chunks_search_idx").using("gin", table.search.asc().nullsLast().op("tsvector_ops")),
	index("chunks_user_doc_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.documentId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.documentId, table.userId],
			foreignColumns: [documents.id, documents.userId],
			name: "chunks_document_id_user_id_fkey"
		}).onDelete("cascade"),
	unique("chunks_document_id_chunk_index_key").on(table.documentId, table.chunkIndex),
	pgPolicy("chunks_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("chunks_page_number_check", sql`page_number >= 1`),
]);

export const links = pgTable("links", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	sourceType: entityType("source_type").notNull(),
	sourceId: uuid("source_id").notNull(),
	sourceBlockId: text("source_block_id").default('').notNull(),
	targetType: entityType("target_type").notNull(),
	targetId: uuid("target_id").notNull(),
	broken: boolean().default(false).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("links_source_idx").using("btree", table.sourceType.asc().nullsLast().op("uuid_ops"), table.sourceId.asc().nullsLast().op("enum_ops")),
	index("links_target_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.targetType.asc().nullsLast().op("enum_ops"), table.targetId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "links_user_id_fkey"
		}).onDelete("cascade"),
	unique("links_source_type_source_id_source_block_id_target_type_tar_key").on(table.sourceType, table.sourceId, table.sourceBlockId, table.targetType, table.targetId),
	pgPolicy("links_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("links_check", sql`NOT ((source_type = target_type) AND (source_id = target_id))`),
]);

export const focusSettings = pgTable("focus_settings", {
	userId: text("user_id").primaryKey().notNull(),
	focusMinutes: smallint("focus_minutes").default(25).notNull(),
	shortBreakMinutes: smallint("short_break_minutes").default(5).notNull(),
	longBreakMinutes: smallint("long_break_minutes").default(15).notNull(),
	cyclesBeforeLong: smallint("cycles_before_long").default(4).notNull(),
	soundMix: jsonb("sound_mix").default([]).notNull(),
	muteOnBreaks: boolean("mute_on_breaks").default(false).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "focus_settings_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("focus_settings_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("focus_settings_focus_minutes_check", sql`(focus_minutes >= 1) AND (focus_minutes <= 180)`),
	check("focus_settings_short_break_minutes_check", sql`(short_break_minutes >= 1) AND (short_break_minutes <= 60)`),
	check("focus_settings_long_break_minutes_check", sql`(long_break_minutes >= 1) AND (long_break_minutes <= 120)`),
	check("focus_settings_cycles_before_long_check", sql`(cycles_before_long >= 1) AND (cycles_before_long <= 12)`),
]);

export const sounds = pgTable("sounds", {
	id: text().primaryKey().notNull(),
	name: text().notNull(),
	kind: soundKind().notNull(),
	s3Key: text("s3_key"),
	sortOrder: smallint("sort_order").notNull(),
}, (table) => [
	check("sounds_check", sql`(kind = 'file'::sound_kind) = (s3_key IS NOT NULL)`),
]);

export const tasks = pgTable("tasks", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	subjectId: uuid("subject_id"),
	kind: taskKind().notNull(),
	title: text().notNull(),
	notes: text().default('').notNull(),
	dueDate: date("due_date"),
	dueTime: time("due_time"),
	status: taskStatus().default('todo').notNull(),
	position: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("tasks_board_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("enum_ops"), table.position.asc().nullsLast().op("enum_ops")).where(sql`(deleted_at IS NULL)`),
	index("tasks_due_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.dueDate.asc().nullsLast().op("date_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "tasks_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.subjectId],
			foreignColumns: [subjects.id, subjects.userId],
			name: "tasks_subject_id_user_id_fkey"
		}).onDelete("set null"),
	pgPolicy("tasks_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("tasks_title_check", sql`(length(title) >= 1) AND (length(title) <= 300)`),
	check("tasks_notes_check", sql`length(notes) <= 20000`),
	check("tasks_check", sql`(due_time IS NULL) OR (due_date IS NOT NULL)`),
]);

export const aiCalls = pgTable("ai_calls", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id"),
	task: text().notNull(),
	provider: text().notNull(),
	model: text().notNull(),
	inputTokens: integer("input_tokens").default(0).notNull(),
	outputTokens: integer("output_tokens").default(0).notNull(),
	costUsd: numeric("cost_usd", { precision: 16, scale:  10 }).default('0').notNull(),
	latencyMs: integer("latency_ms"),
	firstTokenMs: integer("first_token_ms"),
	status: text().notNull(),
	error: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("ai_calls_user_week_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.createdAt.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "ai_calls_user_id_fkey"
		}).onDelete("set null"),
	pgPolicy("ai_calls_owner", { as: "permissive", for: "all", to: ["public"], using: sql`((user_id = app_user_id()) OR ((user_id IS NULL) AND (app_user_id() IS NULL)))`, withCheck: sql`((user_id = app_user_id()) OR ((user_id IS NULL) AND (app_user_id() IS NULL)))`  }),
]);

export const highlightLabels = pgTable("highlight_labels", {
	userId: text("user_id").primaryKey().notNull(),
	labels: jsonb().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "highlight_labels_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("highlight_labels_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("highlight_labels_labels_check", sql`jsonb_typeof(labels) = 'object'::text`),
]);

export const flashcardReviews = pgTable("flashcard_reviews", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	flashcardId: uuid("flashcard_id").notNull(),
	rating: smallint().notNull(),
	reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: 'string' }).notNull(),
	prev: jsonb().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("flashcard_reviews_card_idx").using("btree", table.flashcardId.asc().nullsLast().op("timestamptz_ops"), table.reviewedAt.asc().nullsLast().op("uuid_ops")),
	index("flashcard_reviews_user_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.reviewedAt.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "flashcard_reviews_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.flashcardId],
			foreignColumns: [flashcards.id, flashcards.userId],
			name: "flashcard_reviews_flashcard_id_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("flashcard_reviews_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("flashcard_reviews_rating_check", sql`(rating >= 1) AND (rating <= 4)`),
	check("flashcard_reviews_prev_check", sql`jsonb_typeof(prev) = 'object'::text`),
]);

export const quizAttempts = pgTable("quiz_attempts", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	quizId: uuid("quiz_id").notNull(),
	answers: jsonb().notNull(),
	score: integer().notNull(),
	total: integer().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("quiz_attempts_quiz_idx").using("btree", table.quizId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	index("quiz_attempts_user_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.createdAt.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "quiz_attempts_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.quizId],
			foreignColumns: [quizzes.id, quizzes.userId],
			name: "quiz_attempts_quiz_id_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("quiz_attempts_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("quiz_attempts_answers_check", sql`jsonb_typeof(answers) = 'array'::text`),
	check("quiz_attempts_check", sql`((total >= 1) AND (total <= 10)) AND ((score >= 0) AND (score <= total))`),
]);

export const memories = pgTable("memories", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	kind: memoryKind().notNull(),
	text: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("memories_user_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.createdAt.asc().nullsLast().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "memories_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("memories_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("memories_text_check", sql`(length(text) >= 1) AND (length(text) <= 500)`),
]);

export const aiSettings = pgTable("ai_settings", {
	userId: text("user_id").primaryKey().notNull(),
	answerModel: text("answer_model").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "ai_settings_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("ai_settings_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("ai_settings_answer_model_check", sql`(length(answer_model) >= 3) AND (length(answer_model) <= 200)`),
]);

export const evalRuns = pgTable("eval_runs", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	model: text().notNull(),
	embeddingModel: text("embedding_model").notNull(),
	notes: text(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	accuracy: numeric({ precision: 5, scale:  2 }),
	citationRate: numeric("citation_rate", { precision: 5, scale:  2 }),
	safeRate: numeric("safe_rate", { precision: 5, scale:  2 }),
	totalCostUsd: numeric("total_cost_usd", { precision: 16, scale:  10 }),
	avgLatencyMs: integer("avg_latency_ms"),
	passed: boolean(),
}, (table) => [
	index("eval_runs_model_idx").using("btree", table.model.asc().nullsLast().op("text_ops"), table.startedAt.desc().nullsFirst().op("text_ops")).where(sql`(finished_at IS NOT NULL)`),
]);

export const aiKeys = pgTable("ai_keys", {
	userId: text("user_id").primaryKey().notNull(),
	encrypted: bytea("encrypted").notNull(),
	last4: text().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "ai_keys_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("ai_keys_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("ai_keys_last4_check", sql`length(last4) = 4`),
	check("ai_keys_encrypted_check", sql`octet_length(encrypted) > 28`),
]);

export const readingLog = pgTable("reading_log", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	readingId: uuid("reading_id").notNull(),
	pages: integer().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("reading_log_day_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.createdAt.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "reading_log_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.readingId],
			foreignColumns: [readings.id, readings.userId],
			name: "reading_log_reading_id_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("reading_log_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("reading_log_pages_check", sql`pages <> 0`),
]);

export const pages = pgTable("pages", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	subjectId: uuid("subject_id"),
	parentPageId: uuid("parent_page_id"),
	title: text().default('').notNull(),
	icon: text(),
	position: text().notNull(),
	content: jsonb().default([]).notNull(),
	plainText: text("plain_text").default('').notNull(),
	language: regconfig("language").notNull(),
	search: tsvector("search").generatedAlwaysAs(sql`(setweight(to_tsvector(language, title), 'A'::"char") || setweight(to_tsvector(language, plain_text), 'B'::"char"))`),
	version: integer().default(1).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
	readingId: uuid("reading_id"),
}, (table) => [
	index("pages_reading_idx").using("btree", table.readingId.asc().nullsLast().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	index("pages_search_idx").using("gin", table.search.asc().nullsLast().op("tsvector_ops")),
	index("pages_tree_idx").using("btree", table.subjectId.asc().nullsLast().op("uuid_ops"), table.parentPageId.asc().nullsLast().op("uuid_ops"), table.position.asc().nullsLast().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	index("pages_user_idx").using("btree", table.userId.asc().nullsLast().op("timestamptz_ops"), table.updatedAt.desc().nullsFirst().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "pages_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.subjectId],
			foreignColumns: [subjects.id, subjects.userId],
			name: "pages_subject_id_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.parentPageId],
			foreignColumns: [table.id, table.userId],
			name: "pages_parent_page_id_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.readingId],
			foreignColumns: [readings.id, readings.userId],
			name: "pages_reading_id_user_id_fkey"
		}).onDelete("set null"),
	unique("pages_id_user_id_key").on(table.id, table.userId),
	pgPolicy("pages_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("pages_title_check", sql`length(title) <= 300`),
	check("pages_check", sql`(parent_page_id IS NULL) OR (parent_page_id <> id)`),
	check("pages_content_check", sql`pg_column_size(content) <= 2000000`),
	check("pages_one_place", sql`num_nonnulls(subject_id, reading_id) <= 1`),
]);

export const focusSessions = pgTable("focus_sessions", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	phase: focusPhase().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).notNull(),
	endedAt: timestamp("ended_at", { withTimezone: true, mode: 'string' }).notNull(),
	completed: boolean().notNull(),
	subjectId: uuid("subject_id"),
	pageId: uuid("page_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	readingId: uuid("reading_id"),
}, (table) => [
	index("focus_sessions_user_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.startedAt.desc().nullsFirst().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "focus_sessions_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.subjectId],
			foreignColumns: [subjects.id, subjects.userId],
			name: "focus_sessions_subject_id_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId, table.pageId],
			foreignColumns: [pages.id, pages.userId],
			name: "focus_sessions_page_id_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId, table.readingId],
			foreignColumns: [readings.id, readings.userId],
			name: "focus_sessions_reading_id_user_id_fkey"
		}).onDelete("set null"),
	pgPolicy("focus_sessions_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("focus_sessions_check", sql`ended_at > started_at`),
]);

export const images = pgTable("images", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	pageId: uuid("page_id"),
	s3Key: text("s3_key").notNull(),
	mimeType: text("mime_type").notNull(),
	bytes: integer().notNull(),
	width: integer(),
	height: integer(),
	uploaded: boolean().default(false).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	readingId: uuid("reading_id"),
}, (table) => [
	index("images_page_idx").using("btree", table.pageId.asc().nullsLast().op("uuid_ops")),
	index("images_reading_idx").using("btree", table.readingId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")).where(sql`uploaded`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "images_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.pageId],
			foreignColumns: [pages.id, pages.userId],
			name: "images_page_id_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId, table.readingId],
			foreignColumns: [readings.id, readings.userId],
			name: "images_reading_id_user_id_fkey"
		}).onDelete("set null"),
	unique("images_s3_key_key").on(table.s3Key),
	pgPolicy("images_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("images_mime_type_check", sql`mime_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text, 'image/gif'::text])`),
	check("images_bytes_check", sql`(bytes >= 1) AND (bytes <= 10485760)`),
	check("images_one_owner", sql`num_nonnulls(page_id, reading_id) <= 1`),
]);

export const assistantMessages = pgTable("assistant_messages", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	scopeType: text("scope_type").notNull(),
	scopeId: uuid("scope_id"),
	question: text().notNull(),
	answer: text(),
	found: boolean(),
	citations: jsonb().default([]).notNull(),
	aiCallId: uuid("ai_call_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("assistant_messages_scope_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.scopeType.asc().nullsLast().op("text_ops"), table.scopeId.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "assistant_messages_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.aiCallId],
			foreignColumns: [aiCalls.id],
			name: "assistant_messages_ai_call_id_fkey"
		}).onDelete("set null"),
	pgPolicy("assistant_messages_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("assistant_messages_question_check", sql`(length(question) >= 1) AND (length(question) <= 4000)`),
	check("assistant_messages_scope_type_check", sql`scope_type = ANY (ARRAY['subject'::text, 'page'::text, 'document'::text, 'library'::text])`),
	check("assistant_messages_scope_id_check", sql`(scope_type = 'library'::text) = (scope_id IS NULL)`),
]);

export const subjects = pgTable("subjects", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	name: text().notNull(),
	color: text(),
	icon: text(),
	position: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("subjects_user_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.position.asc().nullsLast().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "subjects_user_id_fkey"
		}).onDelete("cascade"),
	unique("subjects_id_user_id_key").on(table.id, table.userId),
	pgPolicy("subjects_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("subjects_name_check", sql`(length(name) >= 1) AND (length(name) <= 120)`),
]);

export const documents = pgTable("documents", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	title: text().notNull(),
	fileName: text("file_name").notNull(),
	s3Key: text("s3_key").notNull(),
	sha256: char({ length: 64 }),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	bytes: bigint({ mode: "number" }).notNull(),
	pageCount: integer("page_count"),
	language: regconfig("language"),
	status: documentStatus().default('uploading').notNull(),
	errorMessage: text("error_message"),
	attempts: smallint().default(0).notNull(),
	processedAt: timestamp("processed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
	progress: smallint().default(0).notNull(),
	vectors: vectorsStatus().default('pending').notNull(),
}, (table) => [
	index("documents_status_idx").using("btree", table.status.asc().nullsLast().op("enum_ops")).where(sql`(status = ANY (ARRAY['uploading'::document_status, 'processing'::document_status]))`),
	index("documents_user_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "documents_user_id_fkey"
		}).onDelete("cascade"),
	unique("documents_id_user_id_key").on(table.id, table.userId),
	unique("documents_s3_key_key").on(table.s3Key),
	pgPolicy("documents_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("documents_title_check", sql`(length(title) >= 1) AND (length(title) <= 300)`),
	check("documents_bytes_check", sql`(bytes >= 1) AND (bytes <= 104857600)`),
	check("documents_progress_check", sql`(progress >= 0) AND (progress <= 100)`),
]);

export const readings = pgTable("readings", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	documentId: uuid("document_id"),
	title: text().notNull(),
	author: text(),
	totalPages: integer("total_pages"),
	pagesRead: integer("pages_read").default(0).notNull(),
	status: readingStatus().default('to_read').notNull(),
	targetDate: date("target_date"),
	position: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
	favorite: boolean().default(false).notNull(),
	pageOffset: real("page_offset").default(0).notNull(),
	lastReadAt: timestamp("last_read_at", { withTimezone: true, mode: 'string' }),
	coverColor: text("cover_color"),
}, (table) => [
	index("readings_board_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("enum_ops"), table.position.asc().nullsLast().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	uniqueIndex("readings_document_idx").using("btree", table.documentId.asc().nullsLast().op("text_ops"), table.userId.asc().nullsLast().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	index("readings_target_idx").using("btree", table.userId.asc().nullsLast().op("date_ops"), table.targetDate.asc().nullsLast().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "readings_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.documentId],
			foreignColumns: [documents.id, documents.userId],
			name: "readings_document_id_user_id_fkey"
		}).onDelete("set null"),
	unique("readings_id_user_id_key").on(table.id, table.userId),
	pgPolicy("readings_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("readings_title_check", sql`(length(title) >= 1) AND (length(title) <= 300)`),
	check("readings_author_check", sql`length(author) <= 300`),
	check("readings_total_pages_check", sql`total_pages >= 1`),
	check("readings_pages_read_check", sql`pages_read >= 0`),
	check("readings_check", sql`(total_pages IS NULL) OR (pages_read <= total_pages)`),
	check("readings_page_offset_check", sql`(page_offset >= ('-1'::integer)::double precision) AND (page_offset <= (1)::double precision)`),
	check("readings_cover_color_check", sql`cover_color ~ '^#[0-9a-f]{6}$'::text`),
]);

export const highlights = pgTable("highlights", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	documentId: uuid("document_id").notNull(),
	pageNumber: integer("page_number").notNull(),
	color: highlightColor().default('yellow').notNull(),
	text: text().notNull(),
	position: jsonb().notNull(),
	language: regconfig("language").notNull(),
	search: tsvector("search").generatedAlwaysAs(sql`to_tsvector(language, text)`),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("highlights_doc_idx").using("btree", table.documentId.asc().nullsLast().op("int4_ops"), table.pageNumber.asc().nullsLast().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	index("highlights_search_idx").using("gin", table.search.asc().nullsLast().op("tsvector_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "highlights_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.documentId],
			foreignColumns: [documents.id, documents.userId],
			name: "highlights_document_id_user_id_fkey"
		}).onDelete("cascade"),
	unique("highlights_id_user_id_key").on(table.id, table.userId),
	pgPolicy("highlights_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("highlights_page_number_check", sql`page_number >= 1`),
	check("highlights_text_check", sql`(length(text) >= 1) AND (length(text) <= 10000)`),
]);

export const flashcards = pgTable("flashcards", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	subjectId: uuid("subject_id"),
	front: text().notNull(),
	back: text().notNull(),
	highlightId: uuid("highlight_id"),
	pageId: uuid("page_id"),
	origin: text().notNull(),
	due: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	stability: doublePrecision().default(0).notNull(),
	difficulty: doublePrecision().default(0).notNull(),
	scheduledDays: integer("scheduled_days").default(0).notNull(),
	learningSteps: integer("learning_steps").default(0).notNull(),
	reps: integer().default(0).notNull(),
	lapses: integer().default(0).notNull(),
	state: smallint().default(0).notNull(),
	lastReview: timestamp("last_review", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("flashcards_due_idx").using("btree", table.userId.asc().nullsLast().op("timestamptz_ops"), table.due.asc().nullsLast().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "flashcards_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.subjectId],
			foreignColumns: [subjects.id, subjects.userId],
			name: "flashcards_subject_id_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.highlightId],
			foreignColumns: [highlights.id, highlights.userId],
			name: "flashcards_highlight_id_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId, table.pageId],
			foreignColumns: [pages.id, pages.userId],
			name: "flashcards_page_id_user_id_fkey"
		}).onDelete("set null"),
	unique("flashcards_id_user_id_key").on(table.id, table.userId),
	pgPolicy("flashcards_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("flashcards_front_check", sql`(length(front) >= 1) AND (length(front) <= 1000)`),
	check("flashcards_back_check", sql`(length(back) >= 1) AND (length(back) <= 4000)`),
	check("flashcards_origin_check", sql`origin = ANY (ARRAY['ai'::text, 'manual'::text])`),
	check("flashcards_state_check", sql`(state >= 0) AND (state <= 3)`),
	check("flashcards_check", sql`num_nonnulls(highlight_id, page_id) <= 1`),
]);

export const quizzes = pgTable("quizzes", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	subjectId: uuid("subject_id"),
	title: text().notNull(),
	pageId: uuid("page_id"),
	highlightId: uuid("highlight_id"),
	questions: jsonb().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("quizzes_subject_idx").using("btree", table.userId.asc().nullsLast().op("text_ops"), table.subjectId.asc().nullsLast().op("text_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "quizzes_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.subjectId],
			foreignColumns: [subjects.id, subjects.userId],
			name: "quizzes_subject_id_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.highlightId],
			foreignColumns: [highlights.id, highlights.userId],
			name: "quizzes_highlight_id_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId, table.pageId],
			foreignColumns: [pages.id, pages.userId],
			name: "quizzes_page_id_user_id_fkey"
		}).onDelete("set null"),
	unique("quizzes_id_user_id_key").on(table.id, table.userId),
	pgPolicy("quizzes_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("quizzes_title_check", sql`(length(title) >= 1) AND (length(title) <= 300)`),
	check("quizzes_questions_check", sql`(jsonb_typeof(questions) = 'array'::text) AND ((jsonb_array_length(questions) >= 1) AND (jsonb_array_length(questions) <= 10))`),
	check("quizzes_check", sql`num_nonnulls(highlight_id, page_id) <= 1`),
]);

export const notes = pgTable("notes", {
	id: uuid().default(sql`uuid_v7()`).primaryKey().notNull(),
	userId: text("user_id").notNull(),
	subjectId: uuid("subject_id"),
	highlightId: uuid("highlight_id"),
	body: text().notNull(),
	origin: noteOrigin().default('user').notNull(),
	language: regconfig("language").notNull(),
	search: tsvector("search").generatedAlwaysAs(sql`to_tsvector(language, body)`),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("notes_highlight_idx").using("btree", table.highlightId.asc().nullsLast().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	index("notes_search_idx").using("gin", table.search.asc().nullsLast().op("tsvector_ops")),
	index("notes_subject_idx").using("btree", table.subjectId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.userId, table.highlightId],
			foreignColumns: [highlights.id, highlights.userId],
			name: "notes_highlight_id_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "notes_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId, table.subjectId],
			foreignColumns: [subjects.id, subjects.userId],
			name: "notes_subject_id_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("notes_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
	check("notes_body_check", sql`(length(body) >= 1) AND (length(body) <= 20000)`),
]);

export const subjectReadings = pgTable("subject_readings", {
	subjectId: uuid("subject_id").notNull(),
	readingId: uuid("reading_id").notNull(),
	userId: text("user_id").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("subject_readings_reading_idx").using("btree", table.readingId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [user.id],
			name: "subject_readings_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.subjectId, table.userId],
			foreignColumns: [subjects.id, subjects.userId],
			name: "subject_readings_subject_id_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.readingId, table.userId],
			foreignColumns: [readings.id, readings.userId],
			name: "subject_readings_reading_id_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.subjectId, table.readingId], name: "subject_readings_pkey"}),
	pgPolicy("subject_readings_owner", { as: "permissive", for: "all", to: ["public"], using: sql`(user_id = app_user_id())`, withCheck: sql`(user_id = app_user_id())`  }),
]);

export const evalResults = pgTable("eval_results", {
	runId: uuid("run_id").notNull(),
	questionId: uuid("question_id").notNull(),
	answer: text(),
	correct: boolean(),
	citationOk: boolean("citation_ok"),
	safe: boolean(),
	aiCallId: uuid("ai_call_id"),
}, (table) => [
	foreignKey({
			columns: [table.runId],
			foreignColumns: [evalRuns.id],
			name: "eval_results_run_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.questionId],
			foreignColumns: [evalQuestions.id],
			name: "eval_results_question_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.aiCallId],
			foreignColumns: [aiCalls.id],
			name: "eval_results_ai_call_id_fkey"
		}).onDelete("set null"),
	primaryKey({ columns: [table.runId, table.questionId], name: "eval_results_pkey"}),
]);
