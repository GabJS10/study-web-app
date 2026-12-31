include .env
export

# Solo en desarrollo: copia local de lo subido a S3, porque el AWS Emulator lo guarda solo en memoria
# (web/lib/storage.ts espejar; `make seed` lo vuelve a subir). Vacía (S3_LOCAL_MIRROR=) lo apaga.
S3_LOCAL_MIRROR ?= $(CURDIR)/web/.data/s3

.PHONY: dev down db-reset migrate restore db-pull test seed espejo smoke worker evals evals-commands evals-compare

# psql dentro del contenedor de Postgres. -e pasa APP_DB_PASSWORD (de .env) a 0002_roles.sql.
PSQL = docker compose exec -T -e APP_DB_PASSWORD postgres psql -X -q -v ON_ERROR_STOP=1 -U study_owner

# shortcut: sin tabla de migraciones aplicadas, se recrea la base; agregar un runner cuando haya datos que conservar
define recreate_db
	$(PSQL) -d postgres -c 'DROP DATABASE IF EXISTS $(1) WITH (FORCE)' -c 'CREATE DATABASE $(1)'
	cat web/db/migrations/*.sql | $(PSQL) -1 -d $(1)
endef

# Borra la base de desarrollo y aplica todas las migraciones.
db-reset:
	$(call recreate_db,study)

# Aplica una sola migración sobre los datos que ya hay, después de guardar una copia: make migrate F=web/db/migrations/0014_libros.sql
# Todo o nada: si falla, la base queda como estaba. DB=otra la prueba antes en una base distinta.
# shortcut: no recuerda cuáles se aplicaron; agregar una tabla de migraciones cuando haya más de una base que mantener.
DB ?= study
migrate:
	@test -f "$(F)" || { echo 'Falta F=web/db/migrations/NNNN_nombre.sql'; exit 2; }
	@set -e; umask 077; mkdir -p web/.data/backups; \
	  f=$$(mktemp "web/.data/backups/$(DB)-$$(date +%Y%m%d-%H%M%S)-XXXXXX.dump"); \
	  docker compose exec -T postgres pg_dump -Fc -U study_owner $(DB) > $$f || { rm -f $$f; echo 'Sin copia no se migra.'; exit 1; }; \
	  echo "Copia: $$f"; \
	  $(PSQL) -1 -d $(DB) < $(F); \
	  echo "Aplicada $(F) en $(DB). Para volver: make restore DB=$(DB) B=$$f"

# Vuelve a una copia de `make migrate`: BORRA la base y la crea desde ella. Se pierde lo hecho después de la copia.
# Primero la restaura aparte: si la copia no sirve, la base no se toca.
restore:
	@test -s "$(B)" || { echo 'Falta B=web/.data/backups/<copia>.dump'; exit 2; }
	$(PSQL) -d postgres -c 'DROP DATABASE IF EXISTS $(DB)_restore WITH (FORCE)' -c 'CREATE DATABASE $(DB)_restore'
	docker compose exec -T postgres pg_restore -U study_owner -1 -d $(DB)_restore < $(B)
	$(PSQL) -d postgres -c 'DROP DATABASE IF EXISTS $(DB) WITH (FORCE)' -c 'ALTER DATABASE $(DB)_restore RENAME TO $(DB)'

# TEST_DB permite que varios worktrees prueben en paralelo sin pisarse: make test TEST_DB=study_test_a
TEST_DB ?= study_test

# Recrea study_test y corre las pruebas del esquema como study_app (por TCP, para usar su contraseña).
test:
	$(call recreate_db,$(TEST_DB))
	PGPASSWORD="$$APP_DB_PASSWORD" docker compose exec -T -e PGPASSWORD postgres \
	  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U study_app -d $(TEST_DB) < web/db/test/schema.sql
	@echo "vitest (como study_app sobre $(TEST_DB))"
	@cd web && $(AWS) APP_DATABASE_URL=$(TEST_APP_URL) S3_LOCAL_MIRROR= pnpm exec vitest run
	@echo "pytest del worker (sobre $(TEST_DB))"
	@cd worker && TEST_DB=$(TEST_DB) uv run -q pytest -q

TEST_APP_URL = postgres://study_app:$(APP_DB_PASSWORD)@127.0.0.1:5433/$(TEST_DB)

# Regenera web/db/schema.ts y relations.ts desde study_test (correr `make test` antes, tras cada migración nueva).
# drizzle-kit no reconoce regconfig, tsvector, bytea ni halfvec: sed los cambia por los tipos de db/types.ts y halfvec.
# También corrige un error de drizzle-kit: DEFAULT '' sale como .default(') y no compila.
db-pull:
	cd web && t=$$(mktemp -d) && pnpm exec drizzle-kit pull --dialect postgresql \
	  --url postgres://study_owner:$(POSTGRES_PASSWORD)@127.0.0.1:5433/$(TEST_DB) --out $$t && \
	sed -e '/TODO: failed to parse database type/d' \
	  -e "s/\.default(')/.default('')/" \
	  -e 's/language: unknown(/language: regconfig(/' \
	  -e 's/search: unknown(/search: tsvector(/' \
	  -e 's/embedding: unknown("embedding")/embedding: halfvec("embedding", { dimensions: 1024 })/' \
	  -e 's/encrypted: unknown(/encrypted: bytea(/' \
	  -e '1s/{ pgTable,/{ halfvec, pgTable,/' \
	  -e '2a import { bytea, regconfig, tsvector } from "./types"' \
	  $$t/schema.ts > db/schema.ts && cp $$t/relations.ts db/relations.ts && rm -rf $$t
	! grep -n 'unknown(' web/db/schema.ts

# Apunta el SDK de AWS (Node y Python) al AWS Emulator, sin credenciales reales de AWS.
# El emulador reescribe config, credenciales y ca.pem en esta carpeta en cada arranque.
EMU := $(HOME)/.aws/emulator/9297
AWS := env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN -u AWS_PROFILE -u AWS_DEFAULT_PROFILE \
	AWS_ENDPOINT_URL=https://127.0.0.1:9297 AWS_REGION=us-east-1 AWS_EC2_METADATA_DISABLED=true \
	AWS_SHARED_CREDENTIALS_FILE=$(EMU)/emulator_credentials AWS_CONFIG_FILE=$(EMU)/config \
	AWS_CA_BUNDLE=$(EMU)/ca.pem NODE_EXTRA_CA_CERTS=$(EMU)/ca.pem

# Levanta Postgres, Redis y el AWS Emulator (espera a que estén sanos), crea bucket y colas, y luego la app.
dev:
	mkdir -p $(EMU)
	docker compose up -d --wait
	$(MAKE) seed
	cd web && $(AWS) pnpm dev

down:
	docker compose down

seed:
	cd web && $(AWS) pnpm exec tsx scripts/seed.mts

# Baja al espejo local lo que esté en el bucket y falte en él (con el emulador en marcha).
espejo:
	cd web && $(AWS) pnpm exec tsx scripts/espejo.mts

smoke:
	cd web && $(AWS) pnpm exec tsx scripts/smoke.mts

# APP_DATABASE_URL (study_app, RLS) y OPENROUTER_API_KEY llegan de .env (include + export de arriba).
worker:
	cd worker && $(AWS) uv run worker

# Examen de evals contra el libro (EVAL_BOOK_PDF en .env, fuera del repo): make evals [ARGS="--model openai/gpt-6-luna --notes '…'"].
# Corre sobre la base de desarrollo (study) con su propio usuario de evals; arranca el worker si hace falta procesar los PDF.
evals:
	cd web && $(AWS) pnpm exec tsx scripts/evals.mts $(ARGS)

# Evals de comandos (fase 6): tarjetas y quiz sobre páginas del libro (ya procesado con make evals) y 2 casos de inyección.
# make evals-commands [ARGS="--model openai/gpt-6-luna --notes '…'"]
evals-commands:
	cd web && $(AWS) pnpm exec tsx scripts/evals-commands.mts $(ARGS)

# Fase 8: corre las dos suites con cada modelo, sin respaldo; las corridas quedan en eval_runs y se ven en /app/calidad.
# make evals-compare MODELS="openai/gpt-6-luna,anthropic/claude-haiku-5.5". Que un modelo no pase no corta el bucle;
# al final dice qué suites no pasaron o no terminaron (p. ej. por el candado) y sale con 1.
evals-compare:
	@test -n "$(MODELS)" || { echo 'Falta MODELS="a,b,…"'; exit 2; }
	@bad=""; for m in $$(echo "$(MODELS)" | tr ',' ' '); do \
	  echo "== $$m"; \
	  $(MAKE) --no-print-directory evals ARGS="--model $$m --notes compare" || bad="$$bad $$m(asistente)"; \
	  $(MAKE) --no-print-directory evals-commands ARGS="--model $$m --notes compare" || bad="$$bad $$m(comandos)"; \
	done; \
	if [ -n "$$bad" ]; then echo "No pasaron o no terminaron (ver arriba):$$bad"; exit 1; fi; echo "Todas las suites pasaron."
