-- =====================================================================
-- Fase 2 · Agenda: tareas, exámenes y lecturas (docs/plan-fase2.md)
-- Fechas como día local (date) y hora local (time), sin zona: una entrega
-- "el 3 de diciembre" es ese día en cualquier zona horaria.
-- =====================================================================

CREATE TYPE task_kind      AS ENUM ('task', 'exam');
CREATE TYPE task_status    AS ENUM ('todo', 'doing', 'done');
CREATE TYPE reading_status AS ENUM ('to_read', 'reading', 'done');

CREATE TABLE tasks (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subject_id  uuid,
  kind        task_kind NOT NULL,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  notes       text NOT NULL DEFAULT '' CHECK (length(notes) <= 20000),
  due_date    date,
  due_time    time,
  status      task_status NOT NULL DEFAULT 'todo',
  position    text COLLATE "C" NOT NULL,          -- orden dentro de su columna del tablero
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (due_time IS NULL OR due_date IS NOT NULL),
  -- FK compuesta: las FK ignoran RLS, así que la materia tiene que ser del mismo usuario.
  FOREIGN KEY (subject_id, user_id) REFERENCES subjects (id, user_id) ON DELETE SET NULL (subject_id)
);
CREATE INDEX tasks_due_idx   ON tasks (user_id, due_date) WHERE deleted_at IS NULL;
CREATE INDEX tasks_board_idx ON tasks (user_id, status, position) WHERE deleted_at IS NULL;

CREATE TABLE readings (
  id           uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id      text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subject_id   uuid,
  document_id  uuid,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  author       text CHECK (length(author) <= 300),
  total_pages  integer CHECK (total_pages >= 1),
  pages_read   integer NOT NULL DEFAULT 0 CHECK (pages_read >= 0),
  status       reading_status NOT NULL DEFAULT 'to_read',
  target_date  date,
  position     text COLLATE "C" NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  CHECK (total_pages IS NULL OR pages_read <= total_pages),
  FOREIGN KEY (subject_id, user_id)  REFERENCES subjects (id, user_id)  ON DELETE SET NULL (subject_id),
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE SET NULL (document_id)
);
CREATE INDEX readings_target_idx ON readings (user_id, target_date) WHERE deleted_at IS NULL;
CREATE INDEX readings_board_idx  ON readings (user_id, status, position) WHERE deleted_at IS NULL;

CREATE TRIGGER tasks_touch    BEFORE UPDATE ON tasks    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER readings_touch BEFORE UPDATE ON readings FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Row Level Security: cada estudiante solo ve lo suyo (FORCE: también el dueño de las tablas).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tasks', 'readings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())', t || '_owner', t);
  END LOOP;
END $$;

-- 0002_roles.sql da permisos sobre las tablas que existían entonces; las nuevas los necesitan aparte.
GRANT SELECT, INSERT, UPDATE, DELETE ON tasks, readings TO study_app;
