-- =====================================================================
-- Clave propia de OpenRouter (docs/plan-mejoras-2.md, bloque C).
-- =====================================================================

-- Cifrada con AES-256-GCM (web/lib/ai-key.ts y worker/src/worker/clave.py). El secreto está solo en el entorno.
CREATE TABLE ai_keys (
  user_id       text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  encrypted     bytea NOT NULL CHECK (octet_length(encrypted) > 28),   -- nonce (12) + texto cifrado + etiqueta (16)
  last4         text NOT NULL CHECK (length(last4) = 4),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER ai_keys_touch BEFORE UPDATE ON ai_keys FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE ai_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_keys_owner ON ai_keys USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_keys TO study_app;

-- Un PDF se prepara en dos pasos: el texto (status) y los vectores (vectors). Sin clave se queda en el primero.
ALTER TABLE chunks ALTER COLUMN embedding DROP NOT NULL;
CREATE TYPE vectors_status AS ENUM ('pending', 'no_key', 'ready', 'error');
ALTER TABLE documents ADD COLUMN vectors vectors_status NOT NULL DEFAULT 'pending';
-- Los que ya están listos tienen sus vectores: nadie los vuelve a pagar. Sin FORCE un momento, para que el dueño de la
-- tabla los vea aunque no sea superusuario.
ALTER TABLE documents NO FORCE ROW LEVEL SECURITY;
UPDATE documents SET vectors = 'ready' WHERE status = 'ready';
ALTER TABLE documents FORCE ROW LEVEL SECURITY;

-- El worker busca los fragmentos que faltan, lote por lote.
CREATE INDEX chunks_pending_idx ON chunks (document_id, chunk_index) WHERE embedding IS NULL;
