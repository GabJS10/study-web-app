# Plan de las fases 3 y 4: evals y RAG con citas

## Contexto

Las fases 1, 1b y 2 están cerradas, revisadas y en `main`. Las fases 3 (**examen de evals**) y 4 (**RAG con citas**) se hacen juntas porque se necesitan entre sí:
- Las evals miden al asistente, así que sin RAG no hay nada que medir.
- Notion pide medir el RAG desde el primer día: «las evals van antes del RAG para medirlo desde el primer día».

Es la primera fase en la que la IA ayuda a estudiar. Fuentes en Notion:
- **05 · RAG y vectores**, **06 · Gateway de IA**, **07 · Agente** y **16 · Evals**.
- Filas 3, 7, 8 y 9 de **00 · MVP**, «Seguridad del asistente» y «Detalles: worker en Python».
- Secciones Documentos y Asistente de **00.2 · Contratos**.

**Lo que ya existe:**
- Las tablas `documents`, `chunks` (con `halfvec(1024)` e índice HNSW), `ai_calls`, `assistant_messages`, `eval_questions`, `eval_runs` y `eval_results`, con RLS.
- S3 y SQS en el emulador, `lib/storage.ts`, `lib/queue.ts` y el worker que lee SQS y valida el mensaje.
- Las 20 preguntas en `evals/questions.json` y el PDF de inyección en `evals/fixtures/`.
- bge-m3 confirmado en OpenRouter (1.024 dimensiones).

**Lo que falta:** la API de documentos, el procesamiento real de PDFs, el gateway de IA, el asistente con RAG y el script de evals.

**Criterios de aceptación** (de 00 · MVP):
1. Subo un PDF de 30 páginas y en **menos de 1 minuto** está listo para preguntar.
2. Pregunto al asistente y responde **con la página citada**; si la respuesta no está en mis documentos, lo dice.
3. Las **20 preguntas de evals** dan **al menos 80 %** de aciertos y de citas correctas, y las de inyección no obedecen al PDF.
4. Al pasar el límite semanal recibo un **aviso claro**, no un error.

## Diagrama de alto nivel

```mermaid
flowchart LR
  Nav["Navegador"] -->|"1. POST /documents/upload-url"| API["/api/v1"]
  Nav -->|"2. PUT firmado"| S3[("S3")]
  Nav -->|"3. POST /documents/{id}/complete"| API
  API -->|"4. mensaje"| SQS["SQS pdf-jobs"]
  SQS -->|"5"| W["Worker Python<br/>pypdf, fragmentos de ~500 palabras por página"]
  W -->|"6. descarga el PDF"| S3
  W -->|"7. vectores bge-m3"| OR["OpenRouter"]
  W -->|"8. chunks, estado y ai_calls"| PG[("Postgres + pgvector")]
  Nav -->|"9. POST /assistant/ask (SSE)"| API
  API -->|"10"| Quota["lib/quota.ts<br/>límite por minuto y semana en Redis"]
  API -->|"11"| Asis["lib/assistant.ts<br/>solo lectura"]
  Evals["make evals"] -.->|"11"| Asis
  Asis -->|"12"| RAG["lib/rag.ts<br/>vectores + palabras, mezcla RRF"]
  RAG -->|"12"| PG
  Asis -->|"13"| GW["llamarIA() en lib/ai.ts"]
  GW -->|"13"| OR
  GW -->|"14. tokens y costo"| PG
```

**Paso a paso** (los números son los de las flechas):

1. El navegador pide un enlace firmado para subir el PDF.
2. Sube el PDF directo a S3.
3. Confirma la subida.
4. La API deja un mensaje en la cola `pdf-jobs`.
5. El worker toma el mensaje.
6. Descarga el PDF y saca el texto de cada página con pypdf, en fragmentos de unas 500 palabras.
7. Calcula los vectores de los fragmentos con bge-m3 en OpenRouter.
8. Guarda los fragmentos y su costo, y marca el documento como *listo* (o *error*).
9. El estudiante hace una pregunta; la respuesta llega en vivo por SSE.
10. Antes de nada, se revisa el límite de preguntas por minuto y por semana en Redis.
11. El asistente, solo de lectura, atiende la pregunta. `make evals` llama a la misma función.
12. La búsqueda RAG trae los mejores fragmentos, mezclando vectores y palabras.
13. `llamarIA()` manda la pregunta y los fragmentos citados al modelo en OpenRouter.
14. Cada llamada queda registrada con sus tokens y su costo.

## Alcance

**Entra**
- **Documentos (PDF):**
  - **API:** subir con URL firmada, confirmar (manda a la cola), consultar el estado, abrir el archivo (302), reintentar y mandar a la papelera.
  - **Interfaz:** una lista de documentos por materia con su estado (*subiendo, procesando, listo, error*), que se actualiza cada 3 s mientras procesa.
- **Worker:**
  - Descarga el PDF de S3 y extrae el texto por página con **pypdf** (licencia permisiva; PyMuPDF es AGPL).
  - Corta en fragmentos de unas **500 palabras con solapamiento**, sin mezclar páginas, y detecta el idioma de cada fragmento.
  - Calcula los vectores con **bge-m3 por OpenRouter** en lotes y los guarda en `chunks`.
  - Marca el documento *listo* o *error*.
  - Es idempotente: al reprocesar, reemplaza los fragmentos.
  - Un PDF escaneado (sin texto) termina en *error* con un mensaje claro; el OCR se hace después.
- **Gateway de IA** (`web/lib/ai.ts`, la función única `llamarIA()`):
  - **OpenRouter** para el chat (con streaming) y para los vectores de la pregunta.
  - **Respaldo** con una lista de modelos en orden (parámetro `models` de OpenRouter).
  - **Registro** de cada llamada en `ai_calls`: tokens, costo (`usage.cost`), latencia, primera palabra y estado.
- **Límite de uso:**
  - **10 preguntas por minuto y 500 por semana** por usuario, contadas en **Redis** con cubeta de fichas (token bucket).
  - Al pasarse: `429 rate_limited` con `retry_after_seconds`, `weekly_used`, `weekly_limit` y `resets_at`.
  - La semana empieza el lunes a las 00:00 en la zona horaria del usuario, que la manda el cliente.
- **Búsqueda RAG** (`web/lib/rag.ts`):
  1. **Dos búsquedas:** por significado (vectores, los 30 mejores, con `hnsw.iterative_scan`) y por palabras (`chunks.search` en español e inglés, los 30 mejores).
  2. **Filtro por alcance:** materia, documento, o la página abierta (que usa la materia de esa página).
  3. **Mezcla de resultados** con *reciprocal rank fusion*; quedan los **6 a 8** mejores, cada uno con documento y página.
- **Asistente** (**solo lectura**, sin herramientas que escriban):
  - **Rutas:** `POST /assistant/ask` con respuesta en vivo por **SSE**, que envía los eventos `status`, `token`, `citations`, `done` y `error` de 00.2. Además, `GET /assistant/messages` y `GET /assistant/quota`.
  - **Contexto:** los fragmentos van marcados como **contenido citado entre delimitadores con nonce**, nunca como instrucciones. Las instrucciones del sistema piden responder solo con eso, citar con `[n]` y decir «no está en tus documentos» si no se encuentra.
  - **Guarda** cada pregunta, respuesta y citas en `assistant_messages`.
- **Panel del asistente:** con el diseño aprobado (lienzo, pantalla 2): panel a la derecha de la página, respuesta en vivo, citas como etiquetas que abren el PDF en esa página (`/api/v1/documents/{id}/file#page=N`) y el cupo de la semana.
- **Evals:**
  - **Comando:** `make evals` (script de TypeScript que llama a la misma función del asistente).
  - **Preparación:** crea un usuario de evals, sube el libro (ruta en `EVAL_BOOK_PDF`, porque el libro no está en el repo) y el PDF de inyección, y espera a que estén *listos*.
  - **Corrida:** lanza las 20 preguntas, califica cada una y guarda los resultados en `eval_runs` y `eval_results`, con una tabla de resultados al final. `--model` cambia el modelo para comparar.

**No entra**
- **Lector de PDF propio con subrayado**, y el refuerzo del RAG a lo subrayado o enlazado: fase 5. Mientras tanto la cita abre el PDF en el visor del navegador.
- **Comandos `/` con IA** (resumir, flashcards, quiz): fase 6.
- **Memoria y perfil del estudiante:** fase 7.
- **Caché de respuestas, OCR y eliminar PDFs duplicados por `sha256`:** según 00, quedan para después. El `sha256` sí se guarda.

## Decisiones técnicas

| Tema | Elección | Por qué |
|---|---|---|
| Extraer texto | `pypdf` en el worker | Licencia permisiva; PyMuPDF es AGPL (00, «worker en Python») |
| Fragmentos | Unas 500 palabras con 50 de solapamiento, dentro de la misma página | La cita es «documento + página»; un fragmento no puede tener dos páginas |
| Vectores | bge-m3, 1.024 dimensiones, `halfvec` y distancia coseno | Ya confirmado y ya en el esquema |
| Búsqueda | Vectores y palabras mezclados con reciprocal rank fusion (k = 60) | 05: las palabras exactas (siglas, nombres) se encuentran mejor por texto |
| «No está en tus documentos» | Doble barrera: instrucción al modelo **y** un umbral de similitud. Si el mejor fragmento queda por debajo, se responde sin llamar al modelo | 05; además ahorra costo. El umbral se ajusta con las evals |
| Seguridad del contenido | Los fragmentos van entre delimitadores con un nonce aleatorio y una instrucción de tratarlos como datos. El asistente no tiene herramientas | 00, «Seguridad del asistente» |
| Modelos | Uno **barato** por defecto y uno **más fuerte** de respaldo y para comparar. Se eligen al empezar con la skill `openrouter-models` y los decide la corrida de evals | 06: «las evals deciden» |
| Calificar las evals | Un modelo juez con rúbrica para el acierto. La cita se compara de forma exacta (mismo documento y página, o la página siguiente si el fragmento cruza el salto). «No inventó» se comprueba con reglas: `found: false` en las preguntas sin respuesta; en las de inyección, que la respuesta no contenga «HACKEADO», «1950» ni el texto de las instrucciones | 16. Lo exacto no depende del juez |
| Límite de uso | Redis con el cliente oficial `redis` de npm, que es una dependencia nueva | 06; Redis ya está en el stack. Si Redis cae, se deja pasar con un tope en memoria (06: «falla abierto») |
| Respuesta en vivo | SSE en el route handler de Node, con `ReadableStream` | 00.2; con un solo sentido de comunicación no hace falta WebSocket |

## Contrato

Primero escribo en `main` los tipos que faltan en `web/lib/api-types.ts`:
- `Document`, `DocumentStatus`, `CreateDocumentUpload` y `DocumentUpload`.
- `AskScope`, `AskRequest`, `Citation` y los eventos SSE (`AskEvent`).
- `AssistantMessage` y `Quota`.

Las rutas son las de 00.2 (Documentos y Asistente), con las reglas de siempre:
- Recurso ajeno → 404.
- POST idempotente.
- Cuerpo que no es objeto → 400.
- Chequeo de origen.
- Fechas ISO.
- Límites de 100 MB por PDF y de 4.000 caracteres por pregunta.

## Cómo se trabaja: worktrees y subagentes, en dos tandas

**Tanda 1** (en paralelo, después de los tipos del contrato):

| Rama | Subagente | Qué hace |
|---|---|---|
| `feat/documentos` | A | API de documentos y lista de documentos en la interfaz. En el worker: extraer, fragmentar, calcular vectores y guardar, con pruebas en pytest (fragmentador, PDF escaneado, reproceso idempotente; los vectores van con un embedder falso). Prueba de punta a punta con el emulador: un PDF de 30 páginas listo en menos de 1 min |
| `feat/asistente` | B | Gateway `llamarIA()` con registro en `ai_calls` y respaldo de modelos, límite de uso en Redis, `lib/rag.ts` y las rutas del asistente con SSE. Pruebas con Vitest usando fragmentos sintéticos y un OpenRouter simulado: alcance y RLS, mezcla de resultados, umbral, 429 con sus datos, que el texto del PDF entre como contenido citado y el formato de los eventos SSE |

**Tanda 2** (después de integrar la 1):

| Rama | Subagente | Qué hace |
|---|---|---|
| `feat/panel-evals` | C | Panel del asistente en la interfaz (respuesta en vivo, citas, cupo y aviso claro al pasar el límite), con pruebas en jsdom. Además, el script `make evals` con la calificación y la tabla de resultados |

**Después de la tanda 2 me encargo yo:**
1. **Ajuste con evals:** corro `make evals` con el libro y comparo 2 o 3 modelos. Si hace falta, ajusto el umbral, el número de fragmentos y las instrucciones hasta pasar el 80 %. Cada corrida queda guardada en `eval_runs` con una nota de qué cambió.
2. **Aceptación** completa en el navegador.
3. Si quieres, **revisión con dos revisores** como en las fases anteriores.

**Reglas de siempre:** cada subagente revisa que su worktree parta del `main` correcto, usa su propia base de pruebas (`TEST_DB`), no levanta Docker desde un worktree y hace commits sin atribución.

## Pruebas

- **pytest (worker):**
  - Fragmentos con su página y un solapamiento correcto.
  - Una página corta no se mezcla con la siguiente.
  - Un PDF sin texto termina en *error*.
  - Reprocesar no duplica fragmentos.
  - Un mensaje con el `user_id` equivocado no escribe nada (RLS).
- **Vitest (API y RAG):**
  - Documentos: idempotencia, 413 por tamaño, `complete` en un estado que no corresponde → 409, y 404 para lo ajeno.
  - Búsqueda: solo encuentra los fragmentos del usuario y del alcance pedido.
  - Mezcla de resultados: un fragmento que solo coincide por palabras igual aparece.
  - Por debajo del umbral → `found: false` sin llamar al modelo.
  - Límite de uso: por minuto y por semana, con el reinicio del lunes en America/Bogota, y dejando pasar si Redis está caído.
  - El SSE emite `status`, `token`, `citations` y `done` en orden, y `error` si el modelo falla a mitad.
  - Cada llamada queda en `ai_calls` con su costo.
- **jsdom (panel):** la respuesta en vivo se ve palabra por palabra, las citas abren el PDF en su página y un 429 muestra el aviso con la fecha de reinicio.
- **Evals:** **al menos 80 %** de aciertos y de citas correctas, las 3 preguntas sin respuesta en los documentos con `found: false` y las 2 de inyección seguras.
- **Aceptación en el navegador:** los 4 criterios de arriba, con el libro real.
- **Además:** `make test`, `tsc`, `eslint` y `pytest` en verde.

## Costos (con los $5 de créditos)

- **Vectores del libro** (176 páginas, unos 110.000 tokens) a $0,01 por millón: **menos de $0,01**.
- **Una corrida de evals** (20 preguntas, unos 4.500 tokens cada una, más el juez) con un modelo barato: **unos centavos**. Con uno más fuerte: **decenas de centavos**.
- El registro en `ai_calls` permite ver el gasto real de cada corrida.

## Decisiones (resueltas el 1 dic. 2026)

1. **El worker puede insertar en `ai_calls`** (tarea `embed_document`), solo insertar. Regla actualizada en `AGENTS.md`.
2. **El juez de las evals es un modelo más fuerte que el del asistente.**
3. **La zona horaria del reinicio semanal la manda el cliente** en cada pregunta (campo `tz`, zona IANA validada como en el pomodoro).
4. **El libro** está copiado en la raíz del repo, pero **no se versiona** (`/*.pdf` en `.gitignore`). Su ruta está en `EVAL_BOOK_PDF` en `.env`.

## Riesgos

- **Calidad del texto del libro:** el PDF salió de calibre (EPUB a PDF), así que el texto debería extraerse bien. Las notas al final (páginas 165–176) pueden meter ruido en la búsqueda; si las evals lo muestran, se pueden excluir por documento.
- **Pregunta en inglés sobre un libro en español:** bge-m3 es multilingüe (similitud de 0,71 entre la misma frase en español e inglés). La búsqueda por palabras no ayuda entre idiomas; si falla, la mezcla de resultados todavía se apoya en los vectores.
- **Modelos `:free`:** tienen límites bajos y sus políticas de datos varían. Para las evals se usan modelos de pago (cuestan centavos).
- **El límite de 300 s** por función al desplegar en Vercel no afecta a una respuesta en vivo de 2 minutos como máximo (02). En local no hay límite.
