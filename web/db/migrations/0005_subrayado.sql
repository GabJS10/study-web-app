-- =====================================================================
-- Fase 5 · Lector de PDF: significados editables de los colores del subrayado
-- (docs/plan-fase5.md). highlights, notes y links ya existen desde 0001.
-- =====================================================================

-- Una fila por usuario; sin fila, la API usa los valores por defecto (como focus_settings).
CREATE TABLE highlight_labels (
  user_id     text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  labels      jsonb NOT NULL CHECK (jsonb_typeof(labels) = 'object'),  -- { yellow, green, blue, red, purple }
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER highlight_labels_touch BEFORE UPDATE ON highlight_labels FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE highlight_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE highlight_labels FORCE ROW LEVEL SECURITY;
CREATE POLICY highlight_labels_owner ON highlight_labels USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

-- 0002_roles.sql da permisos sobre las tablas que existían entonces; las nuevas los necesitan aparte.
GRANT SELECT, INSERT, UPDATE, DELETE ON highlight_labels TO study_app;
