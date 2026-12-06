-- =====================================================================
-- Fase 8 · Comparar y elegir modelos (docs/plan-fase8.md).
-- =====================================================================

-- Modelo de respuesta elegido por el estudiante (asistente y comandos). Solo vale si sigue aprobado por las evals.
CREATE TABLE ai_settings (
  user_id       text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  answer_model  text NOT NULL CHECK (length(answer_model) BETWEEN 3 AND 200),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER ai_settings_touch BEFORE UPDATE ON ai_settings FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_settings_owner ON ai_settings USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_settings TO study_app;

-- Veredicto de cada corrida, el mismo que imprime el script (null en las corridas anteriores a esta fase).
ALTER TABLE eval_runs ADD COLUMN passed boolean;

-- La última corrida de cada modelo se busca por modelo y fecha.
CREATE INDEX eval_runs_model_idx ON eval_runs (model, started_at DESC) WHERE finished_at IS NOT NULL;
