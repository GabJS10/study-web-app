include .env
export

.PHONY: dev down db-reset test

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

# Levanta Postgres, Redis y el AWS Emulator (espera a que estén sanos) y luego la app.
dev:
	mkdir -p $(HOME)/.aws/emulator/9297
	docker compose up -d --wait
	cd web && pnpm dev

down:
	docker compose down
