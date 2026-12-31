-- =====================================================================
-- Atril web, fase 1 · El libro es el centro (docs/plan-lectores.md).
-- `readings` pasa a ser el libro, con o sin PDF (`document_id`). `subjects` son las Salas: un libro puede estar en
-- varias o en ninguna (subject_readings), y ya no son dueñas de los PDF.
-- =====================================================================

-- El libro ----------------------------------------------------------------

-- pages_read es la página actual; page_offset, el punto dentro de ella (alto de página = 1, negativo si aún no llega arriba).
ALTER TABLE readings
  ADD COLUMN favorite     boolean NOT NULL DEFAULT false,
  ADD COLUMN page_offset  real NOT NULL DEFAULT 0 CHECK (page_offset BETWEEN -1 AND 1),
  ADD COLUMN last_read_at timestamptz,
  ADD COLUMN cover_color  text CHECK (cover_color ~ '^#[0-9a-f]{6}$');

CREATE TABLE subject_readings (
  subject_id  uuid NOT NULL,
  reading_id  uuid NOT NULL,
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject_id, reading_id),
  -- FK compuestas: las FK ignoran RLS, así que la Sala y el libro tienen que ser del mismo usuario.
  FOREIGN KEY (subject_id, user_id) REFERENCES subjects (id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (reading_id, user_id) REFERENCES readings (id, user_id) ON DELETE CASCADE
);
CREATE INDEX subject_readings_reading_idx ON subject_readings (reading_id);

-- Lo que ahora puede no tener Sala, o ser de un libro ------------------------

ALTER TABLE pages
  ALTER COLUMN subject_id DROP NOT NULL,
  ADD COLUMN reading_id uuid,
  ADD FOREIGN KEY (reading_id, user_id) REFERENCES readings (id, user_id) ON DELETE SET NULL (reading_id),
  ADD CONSTRAINT pages_one_place CHECK (num_nonnulls(subject_id, reading_id) <= 1);
CREATE INDEX pages_reading_idx ON pages (reading_id) WHERE deleted_at IS NULL;

ALTER TABLE flashcards ALTER COLUMN subject_id DROP NOT NULL;
ALTER TABLE quizzes    ALTER COLUMN subject_id DROP NOT NULL;

ALTER TABLE focus_sessions
  ADD COLUMN reading_id uuid,
  ADD FOREIGN KEY (reading_id, user_id) REFERENCES readings (id, user_id) ON DELETE SET NULL (reading_id);

-- Portada: la última imagen subida del libro.
ALTER TABLE images
  ADD COLUMN reading_id uuid,
  ADD FOREIGN KEY (reading_id, user_id) REFERENCES readings (id, user_id) ON DELETE SET NULL (reading_id),
  ADD CONSTRAINT images_one_owner CHECK (num_nonnulls(page_id, reading_id) <= 1);
CREATE INDEX images_reading_idx ON images (reading_id, created_at DESC) WHERE uploaded;

-- El asistente también pregunta a toda la biblioteca, que no tiene id.
ALTER TABLE assistant_messages
  DROP CONSTRAINT assistant_messages_scope_type_check,
  ALTER COLUMN scope_id DROP NOT NULL,
  ADD CONSTRAINT assistant_messages_scope_type_check CHECK (scope_type IN ('subject', 'page', 'document', 'library')),
  ADD CONSTRAINT assistant_messages_scope_id_check CHECK ((scope_type = 'library') = (scope_id IS NULL));

-- Conversión de los datos ---------------------------------------------------

-- Sin FORCE un momento, para que el dueño de las tablas vea las filas aunque no sea superusuario; y sin los triggers,
-- para que mover datos no cambie el updated_at de nada.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subjects', 'documents', 'readings', 'highlights', 'flashcards', 'quizzes', 'notes', 'reading_log']
  LOOP
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I DISABLE TRIGGER USER', t);
  END LOOP;
END $$;

-- Una lectura viva cuyo PDF está en la papelera sigue como libro sin PDF.
UPDATE readings r SET document_id = NULL, total_pages = coalesce(r.total_pages, nullif(greatest(d.page_count, r.pages_read), 0))
  FROM documents d WHERE d.id = r.document_id AND r.deleted_at IS NULL AND d.deleted_at IS NOT NULL;

-- Un PDF, un libro: queda la lectura más reciente, que recibe lo de las demás antes de que vayan a la papelera.
CREATE TEMP TABLE same_book ON COMMIT DROP AS
SELECT id, first_value(id) OVER w AS keep_id, row_number() OVER w AS n
  FROM readings WHERE document_id IS NOT NULL AND deleted_at IS NULL
WINDOW w AS (PARTITION BY document_id ORDER BY updated_at DESC, id DESC);
-- Sin total_pages: el del PDF se aplica abajo, y el de esta lectura podría ser menor que la página de otra.
UPDATE readings r SET total_pages = NULL, pages_read = x.pages_read, status = x.status,
       target_date = coalesce(r.target_date, x.target_date), author = coalesce(r.author, x.author)
  FROM (SELECT b.keep_id, max(o.pages_read) AS pages_read, max(o.status) AS status,
               (array_agg(o.target_date ORDER BY b.n) FILTER (WHERE o.target_date IS NOT NULL))[1] AS target_date,
               (array_agg(o.author ORDER BY b.n) FILTER (WHERE o.author IS NOT NULL))[1] AS author
          FROM same_book b JOIN readings o ON o.id = b.id GROUP BY b.keep_id HAVING count(*) > 1) x
 WHERE r.id = x.keep_id;
UPDATE reading_log l SET reading_id = b.keep_id FROM same_book b WHERE b.id = l.reading_id AND b.n > 1;
UPDATE readings r SET deleted_at = now() FROM same_book b WHERE b.id = r.id AND b.n > 1;
CREATE UNIQUE INDEX readings_document_idx ON readings (document_id, user_id) WHERE deleted_at IS NULL;

-- El número de páginas de un libro con PDF es el del PDF, y las citas usan el título del libro.
UPDATE readings r SET total_pages = NULL, pages_read = least(r.pages_read, coalesce(d.page_count, r.pages_read))
  FROM documents d WHERE d.id = r.document_id AND r.deleted_at IS NULL;
UPDATE documents d SET title = r.title
  FROM readings r WHERE r.document_id = d.id AND r.deleted_at IS NULL AND d.title <> r.title;

-- Cada PDF vivo sin libro recibe el suyo, con el mismo id. position: índices fraccionales seguidos ('c' + 3 dígitos en base 62).
INSERT INTO readings (id, user_id, document_id, title, position, created_at, updated_at)
SELECT d.id, d.user_id, d.id, d.title,
       'c' || substr(a.d, (d.n / 3844 % 62)::int + 1, 1) || substr(a.d, (d.n / 62 % 62)::int + 1, 1) || substr(a.d, (d.n % 62)::int + 1, 1),
       d.created_at, d.updated_at
  FROM (SELECT *, row_number() OVER (PARTITION BY user_id ORDER BY created_at, id) AS n FROM documents
         WHERE deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM readings r WHERE r.document_id = documents.id AND r.deleted_at IS NULL)) d,
       (SELECT '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' AS d) a;

-- La materia del PDF y la de la lectura pasan a ser Salas del libro.
INSERT INTO subject_readings (subject_id, reading_id, user_id)
SELECT s.id, x.reading_id, s.user_id
  FROM (SELECT r.id AS reading_id, r.subject_id FROM readings r WHERE r.deleted_at IS NULL
        UNION SELECT b.keep_id, r.subject_id FROM same_book b JOIN readings r ON r.id = b.id
        UNION SELECT r.id, d.subject_id FROM readings r JOIN documents d ON d.id = r.document_id WHERE r.deleted_at IS NULL) x
  JOIN subjects s ON s.id = x.subject_id AND s.deleted_at IS NULL;

-- Lo que nace de un subrayado ya no guarda la materia: la dice su libro. Lo de una materia en la papelera se queda igual,
-- para que no reaparezca lo que se borró con ella.
UPDATE flashcards t SET subject_id = NULL FROM subjects s WHERE s.id = t.subject_id AND s.deleted_at IS NULL AND t.highlight_id IS NOT NULL;
UPDATE quizzes    t SET subject_id = NULL FROM subjects s WHERE s.id = t.subject_id AND s.deleted_at IS NULL AND t.highlight_id IS NOT NULL;
UPDATE notes      t SET subject_id = NULL FROM subjects s WHERE s.id = t.subject_id AND s.deleted_at IS NULL AND t.highlight_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subjects', 'documents', 'readings', 'highlights', 'flashcards', 'quizzes', 'notes', 'reading_log']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE TRIGGER USER', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- La materia deja de ser la dueña ---------------------------------------------

ALTER TABLE documents DROP COLUMN subject_id;
ALTER TABLE readings  DROP COLUMN subject_id;
CREATE INDEX documents_user_idx ON documents (user_id, created_at DESC) WHERE deleted_at IS NULL;

ALTER TABLE subject_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE subject_readings FORCE ROW LEVEL SECURITY;
CREATE POLICY subject_readings_owner ON subject_readings USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON subject_readings TO study_app;
