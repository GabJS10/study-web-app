-- =====================================================================
-- Fase 6 · Repaso: flashcards con FSRS y quizzes (docs/plan-fase6.md).
-- Las FK son compuestas (x_id, user_id): las FK ignoran RLS, así que el origen tiene que ser del mismo usuario.
-- =====================================================================

CREATE TABLE flashcards (
  id              uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id         text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subject_id      uuid NOT NULL,
  front           text NOT NULL CHECK (length(front) BETWEEN 1 AND 1000),
  back            text NOT NULL CHECK (length(back) BETWEEN 1 AND 4000),
  highlight_id    uuid,
  page_id         uuid,
  origin          text NOT NULL CHECK (origin IN ('ai', 'manual')),
  -- Estado FSRS (ts-fsrs): state 0 nueva, 1 aprendiendo, 2 repaso, 3 reaprendiendo.
  due             timestamptz NOT NULL DEFAULT now(),
  stability       double precision NOT NULL DEFAULT 0,
  difficulty      double precision NOT NULL DEFAULT 0,
  scheduled_days  integer NOT NULL DEFAULT 0,
  learning_steps  integer NOT NULL DEFAULT 0,
  reps            integer NOT NULL DEFAULT 0,
  lapses          integer NOT NULL DEFAULT 0,
  state           smallint NOT NULL DEFAULT 0 CHECK (state BETWEEN 0 AND 3),
  last_review     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  UNIQUE (id, user_id),
  CHECK (num_nonnulls(highlight_id, page_id) <= 1),
  FOREIGN KEY (subject_id, user_id)   REFERENCES subjects (id, user_id)   ON DELETE CASCADE,
  FOREIGN KEY (highlight_id, user_id) REFERENCES highlights (id, user_id) ON DELETE SET NULL (highlight_id),
  FOREIGN KEY (page_id, user_id)      REFERENCES pages (id, user_id)      ON DELETE SET NULL (page_id)
);
CREATE INDEX flashcards_due_idx ON flashcards (user_id, due) WHERE deleted_at IS NULL;

-- Cada repaso guarda el estado FSRS anterior de la tarjeta, para poder deshacer el último.
CREATE TABLE flashcard_reviews (
  id            uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id       text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  flashcard_id  uuid NOT NULL,
  rating        smallint NOT NULL CHECK (rating BETWEEN 1 AND 4),  -- otra vez, difícil, bien, fácil
  reviewed_at   timestamptz NOT NULL,
  prev          jsonb NOT NULL CHECK (jsonb_typeof(prev) = 'object'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (flashcard_id, user_id) REFERENCES flashcards (id, user_id) ON DELETE CASCADE
);
CREATE INDEX flashcard_reviews_card_idx ON flashcard_reviews (flashcard_id, reviewed_at);

CREATE TABLE quizzes (
  id            uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id       text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subject_id    uuid NOT NULL,
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  page_id       uuid,
  highlight_id  uuid,
  questions     jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) BETWEEN 1 AND 10),
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  UNIQUE (id, user_id),
  CHECK (num_nonnulls(highlight_id, page_id) <= 1),
  FOREIGN KEY (subject_id, user_id)   REFERENCES subjects (id, user_id)   ON DELETE CASCADE,
  FOREIGN KEY (highlight_id, user_id) REFERENCES highlights (id, user_id) ON DELETE SET NULL (highlight_id),
  FOREIGN KEY (page_id, user_id)      REFERENCES pages (id, user_id)      ON DELETE SET NULL (page_id)
);
CREATE INDEX quizzes_subject_idx ON quizzes (user_id, subject_id) WHERE deleted_at IS NULL;

CREATE TABLE quiz_attempts (
  id          uuid PRIMARY KEY DEFAULT uuid_v7(),
  user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  quiz_id     uuid NOT NULL,
  answers     jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'array'),
  score       integer NOT NULL,
  total       integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (total BETWEEN 1 AND 10 AND score BETWEEN 0 AND total),
  FOREIGN KEY (quiz_id, user_id) REFERENCES quizzes (id, user_id) ON DELETE CASCADE
);
CREATE INDEX quiz_attempts_quiz_idx ON quiz_attempts (quiz_id, created_at);

CREATE TRIGGER flashcards_touch BEFORE UPDATE ON flashcards FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Row Level Security: cada estudiante solo ve lo suyo (FORCE: también el dueño de las tablas).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['flashcards', 'flashcard_reviews', 'quizzes', 'quiz_attempts']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())', t || '_owner', t);
  END LOOP;
END $$;

-- 0002_roles.sql da permisos sobre las tablas que existían entonces; las nuevas los necesitan aparte.
GRANT SELECT, INSERT, UPDATE, DELETE ON flashcards, flashcard_reviews, quizzes, quiz_attempts TO study_app;
