// Cliente de la API /api/v1 para la interfaz (navegador). Contrato: lib/api-types.ts.
import { v7 } from "uuid";
import type {
  AiKey,
  AiSettings,
  ModelComparison,
  UpdateAiSettings,
  ApiError,
  AttemptResult,
  CommandEvent,
  CommandRequest,
  CreateAttempt,
  CreateFlashcards,
  CreateQuiz,
  CreateReview,
  DueCount,
  Flashcard,
  FlashcardReview,
  Quiz,
  QuizSummary,
  UpdateFlashcard,
  AskEvent,
  AskRequest,
  AskScope,
  AssistantMessage,
  Backlink,
  OutgoingLink,
  CreateHighlight,
  CreateMemory,
  CreateLink,
  CreateNote,
  CreateFocusSession,
  CreatePage,
  CreateReading,
  CreateSubject,
  CreateTask,
  Document,
  DocumentUpload,
  EntityType,
  ErrorCode,
  FocusSettings,
  FocusStats,
  Highlight,
  HighlightLabels,
  Id,
  ImageComplete,
  ImageMime,
  ImageUpload,
  Link,
  List,
  Memory,
  MentionResult,
  MovePage,
  Note,
  Page,
  PageSummary,
  Quota,
  Reading,
  SearchResult,
  Sound,
  Subject,
  Task,
  Today,
  TopicMastery,
  UpdateHighlight,
  UpdateMemory,
  UpdateNote,
  UpdatePage,
  UpdatePageResult,
  UpdateReading,
  UpdateSubject,
  UpdateTask,
} from "./api-types";

/** Error de la API con su código del contrato. `offline` = no hubo respuesta (red caída). */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | "offline",
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function call<T>(path: string, method = "GET", body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive, // la petición sigue aunque se cierre la pestaña
    });
  } catch {
    throw new ApiRequestError(0, "offline", "Sin conexión con el servidor.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data as ApiError | null)?.error;
    throw new ApiRequestError(res.status, e?.code ?? "internal_error", e?.message ?? `Error ${res.status}`, e?.details);
  }
  return data as T;
}

const scopeParams = (s: AskScope) => new URLSearchParams({ scope_type: s.type, ...(s.type !== "library" && { scope_id: s.id }) });

export const api = {
  listAssistantMessages: (s: AskScope) =>
    call<List<AssistantMessage>>(`/assistant/messages?${scopeParams(s)}`),
  clearAssistantMessages: (s: AskScope) => call<void>(`/assistant/messages?${scopeParams(s)}`, "DELETE"),
  getQuota: (tz: string) => call<Quota>(`/assistant/quota?${new URLSearchParams({ tz })}`),

  listSubjects: () => call<List<Subject>>("/subjects"),
  createSubject: (b: CreateSubject) => call<Subject>("/subjects", "POST", b),
  updateSubject: (id: Id, b: UpdateSubject) => call<Subject>(`/subjects/${id}`, "PATCH", b),
  deleteSubject: (id: Id) => call<void>(`/subjects/${id}`, "DELETE"),

  listPages: (subjectId: Id) => call<List<PageSummary>>(`/subjects/${subjectId}/pages`),
  /** Todas las páginas del usuario: de Salas, de libros y sueltas. */
  listAllPages: () => call<List<PageSummary>>("/pages"),
  createPage: (b: CreatePage) => call<Page>("/pages", "POST", b),
  getPage: (id: Id) => call<Page>(`/pages/${id}`),
  updatePage: (id: Id, b: UpdatePage) => call<UpdatePageResult>(`/pages/${id}`, "PATCH", b),
  movePage: (id: Id, b: MovePage) => call<PageSummary>(`/pages/${id}/move`, "POST", b),
  deletePage: (id: Id) => call<void>(`/pages/${id}`, "DELETE"),

  getFocusSettings: () => call<FocusSettings>("/focus/settings"),
  putFocusSettings: (b: FocusSettings) => call<FocusSettings>("/focus/settings", "PUT", b),
  listSounds: () => call<List<Sound>>("/sounds"),
  createFocusSession: (b: CreateFocusSession) => call<unknown>("/focus-sessions", "POST", b),
  focusStats: (from: string, to: string, tz: string) =>
    call<FocusStats>(`/focus-sessions/stats?${new URLSearchParams({ from, to, tz })}`),

  listTasks: (cursor?: string) => call<List<Task>>(cursor ? `/tasks?${new URLSearchParams({ cursor })}` : "/tasks"),
  createTask: (b: CreateTask) => call<Task>("/tasks", "POST", b),
  updateTask: (id: Id, b: UpdateTask) => call<Task>(`/tasks/${id}`, "PATCH", b),
  deleteTask: (id: Id) => call<void>(`/tasks/${id}`, "DELETE"),

  listReadings: (cursor?: string) => call<List<Reading>>(cursor ? `/readings?${new URLSearchParams({ cursor })}` : "/readings"),
  getReading: (id: Id) => call<Reading>(`/readings/${id}`),
  /** Dónde va la lectura: página y punto dentro de ella. Con keepalive: cerrar la página no corta la que va en camino. */
  savePosition: (id: Id, b: { page: number; offset: number }) => call<Reading>(`/readings/${id}/position`, "PUT", b, true),
  createReading: (b: CreateReading) => call<Reading>("/readings", "POST", b),
  updateReading: (id: Id, b: UpdateReading) => call<Reading>(`/readings/${id}`, "PATCH", b),
  deleteReading: (id: Id) => call<void>(`/readings/${id}`, "DELETE"),

  /** Los de una Sala, o todos. */
  listDocuments: (subjectId?: Id) => call<List<Document>>(subjectId ? `/subjects/${subjectId}/documents` : "/documents"),
  getDocument: (id: Id) => call<Document>(`/documents/${id}`),
  retryDocument: (id: Id) => call<{ status: "processing" | "ready" }>(`/documents/${id}/retry`, "POST"),
  completeDocument: (id: Id) => call<{ status: "processing" }>(`/documents/${id}/complete`, "POST"),
  deleteDocument: (id: Id) => call<void>(`/documents/${id}`, "DELETE"),

  listHighlights: (documentId: Id) => call<List<Highlight>>(`/documents/${documentId}/highlights`),
  createHighlight: (b: CreateHighlight) => call<Highlight>("/highlights", "POST", b),
  updateHighlight: (id: Id, b: UpdateHighlight) => call<Highlight>(`/highlights/${id}`, "PATCH", b),
  deleteHighlight: (id: Id) => call<void>(`/highlights/${id}`, "DELETE"),
  getHighlightLabels: () => call<HighlightLabels>("/highlight-labels"),
  putHighlightLabels: (b: HighlightLabels) => call<HighlightLabels>("/highlight-labels", "PUT", b),

  /** document_id: las notas de los subrayados vivos de ese documento. */
  listNotes: (by: { highlight_id: Id } | { subject_id: Id } | { document_id: Id }, cursor?: string) =>
    call<List<Note>>(`/notes?${new URLSearchParams({ ...by, ...(cursor && { cursor }) })}`),
  createNote: (b: CreateNote) => call<Note>("/notes", "POST", b),
  updateNote: (id: Id, b: UpdateNote) => call<Note>(`/notes/${id}`, "PATCH", b),
  deleteNote: (id: Id) => call<void>(`/notes/${id}`, "DELETE"),

  createLink: (b: CreateLink) => call<Link>("/links", "POST", b),
  deleteLink: (id: Id) => call<void>(`/links/${id}`, "DELETE"),
  /** Enlaces que salen de una página, nota o subrayado (para mostrarlos, tachar los rotos y borrar los manuales). */
  listLinks: (source_type: EntityType, source_id: Id) => call<List<OutgoingLink>>(`/links?${new URLSearchParams({ source_type, source_id })}`),
  /** Una sola llamada para varios destinos (como máximo 200). */
  listBacklinks: (targets: { type: EntityType; id: Id }[]) =>
    call<List<Backlink>>(`/backlinks?${new URLSearchParams({ targets: targets.map((t) => `${t.type}:${t.id}`).join(",") })}`),
  searchMentions: (q: string, types?: EntityType[]) =>
    call<List<MentionResult>>(`/mentions/search?${new URLSearchParams({ q, ...(types && { types: types.join(",") }) })}`),
  listFlashcards: (opts: { subject_id?: Id; due?: "today"; tz?: string; cursor?: string } = {}) =>
    call<List<Flashcard>>(`/flashcards?${new URLSearchParams(Object.entries(opts).filter(([, v]) => v) as [string, string][])}`),
  dueCount: (tz: string) => call<DueCount>(`/flashcards/due-count?${new URLSearchParams({ tz })}`),
  createFlashcards: (b: CreateFlashcards) => call<List<Flashcard>>("/flashcards", "POST", b),
  updateFlashcard: (id: Id, b: UpdateFlashcard) => call<Flashcard>(`/flashcards/${id}`, "PATCH", b),
  deleteFlashcard: (id: Id) => call<void>(`/flashcards/${id}`, "DELETE"),
  reviewFlashcard: (id: Id, b: CreateReview) => call<{ flashcard: Flashcard; review: FlashcardReview }>(`/flashcards/${id}/reviews`, "POST", b),
  listQuizzes: (subject_id?: Id) => call<List<QuizSummary>>(`/quizzes${subject_id ? `?${new URLSearchParams({ subject_id })}` : ""}`),
  getQuiz: (id: Id) => call<Quiz>(`/quizzes/${id}`),
  createQuiz: (b: CreateQuiz) => call<Quiz>("/quizzes", "POST", b),
  deleteQuiz: (id: Id) => call<void>(`/quizzes/${id}`, "DELETE"),
  createAttempt: (quizId: Id, b: CreateAttempt) => call<AttemptResult>(`/quizzes/${quizId}/attempts`, "POST", b),
  listMemories: () => call<List<Memory>>("/memories"),
  createMemory: (b: CreateMemory) => call<Memory>("/memories", "POST", b),
  updateMemory: (id: Id, b: UpdateMemory) => call<Memory>(`/memories/${id}`, "PATCH", b),
  deleteMemory: (id: Id) => call<void>(`/memories/${id}`, "DELETE"),
  mastery: (subject_id?: Id) => call<List<TopicMastery>>(`/mastery${subject_id ? `?${new URLSearchParams({ subject_id })}` : ""}`),
  today: (tz: string) => call<Today>(`/today?${new URLSearchParams({ tz })}`),
  evalModels: () => call<List<ModelComparison>>("/evals/models"),
  aiKey: () => call<AiKey>("/ai/key"),
  putAiKey: (key: string) => call<AiKey>("/ai/key", "PUT", { key }),
  deleteAiKey: () => call<AiKey>("/ai/key", "DELETE"),
  aiSettings: () => call<AiSettings>("/ai/settings"),
  updateAiSettings: (b: UpdateAiSettings) => call<AiSettings>("/ai/settings", "PUT", b),
  search: (q: string, opts: { subject_id?: Id; types?: EntityType[]; limit?: number } = {}) =>
    call<List<SearchResult>>(
      `/search?${new URLSearchParams({
        q,
        ...(opts.subject_id && { subject_id: opts.subject_id }),
        ...(opts.types && { types: opts.types.join(",") }),
        ...(opts.limit && { limit: String(opts.limit) }),
      })}`,
    ),
};

const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Sube una imagen de una página, o la portada de un libro, directo a S3 con un enlace firmado y devuelve su `src` (/api/v1/images/{id}). */
export async function uploadImage(file: File, dueno: { page_id: Id } | { reading_id: Id }): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error("Solo se pueden subir imágenes PNG, JPEG, WebP o GIF.");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("La imagen pesa más de 10 MB.");
  const id = v7();
  const up = await call<ImageUpload>("/images/upload-url", "POST", { id, ...dueno, mime_type: file.type as ImageMime, bytes: file.size });
  const put = await fetch(up.upload_url, { method: up.method, headers: up.headers, body: file });
  if (!put.ok) throw new Error(`La subida de la imagen falló (${put.status}).`);
  return (await call<ImageComplete>(`/images/${id}/complete`, "POST")).src;
}

/** Aviso para que la barra lateral recargue el árbol tras crear, renombrar o mover páginas. */
export const PAGES_CHANGED = "estudio:pages-changed";
export const notifyPagesChanged = () => window.dispatchEvent(new Event(PAGES_CHANGED));
/** Tarjetas guardadas o repasadas: la barra lateral vuelve a contar las que vencen hoy. */
/** Cambió un libro o una Sala: su ficha, en qué Salas está, el nombre o el color de una Sala. */
export const LIBRARY_CHANGED = "estudio:library-changed";
export const notifyLibraryChanged = () => window.dispatchEvent(new Event(LIBRARY_CHANGED));

export const FLASHCARDS_CHANGED = "estudio:flashcards-changed";
export const notifyFlashcardsChanged = () => window.dispatchEvent(new Event(FLASHCARDS_CHANGED));
/** Sesión de pomodoro registrada: Hoy recalcula la racha y los minutos. */
export const FOCUS_CHANGED = "estudio:focus-changed";
export const notifyFocusChanged = () => window.dispatchEvent(new Event(FOCUS_CHANGED));

const MAX_PDF_BYTES = 100 * 1024 * 1024;

/** PUT a S3 con XMLHttpRequest: fetch no informa del avance de la subida. Devuelve el estado HTTP. */
function putWithProgress(up: DocumentUpload, file: File, onProgress: (percent: number) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = (e) => onProgress(Math.floor((e.loaded / file.size) * 100));
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = () => reject(new ApiRequestError(0, "offline", "Se cortó la conexión mientras se subía el PDF."));
    xhr.open(up.method, up.upload_url);
    for (const [k, v] of Object.entries(up.headers)) xhr.setRequestHeader(k, v);
    xhr.send(file);
  });
}

/** Sube un PDF: huella SHA-256, enlace firmado, PUT directo a S3 y confirmación (queda «procesando»). Devuelve su id.
 * `onProgress`: % subido a S3 (100 = falta confirmar). Con el mismo `id`, reintentar una subida a medias no crea otro libro. */
export async function uploadDocument(file: File, subjectId: Id | null, onProgress: (percent: number) => void, id: Id = v7()): Promise<Id> {
  if (file.type !== "application/pdf") throw new Error("Solo se pueden subir archivos PDF.");
  if (file.size > MAX_PDF_BYTES) throw new Error("El PDF pesa más de 100 MB.");
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const title = file.name.replace(/\.pdf$/i, "").slice(0, 300) || "Documento";
  let up: DocumentUpload;
  try {
    up = await call<DocumentUpload>("/documents/upload-url", "POST", { id, subject_id: subjectId, title, file_name: file.name.slice(0, 255), bytes: file.size, sha256 });
  } catch (e) {
    // Al reintentar: la confirmación anterior sí llegó y solo se perdió su respuesta.
    if (e instanceof ApiRequestError && e.code === "id_conflict") {
      const d = await api.getDocument(id).catch(() => null);
      if (d && d.status !== "uploading" && d.bytes === file.size) return id;
    }
    throw e;
  }
  const status = await putWithProgress(up, file, onProgress);
  if (status < 200 || status >= 300) throw new Error(`La subida del PDF falló (${status}).`);
  await call(`/documents/${id}/complete`, "POST");
  return id;
}

/** Un bloque SSE ("event: x\ndata: {...}") → evento del asistente; null si no trae datos. */
export function parseSseBlock(block: string): AskEvent | CommandEvent | null {
  let event = "message";
  let data = "";
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  return data ? ({ event, data: JSON.parse(data) } as AskEvent | CommandEvent) : null;
}

/** POST con respuesta SSE: entrega cada evento a `onEvent`. Los errores antes de empezar (400, 404, 409, 413, 429, 503)
 * llegan como ApiRequestError con sus details. */
async function sseStream<E>(path: string, body: unknown, onEvent: (e: E) => void, signal?: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (signal?.aborted) throw e; // cancelado a propósito: no es «sin conexión»
    throw new ApiRequestError(0, "offline", "Sin conexión con el servidor.");
  }
  if (!res.ok || !res.body) {
    const e = ((await res.json().catch(() => null)) as ApiError | null)?.error;
    throw new ApiRequestError(res.status, e?.code ?? "internal_error", e?.message ?? `Error ${res.status}`, e?.details);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
      const ev = parseSseBlock(buf.slice(0, i));
      buf = buf.slice(i + 2);
      if (ev) onEvent(ev as E);
    }
  }
}

/** Pregunta al asistente (status → token… → citations → done, o error). */
export const askStream = (req: AskRequest, onEvent: (e: AskEvent) => void, signal?: AbortSignal) => sseStream("/assistant/ask", req, onEvent, signal);

/** Corre un comando con IA (status → token… → done con el borrador validado, o error). No guarda nada. */
export const commandStream = (req: CommandRequest, onEvent: (e: CommandEvent) => void, signal?: AbortSignal) => sseStream("/ai/commands", req, onEvent, signal);
