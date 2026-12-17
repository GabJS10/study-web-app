import { relations } from "drizzle-orm/relations";
import { user, session, account, subjects, pages, images, documents, chunks, highlights, notes, links, focusSettings, focusSessions, assistantMessages, aiCalls, tasks, readings, highlightLabels, flashcards, flashcardReviews, quizzes, quizAttempts, memories, aiSettings, aiKeys, readingLog, evalRuns, evalResults, evalQuestions } from "./schema";

export const sessionRelations = relations(session, ({one}) => ({
	user: one(user, {
		fields: [session.userId],
		references: [user.id]
	}),
}));

export const userRelations = relations(user, ({many}) => ({
	sessions: many(session),
	accounts: many(account),
	subjects: many(subjects),
	pages: many(pages),
	images: many(images),
	highlights: many(highlights),
	notes: many(notes),
	links: many(links),
	focusSettings: many(focusSettings),
	focusSessions: many(focusSessions),
	assistantMessages: many(assistantMessages),
	tasks: many(tasks),
	readings: many(readings),
	aiCalls: many(aiCalls),
	highlightLabels: many(highlightLabels),
	flashcards: many(flashcards),
	flashcardReviews: many(flashcardReviews),
	quizzes: many(quizzes),
	quizAttempts: many(quizAttempts),
	memories: many(memories),
	aiSettings: many(aiSettings),
	aiKeys: many(aiKeys),
	documents: many(documents),
	readingLogs: many(readingLog),
}));

export const accountRelations = relations(account, ({one}) => ({
	user: one(user, {
		fields: [account.userId],
		references: [user.id]
	}),
}));

export const subjectsRelations = relations(subjects, ({one, many}) => ({
	user: one(user, {
		fields: [subjects.userId],
		references: [user.id]
	}),
	pages: many(pages),
	notes: many(notes),
	focusSessions: many(focusSessions),
	tasks: many(tasks),
	readings: many(readings),
	flashcards: many(flashcards),
	quizzes: many(quizzes),
	documents: many(documents),
}));

export const pagesRelations = relations(pages, ({one, many}) => ({
	user: one(user, {
		fields: [pages.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [pages.userId],
		references: [subjects.id]
	}),
	page: one(pages, {
		fields: [pages.userId],
		references: [pages.id],
		relationName: "pages_userId_pages_id"
	}),
	pages: many(pages, {
		relationName: "pages_userId_pages_id"
	}),
	images: many(images),
	focusSessions: many(focusSessions),
	flashcards: many(flashcards),
	quizzes: many(quizzes),
}));

export const imagesRelations = relations(images, ({one}) => ({
	user: one(user, {
		fields: [images.userId],
		references: [user.id]
	}),
	page: one(pages, {
		fields: [images.userId],
		references: [pages.id]
	}),
}));

export const chunksRelations = relations(chunks, ({one}) => ({
	document: one(documents, {
		fields: [chunks.documentId],
		references: [documents.id]
	}),
}));

export const documentsRelations = relations(documents, ({one, many}) => ({
	chunks: many(chunks),
	highlights: many(highlights),
	readings: many(readings),
	user: one(user, {
		fields: [documents.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [documents.userId],
		references: [subjects.id]
	}),
}));

export const highlightsRelations = relations(highlights, ({one, many}) => ({
	user: one(user, {
		fields: [highlights.userId],
		references: [user.id]
	}),
	document: one(documents, {
		fields: [highlights.userId],
		references: [documents.id]
	}),
	notes: many(notes),
	flashcards: many(flashcards),
	quizzes: many(quizzes),
}));

export const notesRelations = relations(notes, ({one}) => ({
	highlight: one(highlights, {
		fields: [notes.userId],
		references: [highlights.id]
	}),
	user: one(user, {
		fields: [notes.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [notes.userId],
		references: [subjects.id]
	}),
}));

export const linksRelations = relations(links, ({one}) => ({
	user: one(user, {
		fields: [links.userId],
		references: [user.id]
	}),
}));

export const focusSettingsRelations = relations(focusSettings, ({one}) => ({
	user: one(user, {
		fields: [focusSettings.userId],
		references: [user.id]
	}),
}));

export const focusSessionsRelations = relations(focusSessions, ({one}) => ({
	user: one(user, {
		fields: [focusSessions.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [focusSessions.userId],
		references: [subjects.id]
	}),
	page: one(pages, {
		fields: [focusSessions.userId],
		references: [pages.id]
	}),
}));

export const assistantMessagesRelations = relations(assistantMessages, ({one}) => ({
	user: one(user, {
		fields: [assistantMessages.userId],
		references: [user.id]
	}),
	aiCall: one(aiCalls, {
		fields: [assistantMessages.aiCallId],
		references: [aiCalls.id]
	}),
}));

export const aiCallsRelations = relations(aiCalls, ({one, many}) => ({
	assistantMessages: many(assistantMessages),
	user: one(user, {
		fields: [aiCalls.userId],
		references: [user.id]
	}),
	evalResults: many(evalResults),
}));

export const tasksRelations = relations(tasks, ({one}) => ({
	user: one(user, {
		fields: [tasks.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [tasks.userId],
		references: [subjects.id]
	}),
}));

export const readingsRelations = relations(readings, ({one, many}) => ({
	user: one(user, {
		fields: [readings.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [readings.userId],
		references: [subjects.id]
	}),
	document: one(documents, {
		fields: [readings.userId],
		references: [documents.id]
	}),
	readingLogs: many(readingLog),
}));

export const highlightLabelsRelations = relations(highlightLabels, ({one}) => ({
	user: one(user, {
		fields: [highlightLabels.userId],
		references: [user.id]
	}),
}));

export const flashcardsRelations = relations(flashcards, ({one, many}) => ({
	user: one(user, {
		fields: [flashcards.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [flashcards.userId],
		references: [subjects.id]
	}),
	highlight: one(highlights, {
		fields: [flashcards.userId],
		references: [highlights.id]
	}),
	page: one(pages, {
		fields: [flashcards.userId],
		references: [pages.id]
	}),
	flashcardReviews: many(flashcardReviews),
}));

export const flashcardReviewsRelations = relations(flashcardReviews, ({one}) => ({
	user: one(user, {
		fields: [flashcardReviews.userId],
		references: [user.id]
	}),
	flashcard: one(flashcards, {
		fields: [flashcardReviews.userId],
		references: [flashcards.id]
	}),
}));

export const quizzesRelations = relations(quizzes, ({one, many}) => ({
	user: one(user, {
		fields: [quizzes.userId],
		references: [user.id]
	}),
	subject: one(subjects, {
		fields: [quizzes.userId],
		references: [subjects.id]
	}),
	highlight: one(highlights, {
		fields: [quizzes.userId],
		references: [highlights.id]
	}),
	page: one(pages, {
		fields: [quizzes.userId],
		references: [pages.id]
	}),
	quizAttempts: many(quizAttempts),
}));

export const quizAttemptsRelations = relations(quizAttempts, ({one}) => ({
	user: one(user, {
		fields: [quizAttempts.userId],
		references: [user.id]
	}),
	quiz: one(quizzes, {
		fields: [quizAttempts.userId],
		references: [quizzes.id]
	}),
}));

export const memoriesRelations = relations(memories, ({one}) => ({
	user: one(user, {
		fields: [memories.userId],
		references: [user.id]
	}),
}));

export const aiSettingsRelations = relations(aiSettings, ({one}) => ({
	user: one(user, {
		fields: [aiSettings.userId],
		references: [user.id]
	}),
}));

export const aiKeysRelations = relations(aiKeys, ({one}) => ({
	user: one(user, {
		fields: [aiKeys.userId],
		references: [user.id]
	}),
}));

export const readingLogRelations = relations(readingLog, ({one}) => ({
	user: one(user, {
		fields: [readingLog.userId],
		references: [user.id]
	}),
	reading: one(readings, {
		fields: [readingLog.readingId],
		references: [readings.id]
	}),
}));

export const evalResultsRelations = relations(evalResults, ({one}) => ({
	evalRun: one(evalRuns, {
		fields: [evalResults.runId],
		references: [evalRuns.id]
	}),
	evalQuestion: one(evalQuestions, {
		fields: [evalResults.questionId],
		references: [evalQuestions.id]
	}),
	aiCall: one(aiCalls, {
		fields: [evalResults.aiCallId],
		references: [aiCalls.id]
	}),
}));

export const evalRunsRelations = relations(evalRuns, ({many}) => ({
	evalResults: many(evalResults),
}));

export const evalQuestionsRelations = relations(evalQuestions, ({many}) => ({
	evalResults: many(evalResults),
}));