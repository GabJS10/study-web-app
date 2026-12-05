# Plan: cerrar el Sprint 0 de la app de estudio

## Contexto

Leí las 21 páginas de Notion: la principal, el system design, 00, 00.1, 00.2 y de la 01 a la 17. Según la página 00, **Notion es la fuente de verdad**. Del Sprint 0 solo quedan dos tareas: montar el monorepo con su `docker-compose` (y confirmar que el AWS Emulator funciona) y escribir las 20 preguntas de evals. El directorio está vacío y todavía no es un repo de git.

### Qué pide el MVP (página 00)
Cuenta con Better Auth · materias y páginas con BlockNote (JSON en una columna, subpáginas, índice fraccional) · PDFs con presigned PUT a S3, worker en Python, subrayados y notas · enlaces y backlinks · búsqueda FTS en español e inglés · pomodoro con 5 ruidos · asistente RAG **solo de lectura** que cita la página · gateway mínimo con OpenRouter (bge-m3 para vectores, Ollama en local), límite semanal y 429 · 20 evals con al menos 80 %.

### Contradicciones entre páginas (decido según 00, 00.1 y 00.2, que son las más recientes)
| Tema | Páginas antiguas | Lo que vale |
|---|---|---|
| Proveedor de IA | Principal: "API de Claude" | OpenRouter + Ollama |
| Bloques | 09: tabla `page_blocks` | Columna `content jsonb` |
| Sincronización | 01: local-first con IndexedDB | Guardar directo en el servidor; UUIDv7 desde el cliente |
| Fragmentos | 05: por sha256 + `document_access` | `chunks.user_id`, sin deduplicar |
| Mensaje en SQS | 04: `{document_id, sha256, intento}` | `{document_id, user_id, s3_key}` |
| Paginación | 02: `?after=` | `?limit&cursor` |
| Herramientas del agente | 07: 3, incluyendo escritura | Solo lectura (`buscar_apuntes`) |
| Clave del PDF en S3 | 03: por sha256 | `pdfs/<user_id>/<id>.pdf` |

Siguen abiertas, pero no frenan el Sprint 0: el significado de cada color de subrayado (son 5 colores y 4 significados) y la zona horaria para reiniciar el cupo semanal (no está en el esquema, así que en el MVP uso UTC).

### IA solo en OpenRouter (cambio del 27 nov. 2026)
El PC de desarrollo tiene 7,2 GB de RAM (solo 1,6 GB libres) y GPU integrada, así que no puede correr Ollama junto al resto del stack.
- OpenRouter para respuestas **y** vectores (bge-m3, 1.024 dim.). `llamarIA()` sigue siendo el único punto de entrada, así que agregar otro proveedor después no cambia el resto del código.
- En desarrollo se usan modelos `:free` (con límite diario bajo; usar PDFs no sensibles). En las evals, modelos de pago.
- Las evals comparan 2 o 3 modelos de OpenRouter (en lugar de caro, barato y local).
- ✅ Confirmado (30 nov. 2026): `baai/bge-m3` en la API de embeddings de OpenRouter devuelve 1.024 dimensiones, a $0,01 por millón de tokens (proveedor Parasail). Similitud español-inglés de la misma frase: 0,71; con una frase sin relación: 0,38.
- ✅ AWS Emulator 1.0.665 en Docker (27 nov. 2026): unos 320 MiB de RAM; pasan CORS, presigned PUT/GET en path-style y SQS → DLQ tras 3 recepciones.

## Validación del `schema.sql` que me pasaste

**Atención:** el texto llegó en una sola línea. Como `--` comenta hasta el final de la línea, así como está Postgres lo leería casi entero como comentario. Lo reconstruyo con sus saltos de línea.

En general está bien: uuid_v7 arma bien los bits de versión y variante, los `tsvector` generados son inmutables, usa `halfvec(1024)` con HNSW, `position COLLATE "C"`, FORCE RLS, y los triggers de versión y de enlaces rotos son correctos. Encontré estos puntos:

1. **Importante: llaves foráneas entre usuarios distintos.** Postgres revisa las FK sin aplicar RLS. Por eso el usuario A puede insertar una `page` con el `subject_id` de B (o un `highlight` con el documento de B, o un `chunk` con un `user_id` distinto al del documento), y luego un CASCADE de B borra datos de A. **Solución:** agregar `UNIQUE (id, user_id)` en `subjects`, `pages`, `documents` y `highlights`, y cambiar las FK a FK compuestas `(x_id, user_id)`. Aplica a pages→subjects, pages→pages (padre), documents→subjects, chunks→documents, highlights→documents, notes→subjects/highlights, images→pages y focus_sessions→subjects/pages. Las FK con `ON DELETE SET NULL` usan `SET NULL (col)` (PG15+) para no borrar el `user_id`.
2. **Faltan los roles y los GRANT.** El comentario dice que la app se conecta con un rol que no es dueño de las tablas, pero el archivo no lo crea. Agrego `0002_roles.sql`: el dueño `study_owner` corre las migraciones, `study_app` (para la web y el worker) tiene SELECT, INSERT, UPDATE y DELETE, y no se le da BYPASSRLS a nadie.
3. **Orden de las migraciones.** El esquema referencia `"user"(id)`, así que las tablas de Better Auth tienen que existir antes. Uso `0000_auth.sql`, que sale de `@better-auth/cli generate`.
4. **Ciclos y materia de la página padre.** El CHECK solo impide que una página sea su propio padre. Los ciclos más profundos y que el padre esté en la misma materia se validan en `POST /pages/{id}/move` (400). Con la FK compuesta del punto 1, el padre al menos queda en el mismo usuario.
5. **Riesgo: sonidos en `.ogg`.** Safari en iOS históricamente no decodifica Ogg Vorbis con `decodeAudioData`. Propongo `.m4a` (AAC) o, si no, un `.mp3` de respaldo. Las rutas quedan en la fila `sounds`.
6. Detalles menores: `pg_column_size` mide el valor en memoria (sirve como tope aproximado); cuando se borra un usuario, sus `ai_calls` pasan a `user_id NULL` y las ve el rol de evals (solo números, sin texto); borrar una materia o una página con subpáginas es trabajo de la app (actualizar `deleted_at` recursivamente), porque los triggers solo marcan los enlaces rotos de cada fila.

Las pruebas que, según 00.1, ya se hicieron (versión 1→2, búsqueda en español e inglés, enlaces rotos, aislamiento entre usuarios, uuid_v7) se repiten **con pgvector real**, y les agrego una prueba de FK entre usuarios y una del índice HNSW.

## Diagrama de alto nivel

```mermaid
flowchart LR
  Dev["make dev"] -->|"1. levanta"| Compose["docker compose"]
  Compose -->|"2"| PG[("Postgres 17 + pgvector<br/>puerto 5433, RLS")]
  Compose -->|"2"| Redis[("Redis")]
  Compose -->|"2"| Emu["AWS Emulator, HTTPS 9297<br/>S3 + SQS pdf-jobs"]
  Seed["make seed"] -->|"3. bucket con CORS, pdf-jobs y DLQ"| Emu
  Nav["Navegador"] -->|"4. registro e inicio de sesión"| Web["Next.js /web<br/>Better Auth + Drizzle"]
  Web -->|"5. withUser(): app.user_id por transacción"| PG
  Web -->|"6. enlace firmado PUT"| Nav
  Nav -->|"7. PUT directo: CORS y certificado"| Emu
  Web -->|"8. GET firmado y enviar() a la cola"| Emu
  Worker["Worker Python /worker"] -->|"9. ReceiveMessage: valida, registra y borra"| Emu
  Emu -->|"10. tras 3 intentos fallidos"| DLQ["pdf-jobs-dlq"]
```

**Paso a paso** (los números son los de las flechas):

1. `make dev` levanta los servicios con `docker compose`.
2. Quedan arriba Postgres (con pgvector y RLS, en el puerto 5433), Redis y el AWS Emulator con S3 y SQS.
3. `make seed` crea en el emulador el bucket con CORS, la cola `pdf-jobs` y su cola de fallidos (DLQ).
4. El navegador se registra e inicia sesión en la web con Better Auth.
5. Cada consulta de la web a Postgres pasa por `withUser()`, que fija el usuario de la transacción para que RLS filtre sus filas.
6. Para subir un archivo, la web firma un enlace PUT y se lo da al navegador.
7. El navegador sube el archivo directo al emulador. Por eso hacen falta CORS en el bucket y confiar en el certificado del emulador.
8. La web lee el archivo con un enlace GET firmado y deja un mensaje en la cola con `enviar()` (es lo que prueba `make smoke`).
9. El worker recibe el mensaje; si es válido, lo registra y lo borra.
10. Si el mensaje es inválido, el worker no lo borra, y tras 3 intentos pasa a la DLQ.

## Qué voy a construir

```
/                       git init, .gitignore, .env.example, Makefile (make dev / make test)
docker-compose.yml      postgres (pgvector/pgvector:pg17), redis, aws-emulator, worker (sin Ollama: ver "IA solo en OpenRouter")
/web                    Next.js (App Router, TS, pnpm), Drizzle, Better Auth
  db/migrations/        0000_auth.sql · 0001_mvp.sql (tu esquema + puntos 1 y 5) · 0002_roles.sql
  db/test/schema.sql    pruebas con asserts (DO $$ … ASSERT … $$) que corren con psql
  db/schema.ts          lo genera drizzle-kit pull (halfvec nativo; tsvector y regconfig con customType)
  lib/db.ts             withUser() con set_config('app.user_id', …, true), copiado de 00.1
  lib/auth.ts           Better Auth: correo y contraseña, adaptador de Drizzle
  lib/storage.ts        presigned PUT/GET; forcePathStyle: true en desarrollo; vencen a los 15 min
  lib/queue.ts          enviar() sobre SQS
  app/(auth)/login      registro e inicio de sesión mínimos
  scripts/seed.ts       crea el bucket (con CORS), la cola pdf-jobs y la DLQ (maxReceiveCount 3)
  scripts/smoke.ts      sube un PDF de ejemplo con presigned PUT y deja un mensaje en SQS
/worker                 Python (uv), boto3 + psycopg
  main.py               bucle de ReceiveMessage; en el Sprint 0 solo valida el mensaje, lo registra y lo borra;
                        si el mensaje es inválido, no lo borra, así que tras 3 intentos pasa a la DLQ
```

Tomo como base el código de las páginas: `withUser` (00.1), los ajustes del emulador (00: path-style, solo PUT, worker leyendo SQS, HTTPS en 127.0.0.1:9297) y el formato del mensaje (00.2).

**Certificado autofirmado del emulador:** `NODE_EXTRA_CA_CERTS` para Node, `AWS_CA_BUNDLE` para boto3 y agregarlo al almacén del sistema para el navegador. Nunca desactivo la verificación.

**Se queda fuera del Sprint 0:** rutas de la API de negocio, el editor, extraer texto de PDFs y calcular vectores (llegan en las fases siguientes). Las 20 preguntas de evals te tocan a ti con tu material; te dejo `evals/questions.json` con el formato de `eval_questions`.

## Pasos
1. Antes de escribir código, leer las versiones actuales de Next.js, Better Auth, Drizzle y el AWS Emulator (el README y el informe de fidelidad).
2. git init, el andamiaje de `/web` y `/worker`, `docker-compose.yml` y `Makefile`.
3. Las migraciones 0000, 0001 y 0002, y `db/test/schema.sql`.
4. Better Auth, `withUser`, `drizzle-kit pull`.
5. Los adaptadores de S3 y SQS, el seed, el smoke test y el bucle del worker.

## Verificación
- `make dev` levanta todo con un solo comando; `docker compose ps` muestra todo sano.
- `make test`: las migraciones aplican en limpio y `db/test/schema.sql` pasa (con pgvector real y HNSW).
- `pnpm tsx scripts/seed.ts && pnpm tsx scripts/smoke.ts`: el PUT devuelve 200, el GET firmado trae el mismo archivo, el worker registra el mensaje y uno inválido termina en la DLQ después de 3 intentos.
- Prueba en el navegador: registrarse, iniciar sesión y hacer un PUT directo a S3 desde el navegador (CORS y certificado).
- Si el emulador no funciona como dice la página 00, lo informo con la salida exacta antes de cambiar de plan.
