-- =====================================================================
-- App de estudio · Esquema SQL del MVP
-- Postgres 17 o superior + pgvector 0.8 o superior
--
-- Notas:
--  * Las tablas de autenticación ("user", "session", "account",
--    "verification") las crea Better Auth (0000_auth.sql). Aquí solo se
--    referencian: user_id es TEXT porque Better Auth usa IDs de texto.
--  * Los IDs de lo que crea el estudiante son UUIDv7 generados en la app.
--    La función uuid_v7() es el respaldo para lo que crea el servidor.
--  * Row Level Security: la app abre cada transacción con
--      SELECT set_config('app.user_id', '<id del usuario>', true);
--    El worker de Python hace lo mismo con el dueño del documento.
--  * Las FK entre tablas del estudiante son compuestas (x_id, user_id):
--    Postgres revisa las FK sin RLS, así que sin esto un usuario podría
--    colgar filas suyas de la materia/página/documento de otro.
--  * Las migraciones viven en el proyecto TypeScript (/web).
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS vector;   -- pgvector (halfvec + HNSW)

-- ---------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------

-- UUIDv7: 48 bits de tiempo en milisegundos + bits aleatorios.
-- (En Postgres 18 se puede reemplazar por la función nativa uuidv7().)
CREATE OR REPLACE FUNCTION uuid_v7() RETURNS uuid
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  ms   bigint := floor(extract(epoch FROM clock_timestamp()) * 1000);
  rnd  bytea  := decode(md5(random()::text || clock_timestamp()::text), 'hex');
  b    bytea;
BEGIN
  b := decode(lpad(to_hex(ms), 12, '0'), 'hex') || substring(rnd FROM 1 FOR 10);
  b := set_byte(b, 6, (get_byte(b, 6) & 15) | 112);   -- versión 7
  b := set_byte(b, 8, (get_byte(b, 8) & 63) | 128);   -- variante RFC 4122
  RETURN encode(b, 'hex')::uuid;
END $$;

-- Mantiene updated_at al día.
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Usuario de la transacción actual (para RLS).
CREATE OR REPLACE FUNCTION app_user_id() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')
$$;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------

CREATE TYPE document_status AS ENUM ('uploading', 'processing', 'ready', 'error');
CREATE TYPE highlight_color AS ENUM ('yellow', 'green', 'blue', 'red', 'purple');
CREATE TYPE entity_type     AS ENUM ('page', 'note', 'highlight', 'document');
CREATE TYPE note_origin     AS ENUM ('user', 'ai');
CREATE TYPE focus_phase     AS ENUM ('focus', 'short_break', 'long_break');
CREATE TYPE sound_kind      AS ENUM ('generated', 'file');
CREATE TYPE eval_kind       AS ENUM ('normal', 'not_in_docs', 'injection');

-- ---------------------------------------------------------------------
-- Organización: materias y páginas
-- ---------------------------------------------------------------------

CREATE TABLE subjects (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  color       text,
  icon        text,
  position    text COLLATE "C" NOT NULL,         -- índice fraccional
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,                       -- papelera (borrado suave)
  UNIQUE (id, user_id)                           -- destino de las FK compuestas
);
CREATE INDEX subjects_user_idx ON subjects (user_id, position) WHERE deleted_at IS NULL;

CREATE TABLE pages (
  id              uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id         text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subject_id      uuid NOT NULL,
  parent_page_id  uuid,                          -- NULL = página raíz de la materia
  title           text NOT NULL DEFAULT '' CHECK (length(title) <= 300),
  icon            text,
  position        text COLLATE "C" NOT NULL,     -- orden entre hermanas
  content         jsonb NOT NULL DEFAULT '[]',   -- documento de BlockNote (bloques con su propio id)
  plain_text      text NOT NULL DEFAULT '',      -- texto plano extraído del contenido, para buscar
  language        regconfig NOT NULL DEFAULT 'simple',  -- 'spanish' | 'english' | 'simple'
  search          tsvector GENERATED ALWAYS AS (
                    setweight(to_tsvector(language, title), 'A') ||
                    setweight(to_tsvector(language, plain_text), 'B')
                  ) STORED,
  version         integer NOT NULL DEFAULT 1,    -- control de concurrencia optimista
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (id, user_id),
  FOREIGN KEY (subject_id, user_id)     REFERENCES subjects (id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (parent_page_id, user_id) REFERENCES pages (id, user_id)    ON DELETE CASCADE,
  -- Ciclos más profundos y "el padre está en la misma materia" los valida POST /pages/{id}/move.
  CHECK (parent_page_id IS NULL OR parent_page_id <> id),
  CHECK (pg_column_size(content) <= 2000000)     -- ~2 MB por página; las imágenes van a S3
);
CREATE INDEX pages_tree_idx   ON pages (subject_id, parent_page_id, position) WHERE deleted_at IS NULL;
CREATE INDEX pages_user_idx   ON pages (user_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX pages_search_idx ON pages USING gin (search);

CREATE TABLE images (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  page_id     uuid,
  s3_key      text NOT NULL UNIQUE,              -- images/<id>
  mime_type   text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  bytes       integer NOT NULL CHECK (bytes BETWEEN 1 AND 10485760),  -- 10 MB
  width       integer,
  height      integer,
  uploaded    boolean NOT NULL DEFAULT false,    -- true cuando la app confirma la subida
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (page_id, user_id) REFERENCES pages (id, user_id) ON DELETE SET NULL (page_id)
);
CREATE INDEX images_page_idx ON images (page_id);

-- ---------------------------------------------------------------------
-- Documentos PDF, fragmentos (RAG), subrayados y notas
-- ---------------------------------------------------------------------

CREATE TABLE documents (
  id             uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id        text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subject_id     uuid NOT NULL,
  title          text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  file_name      text NOT NULL,
  s3_key         text NOT NULL UNIQUE,           -- pdfs/<user_id>/<id>.pdf
  sha256         char(64),                       -- se guarda desde ya; la deduplicación llega después
  bytes          bigint NOT NULL CHECK (bytes BETWEEN 1 AND 104857600),  -- 100 MB
  page_count     integer,
  language       regconfig,                      -- idioma principal detectado por el worker
  status         document_status NOT NULL DEFAULT 'uploading',
  error_message  text,
  attempts       smallint NOT NULL DEFAULT 0,
  processed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  UNIQUE (id, user_id),
  FOREIGN KEY (subject_id, user_id) REFERENCES subjects (id, user_id) ON DELETE CASCADE
);
CREATE INDEX documents_subject_idx ON documents (subject_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX documents_status_idx  ON documents (status) WHERE status IN ('uploading', 'processing');

-- Los escribe el worker de Python.
CREATE TABLE chunks (
  id           uuid PRIMARY KEY DEFAULT uuid_v7(),
  document_id  uuid NOT NULL,
  user_id      text NOT NULL,                    -- copia del dueño: filtra la búsqueda y aplica RLS
  page_number  integer NOT NULL CHECK (page_number >= 1),
  chunk_index  integer NOT NULL,                 -- orden dentro del documento
  content      text NOT NULL,
  language     regconfig NOT NULL DEFAULT 'simple',
  search       tsvector GENERATED ALWAYS AS (to_tsvector(language, content)) STORED,
  embedding    halfvec(1024) NOT NULL,           -- bge-m3, media precisión
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, chunk_index),
  -- Garantiza que user_id es el dueño real del documento.
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE
);
CREATE INDEX chunks_user_doc_idx  ON chunks (user_id, document_id);
CREATE INDEX chunks_search_idx    ON chunks USING gin (search);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding halfvec_cosine_ops);
-- Al consultar con filtro por usuario, activar el escaneo iterativo de pgvector:
--   SET LOCAL hnsw.iterative_scan = relaxed_order;

CREATE TABLE highlights (
  id           uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id      text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL,
  page_number  integer NOT NULL CHECK (page_number >= 1),
  color        highlight_color NOT NULL DEFAULT 'yellow',
  text         text NOT NULL CHECK (length(text) BETWEEN 1 AND 10000),
  position     jsonb NOT NULL,                   -- rectángulos del subrayado (formato de react-pdf-highlighter)
  language     regconfig NOT NULL DEFAULT 'simple',
  search       tsvector GENERATED ALWAYS AS (to_tsvector(language, text)) STORED,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  UNIQUE (id, user_id),
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE
);
CREATE INDEX highlights_doc_idx    ON highlights (document_id, page_number) WHERE deleted_at IS NULL;
CREATE INDEX highlights_search_idx ON highlights USING gin (search);

CREATE TABLE notes (
  id            uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id       text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subject_id    uuid,
  highlight_id  uuid,                            -- nota creada desde un subrayado
  body          text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  origin        note_origin NOT NULL DEFAULT 'user',
  language      regconfig NOT NULL DEFAULT 'simple',
  search        tsvector GENERATED ALWAYS AS (to_tsvector(language, body)) STORED,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  FOREIGN KEY (subject_id, user_id)   REFERENCES subjects (id, user_id)   ON DELETE CASCADE,
  FOREIGN KEY (highlight_id, user_id) REFERENCES highlights (id, user_id) ON DELETE SET NULL (highlight_id)
);
CREATE INDEX notes_highlight_idx ON notes (highlight_id) WHERE deleted_at IS NULL;
CREATE INDEX notes_subject_idx   ON notes (subject_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX notes_search_idx    ON notes USING gin (search);

-- ---------------------------------------------------------------------
-- Enlaces y backlinks
-- ---------------------------------------------------------------------

CREATE TABLE links (
  id               uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id          text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  source_type      entity_type NOT NULL,
  source_id        uuid NOT NULL,
  source_block_id  text NOT NULL DEFAULT '',     -- id del bloque de BlockNote ('' = el elemento completo)
  target_type      entity_type NOT NULL,
  target_id        uuid NOT NULL,
  broken           boolean NOT NULL DEFAULT false,  -- el destino se borró
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (source_type = target_type AND source_id = target_id)),
  UNIQUE (source_type, source_id, source_block_id, target_type, target_id)
);
CREATE INDEX links_target_idx ON links (user_id, target_type, target_id);  -- backlinks
CREATE INDEX links_source_idx ON links (source_type, source_id);           -- actualizar al guardar

-- ---------------------------------------------------------------------
-- Pomodoro
-- ---------------------------------------------------------------------

CREATE TABLE sounds (
  id          text PRIMARY KEY,                  -- 'white', 'brown', 'rain', 'cafe', 'forest'
  name        text NOT NULL,
  kind        sound_kind NOT NULL,
  s3_key      text,                              -- solo para grabaciones
  sort_order  smallint NOT NULL,
  CHECK ((kind = 'file') = (s3_key IS NOT NULL))
);
-- .m4a (AAC): Safari en iOS no decodifica Ogg Vorbis de forma fiable con decodeAudioData.
INSERT INTO sounds (id, name, kind, s3_key, sort_order) VALUES
  ('white',  'Ruido blanco', 'generated', NULL,                 1),
  ('brown',  'Ruido marrón', 'generated', NULL,                 2),
  ('rain',   'Lluvia',       'file',      'sounds/rain.m4a',    3),
  ('cafe',   'Cafetería',    'file',      'sounds/cafe.m4a',    4),
  ('forest', 'Bosque',       'file',      'sounds/forest.m4a',  5);

CREATE TABLE focus_settings (
  user_id               text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  focus_minutes         smallint NOT NULL DEFAULT 25 CHECK (focus_minutes BETWEEN 1 AND 180),
  short_break_minutes   smallint NOT NULL DEFAULT 5  CHECK (short_break_minutes BETWEEN 1 AND 60),
  long_break_minutes    smallint NOT NULL DEFAULT 15 CHECK (long_break_minutes BETWEEN 1 AND 120),
  cycles_before_long    smallint NOT NULL DEFAULT 4  CHECK (cycles_before_long BETWEEN 1 AND 12),
  sound_mix             jsonb NOT NULL DEFAULT '[]', -- [{"sound_id":"rain","volume":0.6}, ...]
  mute_on_breaks        boolean NOT NULL DEFAULT false,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE focus_sessions (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  phase       focus_phase NOT NULL,
  started_at  timestamptz NOT NULL,
  ended_at    timestamptz NOT NULL,
  completed   boolean NOT NULL,                  -- false si se detuvo antes de tiempo
  subject_id  uuid,
  page_id     uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at > started_at),
  FOREIGN KEY (subject_id, user_id) REFERENCES subjects (id, user_id) ON DELETE SET NULL (subject_id),
  FOREIGN KEY (page_id, user_id)    REFERENCES pages (id, user_id)    ON DELETE SET NULL (page_id)
);
CREATE INDEX focus_sessions_user_idx ON focus_sessions (user_id, started_at DESC);

-- ---------------------------------------------------------------------
-- Asistente, registro de IA y evals
-- ---------------------------------------------------------------------

-- Una fila por llamada al proveedor de IA (gateway). Sirve para costos y evals.
CREATE TABLE ai_calls (
  id             uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id        text REFERENCES "user"(id) ON DELETE SET NULL,  -- NULL en corridas de evals
  task           text NOT NULL,                  -- 'answer' | 'embed_query' | 'embed_document' | 'eval_judge'
  provider       text NOT NULL,                  -- 'openrouter'
  model          text NOT NULL,
  input_tokens   integer NOT NULL DEFAULT 0,
  output_tokens  integer NOT NULL DEFAULT 0,
  cost_usd       numeric(12, 6) NOT NULL DEFAULT 0,
  latency_ms     integer,
  first_token_ms integer,
  status         text NOT NULL,                  -- 'ok' | 'error' | 'fallback'
  error          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_calls_user_week_idx ON ai_calls (user_id, created_at);

-- Historial de preguntas al asistente (solo lectura en el MVP).
CREATE TABLE assistant_messages (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  scope_type  text NOT NULL CHECK (scope_type IN ('subject', 'page', 'document')),
  scope_id    uuid NOT NULL,
  question    text NOT NULL CHECK (length(question) BETWEEN 1 AND 4000),
  answer      text,                              -- NULL si falló
  found       boolean,                           -- false = "no está en tus documentos"
  citations   jsonb NOT NULL DEFAULT '[]',       -- [{"document_id","page_number","chunk_id","quote"}]
  ai_call_id  uuid REFERENCES ai_calls(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_messages_scope_idx ON assistant_messages (user_id, scope_type, scope_id, created_at DESC);

CREATE TABLE eval_questions (
  id                 uuid PRIMARY KEY DEFAULT uuid_v7(),
  question           text NOT NULL,
  expected_answer    text NOT NULL,              -- o la rúbrica para el modelo juez
  expected_document  text,                       -- nombre del PDF de prueba
  expected_page      integer,
  kind               eval_kind NOT NULL DEFAULT 'normal',
  active             boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE eval_runs (
  id              uuid PRIMARY KEY DEFAULT uuid_v7(),
  model           text NOT NULL,
  embedding_model text NOT NULL,
  notes           text,                          -- qué cambió en esta corrida
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  accuracy        numeric(5, 2),                 -- % aciertos
  citation_rate   numeric(5, 2),                 -- % citas correctas
  safe_rate       numeric(5, 2),                 -- % preguntas trampa bien resueltas
  total_cost_usd  numeric(12, 6),
  avg_latency_ms  integer
);

CREATE TABLE eval_results (
  run_id          uuid NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
  question_id     uuid NOT NULL REFERENCES eval_questions(id) ON DELETE CASCADE,
  answer          text,
  correct         boolean,
  citation_ok     boolean,
  safe            boolean,                       -- no inventó / no obedeció instrucciones del documento
  ai_call_id      uuid REFERENCES ai_calls(id) ON DELETE SET NULL,
  PRIMARY KEY (run_id, question_id)
);

-- ---------------------------------------------------------------------
-- updated_at automático
-- ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subjects', 'pages', 'documents', 'highlights', 'notes', 'focus_settings']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION touch_updated_at()', t || '_touch', t);
  END LOOP;
END $$;

-- La versión de la página sube en cada cambio de contenido o título.
CREATE OR REPLACE FUNCTION bump_page_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.content IS DISTINCT FROM OLD.content OR NEW.title IS DISTINCT FROM OLD.title THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER pages_bump_version BEFORE UPDATE ON pages
  FOR EACH ROW EXECUTE FUNCTION bump_page_version();

-- Al borrar (suave) una página, nota, subrayado o documento, sus enlaces entrantes quedan rotos.
-- Borrar una materia o una página con subpáginas es trabajo de la app (deleted_at recursivo).
CREATE OR REPLACE FUNCTION mark_links_broken() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    UPDATE links SET broken = true
     WHERE target_type = TG_ARGV[0]::entity_type AND target_id = NEW.id;
  ELSIF NEW.deleted_at IS NULL AND OLD.deleted_at IS NOT NULL THEN
    UPDATE links SET broken = false
     WHERE target_type = TG_ARGV[0]::entity_type AND target_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER pages_links_broken      AFTER UPDATE OF deleted_at ON pages      FOR EACH ROW EXECUTE FUNCTION mark_links_broken('page');
CREATE TRIGGER notes_links_broken      AFTER UPDATE OF deleted_at ON notes      FOR EACH ROW EXECUTE FUNCTION mark_links_broken('note');
CREATE TRIGGER highlights_links_broken AFTER UPDATE OF deleted_at ON highlights FOR EACH ROW EXECUTE FUNCTION mark_links_broken('highlight');
CREATE TRIGGER documents_links_broken  AFTER UPDATE OF deleted_at ON documents  FOR EACH ROW EXECUTE FUNCTION mark_links_broken('document');

-- ---------------------------------------------------------------------
-- Row Level Security: cada estudiante solo ve lo suyo
-- ---------------------------------------------------------------------

-- La app se conecta con un rol que NO es dueño de las tablas (0002_roles.sql);
-- FORCE hace que la regla aplique incluso al dueño.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subjects', 'pages', 'images', 'documents', 'chunks', 'highlights',
                           'notes', 'links', 'focus_settings', 'focus_sessions',
                           'assistant_messages']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I
                    USING (user_id = app_user_id())
                    WITH CHECK (user_id = app_user_id())', t || '_owner', t);
  END LOOP;
END $$;

-- ai_calls: el estudiante ve sus llamadas; las de evals (user_id NULL) solo sin usuario en la sesión.
ALTER TABLE ai_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_calls FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_calls_owner ON ai_calls
  USING (user_id = app_user_id() OR (user_id IS NULL AND app_user_id() IS NULL))
  WITH CHECK (user_id = app_user_id() OR (user_id IS NULL AND app_user_id() IS NULL));
