// Contrato de la API /api/v1 de la fase 1 (Notion 00.2). Lo comparten la API (servidor) y la UI (cliente).
// Fechas en ISO 8601 UTC. IDs UUIDv7 generados por el cliente en cada POST.

export type Id = string;

export type ErrorCode =
  | "validation_error" // 400; details.fields dice cuáles
  | "unauthenticated" // 401
  | "forbidden" // 403: escritura desde otro origen (CSRF) o cuerpo que no es JSON
  | "not_found" // 404: no existe o no es tuyo
  | "version_conflict" // 409; details.current_version
  | "id_conflict" // 409: el ID ya existe con otros datos
  | "invalid_state" // 409
  | "too_large" // 413
  | "internal_error"; // 500

export type ApiError = {
  error: { code: ErrorCode; message: string; details?: Record<string, unknown> };
};

export type Subject = {
  id: Id;
  name: string;
  color: string | null;
  icon: string | null;
  position: string; // índice fraccional
  created_at: string;
  updated_at: string;
};

export type CreateSubject = { id: Id; name: string; color?: string; icon?: string; position: string };
export type UpdateSubject = Partial<Pick<Subject, "name" | "color" | "icon" | "position">>;

/** Documento de BlockNote: lista de bloques con su propio id. */
export type PageContent = unknown[];

export type PageSummary = {
  id: Id;
  subject_id: Id;
  parent_page_id: Id | null;
  title: string;
  icon: string | null;
  position: string;
  updated_at: string;
};

export type Page = PageSummary & { content: PageContent; version: number };

export type CreatePage = {
  id: Id;
  subject_id: Id;
  parent_page_id?: Id | null;
  title?: string;
  icon?: string;
  position: string;
  content?: PageContent;
};
export type UpdatePage = { base_version: number; title?: string; icon?: string | null; content?: PageContent };
export type UpdatePageResult = { version: number; updated_at: string };
export type MovePage = { subject_id?: Id; parent_page_id: Id | null; position: string };

export type ImageMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
export type CreateImageUpload = { id: Id; page_id: Id; mime_type: ImageMime; bytes: number };
export type ImageUpload = { upload_url: string; method: "PUT"; headers: Record<string, string>; expires_at: string };
export type ImageComplete = { id: Id; src: string }; // src = /api/v1/images/{id}

export type List<T> = { items: T[] };
