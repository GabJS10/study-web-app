include .env
export

.PHONY: dev down

# Levanta Postgres, Redis y el AWS Emulator (espera a que estén sanos) y luego la app.
dev:
	mkdir -p $(HOME)/.aws/emulator/9297
	docker compose up -d --wait
	cd web && pnpm dev

down:
	docker compose down
