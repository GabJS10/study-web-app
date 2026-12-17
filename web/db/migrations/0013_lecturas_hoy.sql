-- =====================================================================
-- Páginas leídas por día (docs/plan-mejoras-3.md, bloque A): Hoy muestra cuánto se leyó hoy.
-- =====================================================================

-- Una fila por cada cambio de pages_read (la diferencia, puede ser negativa si se corrige). Solo se agrega: no se edita.
CREATE TABLE reading_log (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  reading_id  uuid NOT NULL REFERENCES readings(id) ON DELETE CASCADE,
  pages       integer NOT NULL CHECK (pages <> 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reading_log_day_idx ON reading_log (user_id, created_at);

ALTER TABLE reading_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_log FORCE ROW LEVEL SECURITY;
CREATE POLICY reading_log_owner ON reading_log USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
GRANT SELECT, INSERT ON reading_log TO study_app;
