// Cliente de la API /api/v1 para la interfaz (navegador). Contrato: lib/api-types.ts.
import { v7 } from "uuid";
import type {
  ApiError,
  CreateFocusSession,
  CreatePage,
  CreateReading,
  CreateSubject,
  CreateTask,
  Document,
  DocumentUpload,
  ErrorCode,
  FocusSettings,
  FocusStats,
  Id,
  ImageComplete,
  ImageMime,
  ImageUpload,
  List,
  MovePage,
  Page,
  PageSummary,
  Reading,
  Sound,
  Subject,
  Task,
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

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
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

export const api = {
  listSubjects: () => call<List<Subject>>("/subjects"),
  createSubject: (b: CreateSubject) => call<Subject>("/subjects", "POST", b),
  updateSubject: (id: Id, b: UpdateSubject) => call<Subject>(`/subjects/${id}`, "PATCH", b),
  deleteSubject: (id: Id) => call<void>(`/subjects/${id}`, "DELETE"),

  listPages: (subjectId: Id) => call<List<PageSummary>>(`/subjects/${subjectId}/pages`),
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
  createReading: (b: CreateReading) => call<Reading>("/readings", "POST", b),
  updateReading: (id: Id, b: UpdateReading) => call<Reading>(`/readings/${id}`, "PATCH", b),
  deleteReading: (id: Id) => call<void>(`/readings/${id}`, "DELETE"),

  listDocuments: (subjectId: Id) => call<List<Document>>(`/subjects/${subjectId}/documents`),
  getDocument: (id: Id) => call<Document>(`/documents/${id}`),
  retryDocument: (id: Id) => call<{ status: "processing" }>(`/documents/${id}/retry`, "POST"),
  deleteDocument: (id: Id) => call<void>(`/documents/${id}`, "DELETE"),
};

const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Sube una imagen directo a S3 con un enlace firmado y devuelve su `src` (/api/v1/images/{id}). */
export async function uploadImage(file: File, pageId: Id): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error("Solo se pueden subir imágenes PNG, JPEG, WebP o GIF.");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("La imagen pesa más de 10 MB.");
  const id = v7();
  const up = await call<ImageUpload>("/images/upload-url", "POST", { id, page_id: pageId, mime_type: file.type as ImageMime, bytes: file.size });
  const put = await fetch(up.upload_url, { method: up.method, headers: up.headers, body: file });
  if (!put.ok) throw new Error(`La subida de la imagen falló (${put.status}).`);
  return (await call<ImageComplete>(`/images/${id}/complete`, "POST")).src;
}

/** Aviso para que la barra lateral recargue el árbol tras crear, renombrar o mover páginas. */
export const PAGES_CHANGED = "estudio:pages-changed";
export const notifyPagesChanged = () => window.dispatchEvent(new Event(PAGES_CHANGED));

const MAX_PDF_BYTES = 100 * 1024 * 1024;

/** Sube un PDF: huella SHA-256, enlace firmado, PUT directo a S3 y confirmación (queda «procesando»). Devuelve su id. */
export async function uploadDocument(file: File, subjectId: Id): Promise<Id> {
  if (file.type !== "application/pdf") throw new Error("Solo se pueden subir archivos PDF.");
  if (file.size > MAX_PDF_BYTES) throw new Error("El PDF pesa más de 100 MB.");
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const id = v7();
  const title = file.name.replace(/\.pdf$/i, "").slice(0, 300) || "Documento";
  const up = await call<DocumentUpload>("/documents/upload-url", "POST", { id, subject_id: subjectId, title, file_name: file.name.slice(0, 255), bytes: file.size, sha256 });
  const put = await fetch(up.upload_url, { method: up.method, headers: up.headers, body: file });
  if (!put.ok) throw new Error(`La subida del PDF falló (${put.status}).`);
  await call(`/documents/${id}/complete`, "POST");
  return id;
}
