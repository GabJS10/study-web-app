-- Pruebas del esquema. Se corren conectadas como study_app (el rol de la app), sobre study_test,
-- con `make test`. Cada bloque DO es una transacción: set_config(..., true) vale solo dentro de él.
-- Si un ASSERT falla, psql se detiene (ON_ERROR_STOP) y `make test` falla.

\set QUIET on
SET client_min_messages = notice;

-- Datos base: dos usuarios. "user" no tiene RLS (lo maneja Better Auth).
INSERT INTO "user" (id, name, email, "emailVerified") VALUES
  ('ua', 'Ana',   'ana@test.local',   false),
  ('ub', 'Bruno', 'bruno@test.local', false);

DO $$
BEGIN
  ASSERT current_user = 'study_app', 'las pruebas deben correr como study_app';
  ASSERT NOT (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = current_user),
    'study_app no debe saltarse RLS';
  RAISE NOTICE 'ok: rol study_app sin BYPASSRLS';
END $$;

DO $$
DECLARE u text := uuid_v7()::text;
BEGIN
  ASSERT substr(u, 15, 1) = '7', 'uuid_v7 debe ser versión 7: ' || u;
  ASSERT substr(u, 20, 1) IN ('8', '9', 'a', 'b'), 'uuid_v7 debe tener variante RFC 4122: ' || u;
  RAISE NOTICE 'ok: uuid_v7';
END $$;

-- Datos de Ana (con su usuario en la sesión).
DO $$
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  INSERT INTO subjects (id, user_id, name, position) VALUES
    ('00000000-0000-7000-8000-00000000a001', 'ua', 'Costos', 'a0');
  INSERT INTO pages (id, user_id, subject_id, title, position, plain_text, language) VALUES
    ('00000000-0000-7000-8000-00000000a101', 'ua', '00000000-0000-7000-8000-00000000a001',
     'Punto de equilibrio', 'a0', 'Los subrayados del capítulo cuatro', 'spanish'),
    ('00000000-0000-7000-8000-00000000a102', 'ua', '00000000-0000-7000-8000-00000000a001',
     'Exam notes', 'a1', 'Studying fixed costs for the exam', 'english');
  INSERT INTO documents (id, user_id, title, file_name, s3_key, bytes) VALUES
    ('00000000-0000-7000-8000-00000000a201', 'ua',
     'Capítulo 4', 'cap4.pdf', 'pdfs/ua/cap4.pdf', 1000);
  -- Su libro (0014), en la Sala de Ana.
  INSERT INTO readings (id, user_id, document_id, title, position) VALUES
    ('00000000-0000-7000-8000-00000000a201', 'ua', '00000000-0000-7000-8000-00000000a201', 'Capítulo 4', 'a0');
  INSERT INTO subject_readings (user_id, subject_id, reading_id) VALUES
    ('ua', '00000000-0000-7000-8000-00000000a001', '00000000-0000-7000-8000-00000000a201');
END $$;

DO $$
DECLARE v int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  UPDATE pages SET title = 'Punto de equilibrio (v2)' WHERE id = '00000000-0000-7000-8000-00000000a101'
    RETURNING version INTO v;
  ASSERT v = 2, 'la versión debe subir de 1 a 2 al cambiar el título, quedó ' || v;
  UPDATE pages SET icon = '📘' WHERE id = '00000000-0000-7000-8000-00000000a101' RETURNING version INTO v;
  ASSERT v = 2, 'cambiar solo el icono no debe subir la versión';
  RAISE NOTICE 'ok: versión de página';
END $$;

DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  -- La consulta de búsqueda de 00.1: diccionarios de español e inglés a la vez.
  SELECT count(*) INTO n FROM pages,
    (SELECT websearch_to_tsquery('spanish', 'subrayado') || websearch_to_tsquery('english', 'subrayado') AS q) s
  WHERE deleted_at IS NULL AND search @@ q;
  ASSERT n = 1, '"subrayado" debe encontrar el texto en español con "subrayados", encontró ' || n;
  SELECT count(*) INTO n FROM pages,
    (SELECT websearch_to_tsquery('spanish', 'study') || websearch_to_tsquery('english', 'study') AS q) s
  WHERE deleted_at IS NULL AND search @@ q;
  ASSERT n = 1, '"study" debe encontrar el texto en inglés con "Studying", encontró ' || n;
  RAISE NOTICE 'ok: búsqueda en español e inglés';
END $$;

DO $$
DECLARE b boolean;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  INSERT INTO links (user_id, source_type, source_id, target_type, target_id) VALUES
    ('ua', 'page', '00000000-0000-7000-8000-00000000a101', 'page', '00000000-0000-7000-8000-00000000a102');
  UPDATE pages SET deleted_at = now() WHERE id = '00000000-0000-7000-8000-00000000a102';
  SELECT broken INTO b FROM links WHERE target_id = '00000000-0000-7000-8000-00000000a102';
  ASSERT b, 'al borrar la página destino el enlace debe quedar roto';
  UPDATE pages SET deleted_at = NULL WHERE id = '00000000-0000-7000-8000-00000000a102';
  SELECT broken INTO b FROM links WHERE target_id = '00000000-0000-7000-8000-00000000a102';
  ASSERT NOT b, 'al restaurar la página el enlace debe dejar de estar roto';
  RAISE NOTICE 'ok: enlaces rotos al borrar y restaurar';
END $$;

-- Aislamiento: Bruno no ve ni escribe nada de Ana.
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ub', true);
  SELECT count(*) INTO n FROM pages;
  ASSERT n = 0, 'Bruno no debe ver páginas de Ana, ve ' || n;
  SELECT count(*) INTO n FROM links;
  ASSERT n = 0, 'Bruno no debe ver enlaces de Ana';
  BEGIN
    INSERT INTO subjects (user_id, name, position) VALUES ('ua', 'Intruso', 'z0');
    ASSERT false, 'Bruno no debe poder insertar filas a nombre de Ana';
  EXCEPTION WHEN insufficient_privilege THEN NULL;  -- 42501: viola la política de RLS
  END;
  UPDATE pages SET title = 'hackeado' WHERE id = '00000000-0000-7000-8000-00000000a101';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'Bruno no debe poder modificar páginas de Ana';
  RAISE NOTICE 'ok: RLS entre usuarios';
END $$;

DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', '', true);
  SELECT count(*) INTO n FROM subjects;
  ASSERT n = 0, 'sin usuario en la sesión no se debe ver nada';
  RAISE NOTICE 'ok: sin app.user_id no se ve nada';
END $$;

-- FK compuestas: Bruno conoce el UUID de la materia de Ana, pero no puede colgarle filas suyas.
DO $$
BEGIN
  PERFORM set_config('app.user_id', 'ub', true);
  INSERT INTO subjects (id, user_id, name, position) VALUES
    ('00000000-0000-7000-8000-00000000b001', 'ub', 'Propia', 'a0');
  BEGIN
    INSERT INTO pages (user_id, subject_id, position) VALUES
      ('ub', '00000000-0000-7000-8000-00000000a001', 'a0');
    ASSERT false, 'una página de Bruno no debe poder apuntar a la materia de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO pages (user_id, subject_id, parent_page_id, position) VALUES
      ('ub', '00000000-0000-7000-8000-00000000b001', '00000000-0000-7000-8000-00000000a101', 'a0');
    ASSERT false, 'una página de Bruno no debe poder tener como padre una página de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO chunks (document_id, user_id, page_number, chunk_index, content, embedding) VALUES
      ('00000000-0000-7000-8000-00000000a201', 'ub', 1, 0, 'x', array_fill(0.1::real, ARRAY[1024])::halfvec);
    ASSERT false, 'un fragmento no debe poder tener un user_id distinto al dueño del documento';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  RAISE NOTICE 'ok: FK entre usuarios rechazadas';
END $$;

DO $$
BEGIN
  PERFORM set_config('app.user_id', 'ub', true);
  BEGIN
    INSERT INTO sounds (id, name, kind, sort_order) VALUES ('x', 'x', 'generated', 9);
    ASSERT false, 'la app no debe poder escribir en sounds';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  ASSERT (SELECT count(*) FROM sounds WHERE s3_key LIKE '%.m4a') = 3, 'las 3 grabaciones deben ser .m4a';
  RAISE NOTICE 'ok: sounds de solo lectura para la app';
END $$;

-- RAG: HNSW real con filtro por usuario y escaneo iterativo.
DO $$
DECLARE
  plan text := '';
  r record;
  first_page int;
  n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  -- 300 fragmentos de Ana con vectores distintos; el de chunk_index 42 es el que se busca.
  INSERT INTO chunks (document_id, user_id, page_number, chunk_index, content, embedding)
  SELECT '00000000-0000-7000-8000-00000000a201', 'ua', 1 + k / 10, k, 'fragmento ' || k,
         (SELECT array_agg(sin(k * 0.37 + i * 0.011)::real ORDER BY i) FROM generate_series(1, 1024) i)::halfvec
  FROM generate_series(0, 299) k;

  PERFORM set_config('hnsw.iterative_scan', 'relaxed_order', true);
  -- Con 300 filas sin ANALYZE (study_app no es dueño y no puede correrlo) el planificador prefiere
  -- ordenar a mano; se apagan esas rutas para comprobar que el HNSW sirve con el filtro de RLS.
  PERFORM set_config('enable_seqscan', 'off', true);
  PERFORM set_config('enable_sort', 'off', true);

  FOR r IN EXECUTE $q$
    EXPLAIN SELECT c.id FROM chunks c JOIN documents d ON d.id = c.document_id
    WHERE EXISTS (SELECT 1 FROM subject_readings sr WHERE sr.subject_id = '00000000-0000-7000-8000-00000000a001' AND sr.reading_id = (SELECT b.id FROM readings b WHERE b.document_id = d.id AND b.deleted_at IS NULL)) AND d.deleted_at IS NULL
    ORDER BY c.embedding <=> (SELECT embedding FROM chunks WHERE chunk_index = 42) LIMIT 30 $q$
  LOOP plan := plan || r."QUERY PLAN" || E'\n'; END LOOP;
  ASSERT plan LIKE '%chunks_embedding_idx%', E'la consulta RAG debe usar el índice HNSW:\n' || plan;

  SELECT c.page_number INTO first_page FROM chunks c JOIN documents d ON d.id = c.document_id
  WHERE EXISTS (SELECT 1 FROM subject_readings sr WHERE sr.subject_id = '00000000-0000-7000-8000-00000000a001' AND sr.reading_id = (SELECT b.id FROM readings b WHERE b.document_id = d.id AND b.deleted_at IS NULL)) AND d.deleted_at IS NULL
  ORDER BY c.embedding <=> (SELECT embedding FROM chunks WHERE chunk_index = 42) LIMIT 1;
  ASSERT first_page = 5, 'el fragmento más parecido debe ser el mismo (página 5), dio ' || first_page;

  PERFORM set_config('app.user_id', 'ub', true);
  SELECT count(*) INTO n FROM (
    SELECT 1 FROM chunks ORDER BY embedding <=> array_fill(0.1::real, ARRAY[1024])::halfvec LIMIT 30) x;
  ASSERT n = 0, 'Bruno no debe recibir fragmentos de Ana en la búsqueda vectorial';
  RAISE NOTICE 'ok: búsqueda HNSW con filtro y escaneo iterativo';
END $$;

-- Agenda (0003): RLS, FK compuestas y reglas de tareas y lecturas.
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  INSERT INTO tasks (id, user_id, subject_id, kind, title, due_date, position) VALUES
    ('00000000-0000-7000-8000-00000000a301', 'ua', '00000000-0000-7000-8000-00000000a001', 'exam', 'Parcial 2', '2026-12-03', 'a0');
  INSERT INTO readings (id, user_id, title, total_pages, pages_read, position) VALUES
    ('00000000-0000-7000-8000-00000000a401', 'ua', 'Cap. 4', 38, 12, 'a0');
  BEGIN
    INSERT INTO tasks (user_id, kind, title, due_time, position) VALUES ('ua', 'task', 'Sin día', '10:00', 'a1');
    ASSERT false, 'due_time sin due_date debe fallar';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE readings SET pages_read = 39 WHERE id = '00000000-0000-7000-8000-00000000a401';
    ASSERT false, 'pages_read mayor que total_pages debe fallar';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  PERFORM set_config('app.user_id', 'ub', true);
  SELECT (SELECT count(*) FROM tasks) + (SELECT count(*) FROM readings) INTO n;
  ASSERT n = 0, 'Bruno no debe ver tareas ni lecturas de Ana';
  UPDATE tasks SET title = 'hackeado' WHERE id = '00000000-0000-7000-8000-00000000a301';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'Bruno no debe poder cambiar una tarea de Ana';
  BEGIN
    INSERT INTO tasks (user_id, kind, title, position) VALUES ('ua', 'task', 'a nombre de Ana', 'a0');
    ASSERT false, 'Bruno no debe poder insertar tareas a nombre de Ana';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO tasks (user_id, subject_id, kind, title, position) VALUES
      ('ub', '00000000-0000-7000-8000-00000000a001', 'task', 'x', 'a0');
    ASSERT false, 'una tarea de Bruno no debe poder apuntar a la materia de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO readings (user_id, document_id, title, position) VALUES
      ('ub', '00000000-0000-7000-8000-00000000a201', 'x', 'a0');
    ASSERT false, 'una lectura de Bruno no debe poder apuntar al documento de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  RAISE NOTICE 'ok: agenda (RLS, FK entre usuarios, due_time y pages_read)';
END $$;

-- Libros (0014): Salas de un libro solo del dueño, un libro por PDF y un solo lugar por página.
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  BEGIN
    INSERT INTO readings (user_id, document_id, title, position) VALUES ('ua', '00000000-0000-7000-8000-00000000a201', 'Otro', 'a1');
    ASSERT false, 'un PDF no debe tener dos libros vivos';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO pages (user_id, subject_id, reading_id, position) VALUES
      ('ua', '00000000-0000-7000-8000-00000000a001', '00000000-0000-7000-8000-00000000a401', 'a9');
    ASSERT false, 'una página no puede ser de una Sala y de un libro a la vez';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  PERFORM set_config('app.user_id', 'ub', true);
  SELECT count(*) INTO n FROM subject_readings;
  ASSERT n = 0, 'Bruno no debe ver los libros de las Salas de Ana';
  DELETE FROM subject_readings;
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'Bruno no debe poder sacar libros de las Salas de Ana';
  BEGIN
    INSERT INTO subject_readings (user_id, subject_id, reading_id) VALUES
      ('ua', '00000000-0000-7000-8000-00000000a001', '00000000-0000-7000-8000-00000000a401');
    ASSERT false, 'Bruno no debe poder escribir a nombre de Ana';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO subject_readings (user_id, subject_id, reading_id) VALUES
      ('ub', '00000000-0000-7000-8000-00000000b001', '00000000-0000-7000-8000-00000000a401');
    ASSERT false, 'Bruno no debe poder meter un libro de Ana en su Sala';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  RAISE NOTICE 'ok: libros y Salas (RLS, FK entre usuarios, un libro por PDF)';
END $$;

-- Fase 5: significados de los colores, solo del dueño.
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  INSERT INTO highlight_labels (user_id, labels) VALUES ('ua', '{"red": "Pregunta"}');
  PERFORM set_config('app.user_id', 'ub', true);
  SELECT count(*) INTO n FROM highlight_labels;
  ASSERT n = 0, 'Bruno no debe ver los significados de Ana';
  BEGIN
    INSERT INTO highlight_labels (user_id, labels) VALUES ('ua', '{}');
    ASSERT false, 'Bruno no debe poder escribir los significados de Ana';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO highlight_labels (user_id, labels) VALUES ('ub', '[]');
    ASSERT false, 'labels debe ser un objeto';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RAISE NOTICE 'ok: highlight_labels (RLS y forma)';
END $$;

-- Fase 6: flashcards y quizzes, solo del dueño; el origen no puede ser de otro usuario.
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  INSERT INTO flashcards (id, user_id, subject_id, front, back, page_id, origin) VALUES
    ('00000000-0000-7000-8000-00000000a601', 'ua', '00000000-0000-7000-8000-00000000a001', '¿Qué es?', 'Esto', '00000000-0000-7000-8000-00000000a101', 'ai');
  INSERT INTO quizzes (id, user_id, subject_id, title, questions) VALUES
    ('00000000-0000-7000-8000-00000000a701', 'ua', '00000000-0000-7000-8000-00000000a001', 'Quiz', '[{}]');
  BEGIN
    INSERT INTO flashcards (user_id, subject_id, front, back, page_id, highlight_id, origin) VALUES
      ('ua', '00000000-0000-7000-8000-00000000a001', 'f', 'b', '00000000-0000-7000-8000-00000000a101', '00000000-0000-7000-8000-00000000a101', 'ai');
    ASSERT false, 'una tarjeta no puede tener página y subrayado a la vez';
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO quizzes (user_id, subject_id, title, questions) VALUES ('ua', '00000000-0000-7000-8000-00000000a001', 'Vacío', '[]');
    ASSERT false, 'un quiz sin preguntas debe fallar';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  PERFORM set_config('app.user_id', 'ub', true);
  SELECT (SELECT count(*) FROM flashcards) + (SELECT count(*) FROM quizzes) INTO n;
  ASSERT n = 0, 'Bruno no debe ver tarjetas ni quizzes de Ana';
  BEGIN
    INSERT INTO flashcards (user_id, subject_id, front, back, origin) VALUES
      ('ub', '00000000-0000-7000-8000-00000000a001', 'f', 'b', 'manual');
    ASSERT false, 'una tarjeta de Bruno no debe poder apuntar a la materia de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO flashcards (user_id, subject_id, front, back, page_id, origin) VALUES
      ('ub', '00000000-0000-7000-8000-00000000b001', 'f', 'b', '00000000-0000-7000-8000-00000000a101', 'ai');
    ASSERT false, 'una tarjeta de Bruno no debe poder salir de una página de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO flashcard_reviews (user_id, flashcard_id, rating, reviewed_at, prev) VALUES
      ('ub', '00000000-0000-7000-8000-00000000a601', 3, now(), '{}');
    ASSERT false, 'Bruno no debe poder repasar una tarjeta de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO quiz_attempts (user_id, quiz_id, answers, score, total) VALUES
      ('ub', '00000000-0000-7000-8000-00000000a701', '[0]', 1, 1);
    ASSERT false, 'Bruno no debe poder responder un quiz de Ana';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  RAISE NOTICE 'ok: repaso (RLS, FK entre usuarios y CHECK)';
END $$;

-- Fase 7: recuerdos solo del dueño, largo de 1 a 500 y borrado en cascada con el usuario.
INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('uc', 'Caro', 'caro@test.local', false);
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  INSERT INTO memories (user_id, kind, text) VALUES ('ua', 'preference', 'Explícame con ejemplos');
  BEGIN
    INSERT INTO memories (user_id, kind, text) VALUES ('ua', 'goal', '');
    ASSERT false, 'un recuerdo vacío debe fallar';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO memories (user_id, kind, text) VALUES ('ua', 'goal', repeat('x', 501));
    ASSERT false, 'un recuerdo de más de 500 caracteres debe fallar';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO memories (user_id, kind, text) VALUES ('ub', 'goal', 'a nombre de otro');
    ASSERT false, 'Ana no debe poder escribir un recuerdo de Bruno';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('app.user_id', 'ub', true);
  SELECT count(*) INTO n FROM memories;
  ASSERT n = 0, 'Bruno no debe ver los recuerdos de Ana';
  UPDATE memories SET text = 'cambiado';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'Bruno no debe poder cambiar los recuerdos de Ana';

  PERFORM set_config('app.user_id', 'uc', true);
  INSERT INTO memories (user_id, kind, text) VALUES ('uc', 'goal', 'Aprobar');
  DELETE FROM "user" WHERE id = 'uc';
  SELECT count(*) INTO n FROM memories;
  ASSERT n = 0, 'los recuerdos se borran con el usuario';
  RAISE NOTICE 'ok: memorias (RLS, CHECK y cascada)';
END $$;

-- Fase 8: modelo de respuesta por usuario solo del dueño, largo de 3 a 200 y borrado en cascada; veredicto de las corridas.
INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('ud', 'Dani', 'dani@test.local', false);
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('app.user_id', 'ua', true);
  INSERT INTO ai_settings (user_id, answer_model) VALUES ('ua', 'openai/gpt-6-luna');
  BEGIN
    INSERT INTO ai_settings (user_id, answer_model) VALUES ('ub', 'openai/gpt-6-luna');
    ASSERT false, 'Ana no debe poder elegir el modelo de Bruno';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE ai_settings SET answer_model = 'ab' WHERE user_id = 'ua';
    ASSERT false, 'un modelo de menos de 3 caracteres debe fallar';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  PERFORM set_config('app.user_id', 'ub', true);
  SELECT count(*) INTO n FROM ai_settings;
  ASSERT n = 0, 'Bruno no debe ver el modelo de Ana';
  UPDATE ai_settings SET answer_model = 'otro/modelo';
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'Bruno no debe poder cambiar el modelo de Ana';

  PERFORM set_config('app.user_id', 'ud', true);
  INSERT INTO ai_settings (user_id, answer_model) VALUES ('ud', 'openai/gpt-6-luna');
  DELETE FROM "user" WHERE id = 'ud';
  SELECT count(*) INTO n FROM ai_settings;
  ASSERT n = 0, 'el modelo elegido se borra con el usuario';

  INSERT INTO eval_runs (model, embedding_model, passed) VALUES ('m/x', 'baai/bge-m3', true);
  SELECT count(*) INTO n FROM eval_runs WHERE passed;
  ASSERT n >= 1, 'eval_runs guarda el veredicto';
  DELETE FROM eval_runs WHERE model = 'm/x';
  RAISE NOTICE 'ok: ai_settings (RLS, CHECK y cascada) y eval_runs.passed';
END $$;

\echo 'schema.sql: todas las pruebas pasaron'
