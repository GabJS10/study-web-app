include .env
export

.PHONY: dev down seed smoke worker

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

smoke:
	cd web && $(AWS) pnpm exec tsx scripts/smoke.mts

worker:
	cd worker && $(AWS) uv run worker
