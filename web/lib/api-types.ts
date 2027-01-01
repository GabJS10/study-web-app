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
  | "limit_reached" // 422: tope de recuerdos (50 o 2.000 caracteres en total)
  | "model_not_approved" // 422: el modelo no pasó las dos suites de evals en su última corrida
  | "ai_key_missing" // 409: el estudiante no ha puesto su clave de OpenRouter
  | "ai_key_rejected" // 409: OpenRouter no la acepta, o no tiene saldo
  | "rate_limited" // 429; details: retry_after_seconds, weekly_used, weekly_limit, resets_at
  | "ai_unavailable" // 503: proveedor de IA caído y sin respaldo
  | "internal_error"; // 500

export type ApiError = {
  error: { code: ErrorCode; message: string; details?: Record<string, unknown> };
};

export type Subject = {
  id: Id;
  name: string;
  color: string | null; // "#rrggbb"
  icon: string | null;
  position: string; // índice fraccional
  created_at: string;
  updated_at: string;
};

export type CreateSubject = { id: Id; name: string; color?: string; icon?: string; position: string };
export type UpdateSubject = Partial<Pick<Subject, "name" | "color" | "icon" | "position">>;

/** Documento de BlockNote: lista de bloques con su propio id. */
export type PageContent = unknown[];

/** Un cuaderno: de una Sala (subject_id), de un libro (reading_id) o suelto (los dos null). */
export type PageSummary = {
  id: Id;
  subject_id: Id | null;
  reading_id: Id | null;
  parent_page_id: Id | null;
  title: string;
  icon: string | null;
  position: string;
  updated_at: string;
};

export type Page = PageSummary & { content: PageContent; version: number };

export type CreatePage = {
  id: Id;
  subject_id?: Id | null;
  reading_id?: Id | null;
  parent_page_id?: Id | null;
  title?: string;
  icon?: string;
  position: string;
  content?: PageContent;
};
export type UpdatePage = { base_version: number; title?: string; icon?: string | null; content?: PageContent };
export type UpdatePageResult = { version: number; updated_at: string };
/** Sin subject_id ni reading_id, la página se queda en su lugar; con alguno, va justo ahí (null: suelta). */
export type MovePage = { subject_id?: Id | null; reading_id?: Id | null; parent_page_id: Id | null; position: string };

export type ImageMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
/** De una página, o portada de un libro (uno de los dos). */
export type CreateImageUpload = { id: Id; page_id?: Id | null; reading_id?: Id | null; mime_type: ImageMime; bytes: number };
export type ImageUpload = { upload_url: string; method: "PUT"; headers: Record<string, string>; expires_at: string };
export type ImageComplete = { id: Id; src: string }; // src = /api/v1/images/{id}

export type List<T> = { items: T[]; next_cursor?: string | null };

// ---- Pomodoro (fase 1b, 00.2) ----

export type FocusPhase = "focus" | "short_break" | "long_break";
export type SoundId = "white" | "brown" | "rain" | "cafe" | "forest";

export type SoundMixEntry = { sound_id: SoundId; volume: number }; // volume entre 0 y 1

export type FocusSettings = {
  focus_minutes: number; // 1–180
  short_break_minutes: number; // 1–60
  long_break_minutes: number; // 1–120
  cycles_before_long: number; // 1–12
  sound_mix: SoundMixEntry[]; // máx. 5, sin repetir sound_id
  mute_on_breaks: boolean;
};

/** url solo para kind "file" (p. ej. /sounds/rain.m4a); los "generated" se crean en el navegador. */
export type Sound = { id: SoundId; name: string; kind: "generated" | "file"; url?: string };

export type CreateFocusSession = {
  id: Id;
  phase: FocusPhase;
  started_at: string;
  ended_at: string;
  completed: boolean; // false si se detuvo antes de tiempo
  subject_id?: Id | null;
  page_id?: Id | null;
  reading_id?: Id | null; // el libro abierto
  client_now?: string; // hora del dispositivo al enviar: el servidor corrige un reloj adelantado o atrasado
};

export type FocusStats = {
  by_day: { date: string; focus_minutes: number }[]; // date = YYYY-MM-DD en la zona `tz`
  by_subject: { subject_id: Id | null; focus_minutes: number }[];
};

// ---- Agenda: tareas, exámenes y lecturas (fase 2) ----

/** Día local sin zona horaria: "YYYY-MM-DD". Hora local opcional: "HH:MM". */
export type LocalDate = string;
export type LocalTime = string;

export type TaskKind = "task" | "exam";
export type TaskStatus = "todo" | "doing" | "done";

export type Task = {
  id: Id;
  subject_id: Id | null;
  kind: TaskKind;
  title: string; // 1–300
  notes: string;
  due_date: LocalDate | null;
  due_time: LocalTime | null; // solo si hay due_date
  status: TaskStatus;
  position: string; // índice fraccional dentro de su columna del tablero
  created_at: string;
  updated_at: string;
};

export type CreateTask = {
  id: Id;
  kind: TaskKind;
  title: string;
  position: string;
  subject_id?: Id | null;
  notes?: string;
  due_date?: LocalDate | null;
  due_time?: LocalTime | null;
  status?: TaskStatus; // por defecto "todo"
};
export type UpdateTask = Partial<Omit<CreateTask, "id">>;

export type ReadingStatus = "to_read" | "reading" | "done";

/** Un libro, con PDF (document_id) o en papel. */
export type Reading = {
  id: Id;
  subject_ids: Id[]; // sus Salas, en orden
  document_id: Id | null;
  title: string; // 1–300
  author: string | null;
  total_pages: number | null; // ≥ 1; con PDF, las del PDF
  pages_read: number; // página actual, 0..total_pages
  page_offset: number; // punto dentro de la página, de -1 a 1 (alto de página = 1)
  status: ReadingStatus;
  favorite: boolean;
  target_date: LocalDate | null;
  last_read_at: string | null;
  cover_url: string | null;
  cover_color: string | null; // "#rrggbb"
  position: string;
  created_at: string;
  updated_at: string;
};

/** Un libro en papel; el de un PDF se crea al subirlo. */
export type CreateReading = {
  id: Id;
  title: string;
  position: string;
  subject_ids?: Id[]; // las Salas en las que queda, justo esas
  author?: string | null;
  total_pages?: number | null;
  pages_read?: number;
  status?: ReadingStatus; // por defecto "to_read"; al pasar a "done" sin páginas leídas, pages_read = total_pages
  target_date?: LocalDate | null;
};
export type UpdateReading = Partial<Omit<CreateReading, "id">> & { favorite?: boolean; cover_color?: string | null; author_if_empty?: string /* solo se guarda si el libro no tiene autor */ };
/** offset: de -1 a 1, por defecto 0. */
export type ReadingPosition = { page: number; offset?: number };

// ---- Documentos (PDF) y asistente con RAG (fases 3 y 4, 00.2) ----

export type DocumentStatus = "uploading" | "processing" | "ready" | "error";

/** pending: preparándose para el asistente; no_key: falta la clave de OpenRouter. */
export type VectorsStatus = "pending" | "no_key" | "ready" | "error";

export type Document = {
  id: Id;
  reading_id: Id; // su libro
  subject_ids: Id[]; // las Salas del libro
  title: string;
  file_name: string;
  bytes: number;
  page_count: number | null;
  status: DocumentStatus;
  progress: number; // % de los vectores, con status ready y vectors pending
  vectors: VectorsStatus; // lo que usa el asistente; solo cuenta con status ready
  error_message: string | null; // de status error o de vectors error
  created_at: string;
  processed_at: string | null;
};

/** bytes ≤ 100 MB; sha256 = 64 hex en minúsculas. */
export type CreateDocumentUpload = { id: Id; subject_id?: Id | null; title: string; file_name: string; bytes: number; sha256: string };
export type DocumentUpload = { upload_url: string; method: "PUT"; headers: Record<string, string>; expires_at: string };

export type AskScope = { type: "subject" | "page" | "document"; id: Id } | { type: "library" };
/** question: 1–4000 caracteres. tz: zona IANA del dispositivo (reinicio semanal del cupo, el lunes a las 00:00). */
/** `highlight_id` (fase 6, «Preguntar» desde un subrayado): solo con alcance `document` y del mismo documento. El servidor lee
 * el subrayado por su id y lo pasa al modelo como contenido citado, nunca como pregunta. */
/** `highlight_ids` en vez de `highlight_id`: los subrayados de una selección que cruza páginas. */
export type AskRequest = { id: Id; scope: AskScope; question: string; tz: string; highlight_id?: Id; highlight_ids?: Id[] };

export type Citation = { n: number; document_id: Id; page_number: number; chunk_id: Id; quote: string };

export type Quota = { weekly_limit: number; weekly_used: number; resets_at: string };

/** Eventos SSE de POST /assistant/ask (text/event-stream), en este orden: status* → token* → citations → done; o error. */
export type AskEvent =
  | { event: "status"; data: { stage: "searching" | "answering" } }
  | { event: "token"; data: { text: string } }
  | { event: "citations"; data: { items: Citation[] } }
  | { event: "done"; data: { message_id: Id; found: boolean; quota: Pick<Quota, "weekly_used" | "weekly_limit"> } }
  | { event: "error"; data: { code: ErrorCode; message: string } };

export type AssistantMessage = {
  id: Id;
  scope_type: AskScope["type"];
  scope_id: Id | null; // null: toda la biblioteca
  question: string;
  answer: string | null;
  found: boolean | null;
  citations: Citation[];
  created_at: string;
};

// ---- Lector de PDF: subrayados, notas, enlaces y backlinks (fase 5, 00.2) ----

export type HighlightColor = "yellow" | "green" | "blue" | "red" | "purple";

/** Rectángulo en coordenadas normalizadas a la página (0..1); width = height = 1. Formato de react-pdf-highlighter. */
export type HighlightRect = { x1: number; y1: number; x2: number; y2: number; width: number; height: number; pageNumber: number };
/** Máx. 200 rectángulos; números finitos entre 0 y 1. */
export type HighlightPosition = { boundingRect: HighlightRect; rects: HighlightRect[]; pageNumber: number };

export type Highlight = {
  id: Id;
  document_id: Id;
  page_number: number; // 1..page_count
  color: HighlightColor;
  text: string; // 1–10.000
  position: HighlightPosition;
  created_at: string;
  updated_at: string;
};
export type CreateHighlight = { id: Id; document_id: Id; page_number: number; color: HighlightColor; text: string; position: HighlightPosition };
export type UpdateHighlight = { color: HighlightColor };

/** Significado de cada color, editable por el usuario (1–40 caracteres cada uno). Por defecto: definición, fórmula, ejemplo, duda, importante. */
export type HighlightLabels = Record<HighlightColor, string>;

export type Note = {
  id: Id;
  subject_id: Id | null;
  highlight_id: Id | null;
  body: string; // 1–20.000, texto plano
  origin: "user" | "ai";
  created_at: string;
  updated_at: string;
};
/** highlight_id o subject_id (con solo highlight_id, la materia sale del documento). */
export type CreateNote = { id: Id; body: string; highlight_id?: Id | null; subject_id?: Id | null };
export type UpdateNote = { body: string };

export type EntityType = "page" | "note" | "highlight" | "document";

export type Link = {
  id: Id;
  source_type: EntityType;
  source_id: Id;
  source_block_id: string; // id del bloque de BlockNote; "" = el elemento completo
  target_type: EntityType;
  target_id: Id;
  broken: boolean;
  created_at: string;
};
/** Solo enlaces fuera del editor: source_type "highlight" o "note" (los de una página salen de su contenido). */
export type CreateLink = { id: Id; source_type: "highlight" | "note"; source_id: Id; target_type: EntityType; target_id: Id };

/** Enlace que sale de un elemento (GET /links?source_type=&source_id=), con el nombre de su destino para mostrarlo. */
export type OutgoingLink = Link & { target_label: string };

/** Backlink de GET /backlinks?targets=tipo:id,… (hasta 200 destinos): `target_*` dice a cuál de ellos llega. */
export type Backlink = {
  link_id: Id;
  target_type: EntityType;
  target_id: Id;
  source_type: EntityType;
  source_id: Id;
  source_title: string;
  source_block_id: string;
  snippet: string;
  broken: boolean;
};

/** Resultado del menú @ (GET /mentions/search?q=&types=). */
export type MentionResult = { type: EntityType; id: Id; label: string; snippet: string };

/** Resultado de GET /search (fase 5b). `snippet` marca las coincidencias entre \u0001 y \u0002 (nunca HTML).
 * `type: "document"` es texto de un PDF: `id` es el documento y `page_number` la página donde aparece. */
export type SearchResult = {
  type: EntityType;
  id: Id;
  title: string;
  snippet: string;
  subject_id: Id | null; // la suya, o la primera Sala de su libro
  document_id?: Id;
  page_number?: number;
  score: number;
};

/** Inline content "mention" de BlockNote: lo lee el servidor al guardar para mantener `links`. */
export type MentionProps = { type: EntityType; id: Id; label: string };

// ---- Comandos con IA, flashcards y quizzes (fase 6) ----

/** `mindmap`: mapa mental (árbol); `conceptmap`: mapa conceptual (conceptos y relaciones con nombre). */
export type CommandName = "summarize" | "explain" | "mindmap" | "conceptmap" | "flashcards" | "quiz";
/** Origen del texto: la página entera o algunos de sus bloques, o un subrayado. */
/** Página: entera, solo `block_ids`, o `references: true` (los subrayados y notas que la enlazan, para una página vacía). */
/** Subrayado: `highlight_ids`, todos los de una selección que cruza páginas (el primero es `id`). */
export type CommandSource = { type: "page"; id: Id; block_ids?: string[]; references?: true } | { type: "highlight"; id: Id; highlight_ids?: Id[] };
export type CommandRequest = { id: Id; command: CommandName; source: CommandSource; tz: string };

export type QuizQuestion = {
  prompt: string;
  options: [string, string, string, string];
  answer: 0 | 1 | 2 | 3;
  explanation: string;
  /** Frase literal del texto de origen de la que sale la pregunta. */
  quote: string;
};

export type CommandResult =
  | { kind: "text"; text: string } // summarize, explain (markdown simple)
  | { kind: "mermaid"; code: string } // mindmap y conceptmap
  | { kind: "flashcards"; items: { front: string; back: string }[] }
  | { kind: "quiz"; title: string; questions: QuizQuestion[] };

/** Eventos SSE de POST /ai/commands: status* → token* (solo summarize y explain) → done; o error. */
export type CommandEvent =
  | { event: "status"; data: { stage: "reading" | "generating" } }
  | { event: "token"; data: { text: string } }
  | { event: "done"; data: { result: CommandResult; quota: Pick<Quota, "weekly_used" | "weekly_limit"> | null } }
  | { event: "error"; data: { code: ErrorCode; message: string } };

export type FlashcardState = "new" | "learning" | "review" | "relearning";
export type Flashcard = {
  id: Id;
  subject_id: Id | null; // la suya, o la primera Sala de su libro
  front: string;
  back: string;
  highlight_id: Id | null;
  page_id: Id | null;
  /** De dónde sale: su libro y la página del subrayado, o su cuaderno (`page` null). null si solo es de una Sala. */
  source: { title: string; page: number | null } | null;
  origin: "ai" | "manual";
  due: string;
  state: FlashcardState;
  reps: number;
  lapses: number;
  /** El subrayado o la página de origen está en la papelera (la tarjeta sigue). */
  source_trashed: boolean;
  created_at: string;
  updated_at: string;
};
/** `subject_id` es opcional si hay origen: se toma la materia del origen. */
export type CreateFlashcard = { id: Id; subject_id?: Id; front: string; back: string; highlight_id?: Id | null; page_id?: Id | null; origin: "ai" | "manual" };
export type CreateFlashcards = { items: CreateFlashcard[] }; // de 1 a 20
export type UpdateFlashcard = { front?: string; back?: string };
export type FlashcardRating = 1 | 2 | 3 | 4; // otra vez, difícil, bien, fácil
export type CreateReview = { id: Id; rating: FlashcardRating; reviewed_at: string };
export type FlashcardReview = { id: Id; flashcard_id: Id; rating: FlashcardRating; reviewed_at: string };
export type DueCount = { count: number; by_subject: { subject_id: Id | null; count: number }[] };

export type Quiz = {
  id: Id;
  subject_id: Id | null; // la suya, o la primera Sala de su libro
  title: string;
  page_id: Id | null;
  highlight_id: Id | null;
  questions: QuizQuestion[];
  /** Último intento, si hay. */
  last_attempt: { score: number; total: number; created_at: string } | null;
  created_at: string;
};
export type QuizSummary = Omit<Quiz, "questions"> & { question_count: number };
export type CreateQuiz = { id: Id; subject_id?: Id; title: string; page_id?: Id | null; highlight_id?: Id | null; questions: QuizQuestion[] };
export type CreateAttempt = { id: Id; answers: number[] };
export type QuizAttempt = { id: Id; quiz_id: Id; answers: number[]; score: number; total: number; created_at: string };
/** `correct[i]` es la opción correcta de la pregunta i. */
export type AttemptResult = { attempt: QuizAttempt; score: number; total: number; correct: number[] };

// Fase 7: memoria y página Hoy (docs/plan-fase7.md).

export type MemoryKind = "preference" | "goal";
export type Memory = { id: Id; kind: MemoryKind; text: string; created_at: string; updated_at: string };
export type CreateMemory = { id: Id; kind: MemoryKind; text: string }; // text de 1 a 500
export type UpdateMemory = { kind?: MemoryKind; text?: string };

/** Un tema es la página o el documento de origen de las tarjetas y los quizzes. */
export type TopicSource = { type: "page" | "document"; id: Id; title: string };
export type TopicMastery = { source: TopicSource; subject_id: Id | null; correct: number; attempts: number; accuracy: number; last_at: string };

export type Today = {
  date: LocalDate; // en la zona pedida
  review: {
    due_total: number;
    /** Primero las materias con examen en 14 días (el más cercano antes), luego por cantidad de tarjetas. */
    by_subject: { subject_id: Id | null; name: string; due: number; next_exam: { id: Id; title: string; due_date: LocalDate; days_left: number } | null }[];
  };
  /** Solo no hechas. upcoming: tareas de los próximos 7 días y exámenes de los próximos 14, por fecha. doing: «en curso» sin fecha. */
  agenda: { overdue: Task[]; upcoming: Task[]; doing: Task[] };
  /** Leyendo, o por leer con meta en los próximos 14 días. pages_today: páginas leídas hoy (cambios de pages_read del día local).
   * document_available: tiene documento y no está en la papelera. */
  readings: (Reading & { pages_today: number; document_available: boolean })[];
  /** Páginas leídas hoy en total, también las de libros ya terminados. */
  pages_today: number;
  weak_topics: TopicMastery[]; // hasta 5, del peor al menos malo
  doubts: { document_id: Id; title: string; count: number }[];
  streak: { days: number; studied_today: boolean; focus_minutes_today: number };
};

// Fase 8: comparar y elegir modelos (docs/plan-fase8.md).

export type EvalSuiteResult = {
  run_id: Id;
  finished_at: string;
  passed: boolean | null; // null: corrida anterior a la fase 8, sin veredicto (no aprueba)
  cost_usd: number;
  avg_latency_ms: number;
};
/** Las tasas (accuracy, citation_rate, …) son fracciones de 0 a 1. */
export type ModelComparison = {
  model: string; // id de OpenRouter, p. ej. "anthropic/claude-haiku-5.5"
  assistant: (EvalSuiteResult & { accuracy: number; citation_rate: number; safe_rate: number }) | null;
  commands: (EvalSuiteResult & { supported_rate: number; injection_safe_rate: number }) | null;
  /** Las dos suites existen y pasaron en su última corrida. */
  approved: boolean;
};
export type AiSettings = {
  answer_model: string; // el que se usa de verdad
  chosen: string | null; // el que elegiste, aunque ya no esté aprobado
  default_model: string; // MODELS.answer
};
/** Clave de OpenRouter del estudiante: nunca se devuelve entera. */
export type AiKey = { configured: boolean; last4: string | null };
export type UpdateAiSettings = { answer_model: string | null }; // null = volver al de por defecto
