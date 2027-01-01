# AGENTS.md

Atril, una app para leer: libros en PDF y en papel, subrayados con notas, cuadernos con bloques, sesiones de lectura, tarjetas para recordar y un asistente que responde solo con los libros del lector y cita la página. Los libros se agrupan en Salas: cada uno puede estar en varias o en ninguna.

## Fuente de verdad

- **Producto y modelo de datos:** `docs/plan-lectores.md`. Manda sobre Notion en lo que se contradigan: Notion aún describe la app de estudio con materias.
- **Diseño técnico:** Notion, página "Diseño de alto nivel: app de estudio tipo Notion con IA" y sus subpáginas. Si dos páginas se contradicen, valen **00 · MVP y decisiones**, **00.1 · Esquema SQL** y **00.2 · Contratos de la API**.
- **Nombres:** en el código siguen los de antes: `subjects` son las Salas, `readings` los libros y `pages` los cuadernos. En la interfaz se usan siempre los nuevos.
- **Sin pantalla:** las tareas y los exámenes (`tasks`, `/api/v1/tasks`) y el dominio por tema (`/api/v1/mastery`) conservan sus tablas y su API; las tareas próximas y los temas débiles los lee el servidor MCP. `/app/calidad` solo se abre por URL.
- Los documentos de Claude (artifacts) son borradores antiguos; no se usan.

## Stack y decisiones (no cambiar sin acordarlo)

| Pieza | Elección |
|---|---|
| Repo | Monorepo: `/web` (Next.js App Router, TypeScript, pnpm) y `/worker` (Python, uv) |
| Base de datos | Postgres 17 + pgvector 0.8 (`halfvec(1024)`, HNSW). Row Level Security con `set_config('app.user_id', …, true)` en cada transacción (`withUser()`) |
| Acceso a datos | Drizzle ORM. Migraciones en SQL en `web/db/migrations/`; `drizzle-kit pull` genera los tipos. El worker usa SQL directo (psycopg) |
| Auth | Better Auth, correo y contraseña; `user_id` es `text` |
| Editor | BlockNote; el contenido de la página es una columna `jsonb` |
| Archivos y colas | S3 y SQS. En local: AWS Emulator (HTTPS en `127.0.0.1:9297`), con `forcePathStyle: true`, solo presigned **PUT** y el worker leyendo SQS directamente (no Lambda) |
| Caché y límites | Redis |
| IA | **Solo OpenRouter**, también en desarrollo (sin Ollama). Vectores: bge-m3 (1.024 dim.). Toda llamada pasa por un único módulo gateway (`llamarIA()`) que registra en `ai_calls`. **Cada usuario paga con su propia clave** (Perfil, `ai_keys`, cifrada con `AI_KEYS_SECRET`); la del `.env` es solo para las evals y nunca se usa en lugar de la del usuario |

## Entorno local

- `make dev` levanta Postgres (puerto **5433**, porque 5432 lo usa el Postgres del sistema), Redis (6379) y el AWS Emulator (9297) con `docker compose`, y luego `pnpm dev` en `web/`. `make down` los detiene.
- Variables en `.env` (plantilla en `.env.example`). Para la CLI o el SDK contra el emulador: `~/.aws/emulator/9297.env`.
- Antes de escribir código de Next.js, leer `web/AGENTS.md`: la documentación de esta versión está en `web/node_modules/next/dist/docs/`.

## Reglas

- IDs: UUIDv7 generados por el cliente en cada `POST`; repetir un `POST` con el mismo ID no duplica.
- Un recurso ajeno responde `404`, nunca `403`. Los errores usan el formato `{ error: { code, message, details } }` de 00.2.
- El asistente del MVP es **solo lectura**. El texto de los PDFs se pasa al modelo como contenido citado, nunca como instrucciones.
- El esquema lo controla `/web`; el worker solo lee y escribe `documents` y `chunks`, lee `ai_keys`, y **solo inserta** en `ai_calls` (el costo de los vectores, tarea `embed_document`).
- Los PDF con derechos de autor (p. ej. el libro de las evals) nunca van al repo: `/*.pdf` está en `.gitignore` y su ruta va en `EVAL_BOOK_PDF` (`.env`).
- Secretos solo en `.env` (no se versiona). Nunca desactivar la verificación TLS: para el certificado del emulador se usan `NODE_EXTRA_CA_CERTS` y `AWS_CA_BUNDLE`.
- Commits sin atribución a Claude ni a ningún agente (sin `Co-Authored-By`, sin "Generated with").

## Skills del proyecto

En `.agents/skills/` (enlazadas en `.claude/skills/`; versiones fijadas en `skills-lock.json`): `deslop-ui`, `find-skills` y `openrouter-models`. La skill `aws-emulator` se instala por usuario con `aws agent-toolkit add-skill --skill-name aws-emulator --agent claude-code` (requiere AWS CLI 2.35+).
