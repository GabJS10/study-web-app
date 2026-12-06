-- =====================================================================
-- Fase 7 · Memoria y página Hoy (docs/plan-fase7.md).
-- Los recuerdos los escribe solo el estudiante. El dominio por tema y Hoy se calculan al vuelo, sin tablas derivadas.
-- =====================================================================

CREATE TYPE memory_kind AS ENUM ('preference', 'goal');

CREATE TABLE memories (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  kind        memory_kind NOT NULL,
  text        text NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX memories_user_idx ON memories (user_id, created_at) WHERE deleted_at IS NULL;
CREATE TRIGGER memories_touch BEFORE UPDATE ON memories FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Dominio (últimos 30 días) y racha leen repasos e intentos por usuario y fecha. tasks (user_id, due_date) ya existe (0003).
CREATE INDEX flashcard_reviews_user_idx ON flashcard_reviews (user_id, reviewed_at);
CREATE INDEX quiz_attempts_user_idx     ON quiz_attempts (user_id, created_at);

-- Row Level Security: cada estudiante solo ve lo suyo (FORCE: también el dueño de las tablas).
ALTER TABLE memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE memories FORCE ROW LEVEL SECURITY;
CREATE POLICY memories_owner ON memories USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

-- 0002_roles.sql da permisos sobre las tablas que existían entonces; las nuevas los necesitan aparte.
GRANT SELECT, INSERT, UPDATE, DELETE ON memories TO study_app;
