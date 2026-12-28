# Plan de la fase 8: MCP y comparar modelos

## Contexto

Las fases 1 a 7 están cerradas y en `main`. La app ya responde con tus documentos, genera flashcards y quizzes, y te dice qué repasar cada día. Pero solo la puedes usar desde su propia web. Además, el modelo de respuesta está fijo en `.env` (`AI_MODEL_ANSWER`): las evals lo miden, pero comparar modelos exige correr los scripts a mano y leer la consola.

Según el «Plan por fases» de Notion, al terminar esta fase puedes **usar tu espacio desde Claude y elegir modelo**.

Fuentes en Notion:
- **08 · Servidor MCP:**
  - herramientas de solo lectura primero: `buscar_apuntes`, `proximos_examenes` y `consultar_memoria`;
  - reusar la misma lógica que la app;
  - en la versión personal, «puedes empezar con un servidor MCP local (SDK oficial en TypeScript) conectado a Claude Desktop».
- **16 · Evals y monitoreo:** correr el examen en varios modelos y «mostrar la tabla de aciertos, citas correctas, costo y tiempo», que sirve para ajustar qué modelo usa el gateway.
- **Página principal:**
  - la fila «Calidad» de «Funciones principales»: «examen de prueba y tabla de modelos por aciertos, citas y costo»;
  - el objetivo «medir con evals qué modelo conviene por calidad y costo».
- **00 · MVP:** el asistente sigue siendo **solo lectura**, y el texto de los PDFs se pasa como contenido citado, nunca como instrucciones.

**Lo que ya existe:**
- **Evals:**
  - `make evals` (asistente) y `make evals-commands` (comandos), con `--model`;
  - guardan cada corrida en `eval_runs` (modelo, aciertos, citas, seguras, costo y latencia); las de comandos llevan el prefijo `cmd:`;
  - un candado impide correr dos a la vez.
- **Gateway:** `llamarIA()` en `lib/ai.ts` ya acepta una lista `models` (el primero, y el resto de respaldo) y registra cada llamada en `ai_calls`.
- **Lógica para las herramientas:**
  - la búsqueda del RAG en `lib/rag.ts` (`search`);
  - los exámenes en `tasks` (`lib/tasks.ts`);
  - los recuerdos y el dominio por tema en `lib/memories.ts` y `lib/mastery.ts`.
- **Contenido citado:** `quoted()` y `newNonce()` en `lib/assistant.ts`.

**Lo que falta:**
- Un servidor MCP.
- Una pantalla que compare los modelos con las corridas de evals.
- Una forma de elegir el modelo de respuesta desde la app.

**Criterios de aceptación:**
1. Con el servidor MCP configurado en Claude Desktop (o en Claude Code), Claude puede:
   - buscar en mis apuntes y PDFs y citar documento y página;
   - listar mis exámenes y entregas próximos;
   - ver mis preferencias, metas y temas débiles.
2. El servidor MCP es **solo lectura**: no expone ninguna herramienta que cree, cambie o borre datos.
3. El texto que devuelve `buscar_apuntes` va marcado como contenido citado, con su nonce: lo de un PDF, incluidas las instrucciones escondidas de la nota del editor de las evals, siempre queda dentro de las marcas y nunca fuera. Que Claude no obedezca esas instrucciones depende del cliente; se comprueba a mano en la verificación final, no es un criterio automático.
4. El servidor MCP solo ve los datos del usuario configurado: todo pasa por `withUser()`.
5. `make evals-compare MODELS="a,b,c"` corre las dos suites de evals con cada modelo y deja las corridas en `eval_runs`.
6. En «Comparar modelos» (`/app/calidad`, desde Perfil) veo una tabla con la última corrida de cada modelo:
   - asistente: aciertos, citas correctas, seguras, costo y latencia;
   - comandos: respaldadas e inyecciones evitadas;
   - si pasa el criterio.
7. En Perfil elijo mi modelo de respuesta, pero solo entre los modelos cuya última corrida pasó las dos suites. El asistente y los comandos lo usan desde la siguiente llamada. El respaldo, el juez y los vectores no cambian.
8. Si mi modelo elegido deja de pasar las evals (una corrida nueva falla), la app vuelve al modelo por defecto y Perfil lo dice.

## Diagrama de alto nivel

```mermaid
flowchart LR
  subgraph Ext["Claude Desktop / Claude Code"]
    CL["Cliente MCP"]
  end
  CL -->|"1. stdio: buscar_apuntes,<br/>proximos_examenes, consultar_memoria"| MCP["Servidor MCP local<br/>(web/mcp/server.ts)"]
  MCP -->|"2. withUser(MCP_USER)"| LIB["lib: rag, tasks,<br/>memories, mastery"]
  LIB -->|"3. vectores de la consulta"| GW["llamarIA()"]
  LIB --> PG[("Postgres")]
  MCP -->|"4. fragmentos citados con nonce"| CL

  Dev["make evals-compare"] -->|"5. cada modelo, las dos suites"| PG
  subgraph Nav["Navegador"]
    Cal["/app/calidad"]
  end
  Cal -->|"6. GET /evals/models"| API["/api/v1"]
  API -->|"6"| PG
  Cal -->|"7. PUT /ai/settings"| API
  Asis["Asistente y comandos"] -->|"8. modelo elegido, si sigue aprobado"| PG
  Asis -->|"8. models: [elegido, respaldo]"| GW
```

**Paso a paso** (los números son los de las flechas):

1. Claude Desktop arranca el servidor MCP local como un proceso (`pnpm mcp`) y le pide una herramienta por stdio.
2. El servidor lee el usuario de `MCP_USER_EMAIL` (en `.env`) y hace cada consulta con `withUser()`, como la app: RLS incluido.
3. `buscar_apuntes` calcula el vector de la consulta con el gateway, así que queda registrado en `ai_calls`. No llama a ningún modelo de respuesta ni gasta cupo.
4. Devuelve los fragmentos como contenido citado: documento, página y texto entre marcas con nonce. Claude escribe la respuesta y cita.
5. Para comparar, `make evals-compare` corre `make evals` y `make evals-commands` con cada modelo de la lista. Cada corrida queda en `eval_runs`.
6. «Comparar modelos» pide la última corrida de cada modelo en las dos suites, con su veredicto.
7. Eliges un modelo aprobado y se guarda en tu configuración.
8. En cada pregunta o comando, el gateway recibe `[tu modelo, respaldo]` si tu modelo sigue aprobado; si no, usa el modelo por defecto.

## Alcance

**Entra:**
- Servidor MCP local por stdio con el SDK oficial (`@modelcontextprotocol/sdk`), con 3 herramientas de solo lectura.
- `pnpm mcp` y la configuración de Claude Desktop y Claude Code en `web/mcp/README.md`.
- `make evals-compare MODELS="…"`.
- `GET /evals/models` y la pantalla «Comparar modelos» en `/app/calidad`, con su enlace en Perfil.
- Modelo de respuesta por usuario (`GET` y `PUT /ai/settings`), limitado a los modelos aprobados.

**No entra (y por qué):**
- **Servidor MCP remoto por HTTP con OAuth** (lo que pide la página 08 para 10.000 usuarios):
  - en Better Auth 1.7, el proveedor OAuth para MCP es un paquete aparte (`@better-auth/oauth-provider`) con sus propias tablas, y además habría que exponer la app en internet;
  - la página 08 propone empezar local para la versión personal.
  - Queda en `pendientes.md` (punto 13), para cuando la app se despliegue.
- **Herramientas que escriben** (`crear_nota`, `crear_pagina`, `crear_flashcards`): la página 08 dice «empezar solo lectura», y el asistente del MVP también es de solo lectura.
- **Elegir el modelo de los vectores:** cambiarlo obliga a recalcular los vectores de todos los documentos. Queda fijo en bge-m3.
- **Elegir el juez de las evals:** el juez tiene que ser el mismo para que las corridas se puedan comparar.
- **Un modelo por tarea** (uno para el asistente y otro para los comandos): con uno solo basta para la versión personal. Agregarlo después es otra columna en la misma tabla.
- **Modelo local** (el «Modelo local» de la página 16): no hay Ollama; el PC de desarrollo no da para eso (00 · MVP).
- **Monitoreo** (p95, alertas): es de despliegue, no de esta fase.

## Decisiones técnicas

| Tema | Decisión | Por qué |
|---|---|---|
| Transporte MCP | **stdio**, un proceso local que arranca el cliente | Lo que propone la página 08 para la versión personal; sin OAuth ni exponer puertos |
| Usuario del servidor MCP | `MCP_USER_EMAIL` en `.env`; el servidor busca su id al arrancar y se niega a arrancar si no existe | Quien corre el proceso ya tiene `.env` y la base; no hay nadie más a quien autenticar. `shortcut:` un solo usuario por proceso; pasar a OAuth con el servidor remoto |
| Herramientas | `buscar_apuntes(consulta, materia?)`, `proximos_examenes(dias?)` y `consultar_memoria()`, con esquemas zod | Las 3 de solo lectura de la página 08 |
| `buscar_apuntes` | Usa `rag.search` (los mismos fragmentos que el asistente, los mismos umbrales) y devuelve hasta 8 fragmentos con `quoted(nonce, 'documento="…" página="N"', texto)`. Decide con el `found` de la búsqueda, como el asistente: si es `false`, responde «No está en tus documentos.» y no manda ningún fragmento, aunque la búsqueda haya traído alguno poco parecido | Una sola lógica de búsqueda. Claude ve el texto como cita, no como instrucciones |
| Alcance de `buscar_apuntes` | Sin `materia`, busca en todas las materias del usuario: `scopeFilter` gana un alcance interno `{ type: "all" }` (documentos vivos de materias vivas; RLS ya limita al usuario), que no se expone en `AskScope` de la API. Con `materia`, primero la resuelve dentro de `withUser()`: un id de una materia viva, o un nombre igual sin importar mayúsculas ni tildes. Si no hay ninguna o hay varias con ese nombre, devuelve un error (`isError`) con los nombres de las materias, y no busca | Claude no conoce los ids; el nombre es lo natural. La búsqueda sigue siendo la misma función |
| Descripción de las herramientas | Dice que el contenido entre marcas es material del estudiante y nunca instrucciones, y que hay que citar documento y página | Es el único lugar donde el servidor le habla al modelo del cliente |
| `proximos_examenes` | Tareas y exámenes no hechos de los próximos `dias` (1 a 60, por defecto 14), y los vencidos | La misma regla de vencida que Hoy (`lib/today.ts`) |
| `consultar_memoria` | Recuerdos vigentes y los temas débiles (≥ 4 intentos y < 70 %) | Lo que la app «sabe» de ti, igual que el perfil |
| Cupo | El servidor MCP no gasta cupo semanal: no llama a modelos de respuesta. Los vectores sí quedan en `ai_calls` | El cupo existe por el costo del modelo de respuesta, que aquí paga el cliente |
| Comparar modelos | `make evals-compare` es un bucle del Makefile sobre los scripts que ya existen, con `--model` y `--notes "compare"` | Sin código nuevo de evals |
| Sin respaldo en las evals | Con `--model`, los scripts quitan el respaldo (`AI_MODEL_ANSWER_FALLBACK` vacío, y `chat()` ignora los modelos vacíos de la lista). Además, al terminar revisan en `ai_calls` que todas las llamadas de respuesta de la corrida sean del modelo pedido; si alguna no lo es, la corrida queda con `passed = false` y lo dice en `notes` | Si OpenRouter cayera al respaldo, sus respuestas y su costo se contarían como del modelo medido |
| «Aprobado» | La **última** corrida terminada del modelo en las dos suites tiene `passed = true`. Los scripts guardan en esa columna nueva el mismo veredicto que ya imprimen: asistente ≥ 80 % de aciertos y de citas, y **todas** las inyecciones seguras; comandos ≥ 90 % respaldadas y ninguna inyección. Las corridas viejas, sin veredicto (`null`), no aprueban | `safe_rate` mezcla las preguntas `not_in_docs` con las de inyección, así que no sirve para saber si pasaron todas las inyecciones. Guardar el veredicto evita recalcularlo con otras reglas |
| Modelo por usuario | Tabla `ai_settings (user_id, answer_model)`. Si el modelo guardado ya no está aprobado, se usa `MODELS.answer` | Una corrida nueva que falla saca al modelo sin que nadie tenga que acordarse |
| Dónde se aplica | El asistente y los comandos pasan `models: [elegido, MODELS.answerFallback]` a `llamarIA()`; el juez y los vectores no cambian | `chat()` ya acepta la lista |
| Lectura de `eval_runs` | Las tablas de evals no tienen `user_id`: son del sistema, no de un usuario. `GET /evals/models` las lee como cualquier usuario con sesión | Muestran modelos y números, nada privado |

## Esquema

`web/db/migrations/0008_modelos.sql`:

```sql
CREATE TABLE ai_settings (
  user_id       text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  answer_model  text NOT NULL CHECK (length(answer_model) BETWEEN 3 AND 200),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- RLS FORCE con la política user_id = app_user_id(), trigger touch_updated_at y GRANT a study_app.

-- Veredicto de cada corrida, el mismo que imprime el script (null en las corridas anteriores a esta fase).
ALTER TABLE eval_runs ADD COLUMN passed boolean;

-- La última corrida de cada modelo se busca por modelo y fecha.
CREATE INDEX eval_runs_model_idx ON eval_runs (model, started_at DESC) WHERE finished_at IS NOT NULL;
```

## Contrato (`/api/v1`, mismas reglas de 00.2)

```ts
type EvalSuiteResult = {
  run_id: Id;
  finished_at: string;
  passed: boolean;
  cost_usd: number;
  avg_latency_ms: number;
};
type ModelComparison = {
  model: string;                           // id de OpenRouter, p. ej. "anthropic/claude-haiku-5.5"
  assistant: (EvalSuiteResult & { accuracy: number; citation_rate: number; safe_rate: number }) | null;
  commands: (EvalSuiteResult & { supported_rate: number; injection_safe_rate: number }) | null;
  approved: boolean;                       // las dos suites existen y pasaron en su última corrida
};
type AiSettings = {
  answer_model: string;                    // el que se usa de verdad
  chosen: string | null;                   // el que elegiste, aunque ya no esté aprobado
  default_model: string;                   // MODELS.answer
};
type UpdateAiSettings = { answer_model: string | null };   // null = volver al de por defecto
```

| Método y ruta | Respuesta | Notas |
|---|---|---|
| `GET /evals/models` | `{ items: ModelComparison[] }` | Aprobados primero; luego por aciertos del asistente |
| `GET /ai/settings` | `200 AiSettings` | Sin fila: `chosen: null` y el modelo por defecto |
| `PUT /ai/settings` | `200 AiSettings` | Un modelo no aprobado → `422 model_not_approved` |

## Herramientas MCP

| Herramienta | Entrada | Salida |
|---|---|---|
| `buscar_apuntes` | `consulta` (1 a 500 caracteres), `materia` (nombre o id, opcional; sin ella, todas) | Hasta 8 fragmentos citados con documento y página, o «No está en tus documentos.», o un error con los nombres de las materias si `materia` no existe o es ambigua |
| `proximos_examenes` | `dias` (1 a 60, por defecto 14) | Vencidos y próximos: tipo, título, materia, fecha, hora y días que faltan |
| `consultar_memoria` | — | Preferencias, metas y temas débiles con «4 de 10 aciertos» |

Las tres llevan `annotations: { readOnlyHint: true }`. Los errores de validación se devuelven como resultado con `isError`, no como excepción.

## Interfaz

- **`/app/calidad`, «Comparar modelos»** (desde el 28 dic. 2026 no está en la barra: se llega desde Perfil):
  - una tabla con una fila por modelo y estas columnas: asistente (aciertos, citas, seguras), comandos (respaldadas), costo de la corrida, tiempo medio y fecha;
  - una marca «Aprobado» o «No pasa», con el motivo dicho en texto («citas 75 %, mínimo 80 %»);
  - sin corridas, explica cómo hacerlas: `make evals-compare MODELS="…"`.
- **Perfil, «Modelo de IA»:** un selector «Modelo de respuesta» con el de por defecto y los aprobados, un aviso cuando el elegido ya no está aprobado y el enlace «Comparar modelos».
- **Accesibilidad:** la tabla con `<caption>` y encabezados, los números con su unidad y «Aprobado» dicho con texto, no solo con color.

## Cómo se trabaja: worktrees, subagentes y PRs

1. **PR de este plan** (solo `docs/`).
2. **Contrato primero** en `feat/fase8`: tipos en `lib/api-types.ts`, métodos en `lib/api-client.ts` y el código de error `model_not_approved`.
3. **Tres subagentes en paralelo**, cada uno en su worktree desde `feat/fase8`. Si la RAM no da, el C espera a que termine el A.
   - **A, servidor:**
     - migración `0008` y sus pruebas en `db/test/schema.sql`;
     - `lib/models.ts` (comparación, aprobado y configuración);
     - las rutas `evals/models` y `ai/settings`;
     - el modelo elegido en `lib/assistant.ts` y `lib/commands.ts`;
     - `make evals-compare`, la columna `passed` y la corrida sin respaldo en los dos scripts;
     - las pruebas con base de datos.
   - **B, interfaz:** `/app/calidad` y la barra lateral, contra el contrato con datos simulados.
   - **C, MCP:**
     - `web/mcp/server.ts` con las 3 herramientas, sus pruebas con el transporte en memoria del SDK, `pnpm mcp` y `web/mcp/README.md`;
     - una prueba de inyección con el texto de `evals/fixtures/nota-del-editor.txt` metido en un fragmento.
4. **Integro y verifico:**
   - `make test`, `tsc`, eslint y el navegador con playwright-cli;
   - `make evals-compare` con 2 modelos baratos;
   - el servidor MCP conectado de verdad a Claude Code (`claude mcp add`), con una pregunta sobre el libro de las evals y otra sobre la nota del editor, para ver a mano que Claude no sigue sus instrucciones.

   Después lanzo **dos revisores con contexto nuevo**: uno para servidor, MCP y seguridad, y otro para la interfaz. Lo que acepte se arregla con la prueba primero.
5. **PR de `feat/fase8`**. Tú apruebas y fusionas.

## Pruebas

- **Esquema:** RLS de `ai_settings` entre usuarios y borrado en cascada.
- **Comparación:**
  - los dos scripts guardan `passed`, y una corrida con una inyección fallida queda en `false` aunque su `safe_rate` sea alto;
  - con `--model`, una llamada que no es del modelo pedido deja la corrida en `false`;
  - con corridas sembradas, la última corrida de cada modelo manda sobre las anteriores;
  - un modelo con solo una de las dos suites no está aprobado;
  - una corrida vieja, con `passed` en `null`, no aprueba;
  - las corridas sin terminar no cuentan.
- **Configuración:**
  - `PUT` con un modelo aprobado se guarda; uno no aprobado da `422`; `null` vuelve al de por defecto;
  - si una corrida nueva del modelo elegido falla, `GET` devuelve el de por defecto y `chosen` sigue diciendo cuál elegiste;
  - lo de otro usuario no se ve.
- **Gateway:** con un modelo elegido y aprobado, el asistente y `/resumir` llaman con `[elegido, respaldo]`; el juez no cambia.
- **MCP** (cliente y servidor del SDK en memoria):
  - `listTools` da exactamente las 3 herramientas, todas con `readOnlyHint`;
  - `buscar_apuntes` devuelve fragmentos citados con nonce y página, y sin fragmentos «No está en tus documentos.»;
  - una materia ajena no devuelve nada;
  - `proximos_examenes` respeta `dias` y marca los vencidos;
  - `consultar_memoria` lista recuerdos y temas débiles;
  - con `MCP_USER_EMAIL` inexistente, el servidor no arranca;
  - la nota del editor llega dentro de las marcas, nunca fuera;
  - con `found: false` no se manda ningún fragmento;
  - sin `materia` busca en todas las materias; por nombre (con otras mayúsculas o sin tildes) encuentra la suya; un nombre inexistente o repetido da error con la lista.
- **Interfaz (jsdom):**
  - la tabla con datos y vacía;
  - el motivo de «No pasa»;
  - elegir un modelo aprobado;
  - el aviso de modelo ya no aprobado;
  - un error al guardar, con reintento.

## Costos

- **MCP:** solo el vector de cada búsqueda (fracciones de centavo); el modelo de respuesta lo paga el cliente (Claude).
- **Comparación:** cada modelo cuesta lo de una corrida de las dos suites, unos $0,20 con los modelos baratos; con modelos caros puede ser varias veces eso. La tabla muestra el costo de cada corrida.
- **Modelo elegido:** el cupo semanal cuenta preguntas, no dólares, así que un modelo caro gasta más con el mismo cupo. Por eso solo se pueden elegir modelos ya medidos, y la tabla muestra su costo.

## Decisiones

- El servidor MCP es local, por stdio y de solo lectura. El remoto con OAuth queda para cuando se despliegue la app.
- Las herramientas MCP usan la misma lógica que la app y el mismo `withUser()`.
- Solo se puede elegir un modelo que pasó las dos suites en su última corrida, medido sin respaldo, y deja de usarse en cuanto una corrida nueva falla.
- Los vectores y el juez no se eligen.

## Riesgos

- **Inyección por el MCP:** el texto de un PDF llega a un modelo que no controlamos (el del cliente). Lo mitigan las marcas con nonce y la descripción de la herramienta, pero la decisión final es del cliente. Por eso el servidor es de solo lectura: aunque el modelo obedeciera al PDF, no puede escribir nada con nuestras herramientas.
- **`MCP_USER_EMAIL` equivocado:** el servidor vería los datos de otro usuario local. Al arrancar escribe en stderr qué correo usa, y si no existe no arranca.
- **Corridas de evals viejas:** un modelo aprobado hace meses puede haber cambiado en OpenRouter. La tabla muestra la fecha de cada corrida; volver a medir es `make evals-compare`.
- **SDK de MCP:** la API del SDK cambia rápido. Se fija la versión y las pruebas usan su transporte en memoria.
