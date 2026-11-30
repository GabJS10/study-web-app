include .env
export

.PHONY: dev down db-reset db-pull test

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

# Recrea study_test y corre las pruebas del esquema como study_app (por TCP, para usar su contraseña).
test:
	$(call recreate_db,study_test)
	PGPASSWORD="$$APP_DB_PASSWORD" docker compose exec -T -e PGPASSWORD postgres \
	  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U study_app -d study_test < web/db/test/schema.sql
	@echo "vitest (como study_app sobre study_test)"
	@cd web && APP_DATABASE_URL=$(TEST_APP_URL) pnpm exec vitest run

TEST_APP_URL = postgres://study_app:$(APP_DB_PASSWORD)@127.0.0.1:5433/study_test

# Regenera web/db/schema.ts y relations.ts desde study_test (correr `make test` antes, tras cada migración nueva).
# drizzle-kit no reconoce regconfig, tsvector ni halfvec: sed los cambia por los tipos de db/types.ts y halfvec.
# También corrige un error de drizzle-kit: DEFAULT '' sale como .default(') y no compila.
db-pull:
	cd web && t=$$(mktemp -d) && pnpm exec drizzle-kit pull --dialect postgresql \
	  --url postgres://study_owner:$(POSTGRES_PASSWORD)@127.0.0.1:5433/study_test --out $$t && \
	sed -e '/TODO: failed to parse database type/d' \
	  -e "s/\.default(')/.default('')/" \
	  -e 's/language: unknown(/language: regconfig(/' \
	  -e 's/search: unknown(/search: tsvector(/' \
	  -e 's/embedding: unknown("embedding")/embedding: halfvec("embedding", { dimensions: 1024 })/' \
	  -e '1s/{ pgTable,/{ halfvec, pgTable,/' \
	  -e '2a import { regconfig, tsvector } from "./types"' \
	  $$t/schema.ts > db/schema.ts && cp $$t/relations.ts db/relations.ts && rm -rf $$t
	! grep -n 'unknown(' web/db/schema.ts

# Levanta Postgres, Redis y el AWS Emulator (espera a que estén sanos) y luego la app.
dev:
	mkdir -p $(HOME)/.aws/emulator/9297
	docker compose up -d --wait
	cd web && pnpm dev

down:
	docker compose down
