# Atril web: de app de estudio a app para lectores

## Contexto

La app actual gira alrededor de la materia, pero su dueño **lee más de lo que estudia**. El centro pasa a ser el libro, con la calma y el aspecto de Atril (`../atril`), y lo útil de aquí queda al servicio de la lectura.

**Decidido por el usuario**
- Evolucionar esta app por fases, con un modelo de libros de verdad (camino A).
- Aspecto «Galería nocturna» de Atril y nombre **Atril**.
- Libros en PDF **y en papel**.
- Se conservan, adaptados: tarjetas, pomodoro con sonidos, metas y racha, páginas y **todas las funciones de IA**.
- Salen de la interfaz, sin borrar datos: exámenes, tareas, temas débiles y Calidad.

**Caminos descartados**
- *Cambiar solo la interfaz:* cada libro seguiría obligado a estar en una sola Sala.
- *Llevar nube e IA a Atril de escritorio:* habría que rehacer casi todo y se perdería el navegador.

**No se hace:** motor nativo, vigilancia de carpetas, EPUB, uso sin conexión, sincronización con Atril de escritorio, interfaz en inglés, metas diarias nuevas.

**Sería un fracaso si** se pierden datos, si algo suena a examen, o si leer exige organizar antes.

## Cómo queda

| Hoy | Pasa a ser |
|---|---|
| Hoy | **Inicio**: seguir leyendo con el último subrayado, en curso, favoritos, Salas; páginas de hoy y racha en una línea discreta |
| Materias | **Salas**: un libro puede estar en varias o en ninguna |
| Documentos y Lecturas | **Libros**: una sola ficha, con o sin PDF |
| Páginas | **Cuadernos**: de un libro, de una Sala o sueltos |
| Repaso | **Recordar**: tarjetas, sin tono de examen |
| Pomodoro | **Sesión de lectura**: tiempo y sonido, ligada al libro abierto |
| Asistente | Pregunta sobre el libro, la Sala o toda la biblioteca |

Barra lateral: Inicio · Todos los libros · Favoritos · Cuadernos · Recordar · Salas · «Añadir un libro» · Ajustes.

## Diagrama de alto nivel

```mermaid
flowchart LR
  U[Lector] -->|1 añade PDF o libro en papel| B[Biblioteca]
  B -->|2 crea la ficha| R[(readings = libro)]
  B -->|3 sube PDF y portada| S3[(S3)]
  S3 -->|4 cola| W[Worker: texto y vectores]
  W -->|5 fragmentos| D[(documents, chunks)]
  U -->|6 abre| L[Lector]
  L -->|7 guarda página y punto exacto| R
  L -->|8 subrayados y notas| D
  R -->|9 Salas y cuadernos| C[(subject_readings, pages)]
  U -->|10 pregunta| A[Asistente]
  A -->|11 busca en libro, Sala o biblioteca| D
```

**Paso a paso:** (1) Se arrastra un PDF o se escribe la ficha de un libro en papel; no se pide Sala. (2) Se crea la ficha. (3) El navegador sube el PDF y la primera página como portada. (4-5) El worker procesa como hoy. (6) Un PDF se abre en el lector donde se dejó; un libro en papel abre su ficha. (7) La posición se guarda sola; en papel se escribe a mano. (8) Subrayar funciona igual. (9) El libro puede ir a Salas y tener cuadernos. (10-11) El asistente responde citando la página.

## Modelo de datos (`web/db/migrations/0014_libros.sql`)

Internamente siguen los nombres `subjects`, `readings` y `pages`; solo cambia el texto de la interfaz. Renombrarlos tocaría unos 40 archivos sin beneficio para el lector.

- **`readings` es el libro.** Nuevas columnas: `favorite`, `page_offset real` (punto dentro de la página), `last_read_at`, `cover_color`. `pages_read` es la página actual. Total de páginas: `coalesce(total_pages, documents.page_count)`, así el worker no cambia.
- Índice único parcial: un solo libro vivo por `document_id`.
- **`subject_readings`** (`subject_id`, `reading_id`, `user_id`): FK compuestas, RLS con FORCE y GRANT, como en `0006_repaso.sql`.
- Se quitan `documents.subject_id` y `readings.subject_id` después de copiarlos a `subject_readings`.
- `pages`: `subject_id` opcional y `reading_id` nuevo; como mucho uno de los dos.
- `flashcards` y `quizzes`: `subject_id` opcional. Las que salen de un subrayado obtienen el libro por su origen.
- `focus_sessions.reading_id` e `images.reading_id` (la portada es la última imagen subida del libro).
- `assistant_messages`: alcance `library`, con `scope_id` nulo solo en ese caso.

**Conversión de datos**
- Cada PDF vivo sin lectura recibe una, con `id = documents.id`. Los PDF nuevos crean su libro igual, en la misma transacción.
- Si un PDF tiene varias lecturas, queda la más reciente (`updated_at`, y a igualdad el `id` mayor) y **antes** de mandar las otras a la papelera recibe lo suyo:
  - progreso: la página más alta (sin pasar de las del PDF) y el estado más avanzado (por leer < leyendo < leída);
  - meta y autor: los de la que queda; si no tiene, los de la más reciente que sí;
  - historial (`reading_log`): se pasa entero, así no cambian las páginas leídas de cada día;
  - materias: todas las de las lecturas y la del PDF. El título es el de la que queda.
- `subject_id` de tarjetas, quizzes y notas nacidos de un subrayado se vacía **solo si la materia está viva**; si no, reaparecería lo que se borró con ella.
- Los `UPDATE` necesitan `NO FORCE ROW LEVEL SECURITY` un momento, como en `0012_clave_propia.sql`.

**Borrar una Sala** deja de borrar su contenido: quita las pertenencias y sus cuadernos, tarjetas, quizzes y notas quedan sueltos. **Quitar un libro** manda a la papelera la ficha y su PDF, con la lógica de `documents.remove`; sus cuadernos quedan sueltos.

## Fases (un PR cada una; la app funciona entre una y otra)

### 0. Preparación — ✅ completada (PR #70)
- Llevar este plan a `docs/plan-lectores.md`.
- `Makefile`: `make migrate F=…`, que hace `pg_dump` de `study` en `web/.data/backups/` (comprobar que git lo ignora) y aplica **solo ese archivo** en una transacción. Hoy solo existe `db-reset`, que borra la base.

### 1. Modelo de libros — ✅ completada (PR #71)
- Migración, `make test`, `make db-pull`.
- Servicios en `web/lib/`: `readings.ts` (ficha completa, Salas, favorito), `documents.ts`, `subjects.ts` (`remove`), `pages.ts`, `flashcards.ts` (`resolveSubject`, `visible`), `quizzes.ts`, `notes.ts`, `highlights.ts`, `search.ts`, `mastery.ts`, `today.ts`, `focus.ts`, `images.ts`, `rag.ts` (`scopeFilter`), `assistant.ts`; también `web/mcp/server.ts`, los scripts de evals y `api-types.ts`.
- API: las Salas de un libro van en `subject_ids` (`POST` y `PATCH /readings`), y la posición en `PUT /readings/{id}/position`; `POST /documents/upload-url` ya no exige Sala. El título del libro se copia a `documents.title`, que es el que usan las citas.
- Las pantallas actuales reciben solo lo necesario para seguir funcionando.

### 2. Aspecto y nombre — ✅ completada (PR #73)
- `web/app/globals.css`: tokens de `../atril/src/index.css` sobre las variables que ya existen (`--app`, `--sheet`, `--ink`, `--accent`…), así los componentes cambian sin reescribirse. Radios, sombras y los dos temas.
- Cormorant Garamond e Inter con `next/font`. Logotipo y nombre en `logo.tsx`, metadatos, iconos, acceso y correos.
- Oscuro por defecto: en `lib/tema.ts`, «sistema» pasa a guardarse de forma explícita.
- Subrayados: los cuatro pigmentos de Atril más un quinto para el morado. Significados por defecto: Idea, Cita, Vocabulario, Duda, Importante. Los que el usuario haya editado no cambian.

### 3. Biblioteca — ✅ completada (PR #75 y #76)
En dos PR. **Primero, leer y ordenar:** posición de lectura (adelantada de la fase 4), Inicio, Todos los libros, Favoritos, Salas, Cuadernos, barra lateral y portada tipográfica. **Después, añadir libros:** ficha del libro, añadir soltando un PDF o en papel, y portada, color y autor del PDF.
- Portar de Atril a `web/app/app/biblioteca/`: `Cover.tsx`, `identity.ts`, `sections.tsx`, `BookFilters.tsx`, `BookGrid.tsx`, `BookMenu.tsx`, `CollectionScreen.tsx`, `format.ts`. Se cambia el acceso a datos (Tauri y TanStack → `api-client.ts` y `next/link`) y los textos quedan en español.
- Rutas: `/app` (Inicio), `/app/libros`, `/app/favoritos`, `/app/s/[id]` (Sala), `/app/l/[id]` (ficha: datos, Salas, meta, página actual en papel, cuadernos).
- `sidebar.tsx` nueva. El árbol de páginas con arrastre se muda a `/app/cuadernos`.
- Añadir libro: soltar un PDF en cualquier punto o rellenar la ficha de uno en papel. Reutiliza `uploadDocument`, el progreso y «Reintentar» de `documentos.tsx`.
- Portada, color y autor: pdf.js en el navegador al subir. Los PDF que ya existen la obtienen al abrirlos por primera vez; hasta entonces llevan la portada tipográfica.

### 4. Lector — ✅ completada (PR #77 y #78)
- **Posición** (hecha en la fase 3): `pdf-view.tsx` informa página y punto; se guarda con espera de 1 s y al salir (`keepalive`). `Jump` acepta `offset` para volver al mismo sitio.
- Un salto por enlace, cita o búsqueda **no** cambia la posición guardada hasta que se sigue leyendo desde ahí; mientras tanto se ofrece «Volver a la p. N».
- Al llegar al final, el libro pasa a terminado. Se puede cambiar desde su menú.

En dos PR, sin cambios en la base de datos.

**PR 1, la página sola:**
1. **Sin marco:** en el lector no hay barra lateral, fila superior ni cabecera. La preferencia de barra plegada no cambia al salir.
2. **Píldora flotante abajo:** volver a la biblioteca, título (abre la ficha), «Volver a la p. N», página, «Aspecto» (zoom y tono de la hoja), «Notas» (Subrayados, Referencias y Colores), pomodoro y asistente. Es la misma fila superior de la app con otro aspecto (`web/app/app/marco.tsx`), así que el pomodoro y el asistente no se desmontan al entrar o salir.
3. **Se oculta a los 2 segundos**, según `useChromeVisibility.ts` de Atril. Vuelve al mover el ratón, pulsar Tab, tocar la hoja o si algo de dentro recibe el foco. No se oculta con el foco de teclado dentro (el de un clic no cuenta), un menú o panel abierto, texto seleccionado o un error a la vista.
4. **Las notas empiezan cerradas**, salvo que se llegue a un subrayado desde un enlace o la búsqueda. En el celular taparían la hoja: se abren solo con su botón.

**PR 2, el libro a mano:**

5. **Sesión de lectura:** el pomodoro pasa a llamarse así en toda la app y guarda `reading_id` (el servidor ya lo acepta).
6. **Asistente sobre el libro abierto**, aunque esté en una Sala (adelantado de la fase 5). Las conversaciones anteriores siguen en su Sala.
7. **Panel «Cuadernos»** del libro, junto a Subrayados, Referencias y Colores: lista los suyos y crea uno. Cada uno se abre en su pantalla, y al volver se sigue en la misma página.

Queda fuera: editar un cuaderno al lado del PDF, y elegir el alcance del asistente (fase 5).

### 5. IA, Recordar y metas — ✅ completada (PR #79 y #80)
En dos PR, sin cambios en la base de datos.

**PR 1, el asistente elige dónde buscar:**
1. **Selector «Buscar en».** En el lector, por defecto este libro; en un cuaderno, el cuaderno con su libro o su Sala; en la pantalla de una Sala, esa Sala; en el resto, toda la biblioteca. Siempre se puede elegir otra Sala o toda la biblioteca.
2. **La elección vale hasta cambiar de pantalla**, y cada sitio conserva su conversación. Abrir una cita no cambia de conversación.
3. **«Preguntar» desde un subrayado** va siempre a su libro. **Buscar** usa la Sala filtrada o, sin filtro, toda la biblioteca, también desde el lector.

**PR 2, Recordar, racha y metas:**

4. **Repaso pasa a llamarse Recordar**, en `/app/recordar`; `/app/repaso` redirige.
5. **Cada tarjeta muestra su libro y su página**, con enlace al subrayado en el lector, o su cuaderno.
6. **Sin la pestaña de quizzes:** los guardados van debajo de las tarjetas, solo si existen. `/quiz` y los demás comandos siguen en los cuadernos.
7. **La racha cuenta también los días de `reading_log`** en los que se avanzó al menos una página, en PDF o en papel.
8. **Meta por libro en Inicio:** con fecha en «Terminarlo antes del», las páginas al día que faltan; si ya pasó, solo la fecha.

Queda fuera: una meta diaria general, y editar o borrar tarjetas desde Recordar.

### 6. Limpieza — ✅ completada (PR #81)
- Borrar `hoy.tsx`, `agenda/`, `documentos/` y sus tests. Las tablas, la API de tareas y de dominio y el MCP se quedan. Redirigir `/app/documentos` y `/app/agenda` a `/app`; Calidad queda solo por URL, sin enlace en Ajustes.
- Ajustes pierde la tabla «Dominio por tema». `GET /today` devuelve solo las páginas de hoy y la racha.
- La ficha deja de consultar cada 3 s sin fin: tras dos minutos, cada 30 s.
- Actualizar `AGENTS.md`, `README.md`, capturas y `docs/pendientes.md`. `AGENTS.md` dirá que `docs/plan-lectores.md` manda sobre Notion en lo que se contradigan; actualizar Notion se propone aparte.

## Riesgos
- **Pérdida de datos en la migración:** copia previa, transacción única y ensayo sobre una restauración de la copia antes de tocar `study`.
- **Aislamiento entre usuarios:** cada tabla y FK nueva se prueba con dos usuarios en `rls.test.ts`.
- **Vuelta atrás:** tras la fase 1 el código anterior no funciona con la base nueva; se vuelve restaurando la copia.

## Verificación
- Cada fase: `make test`, `pnpm lint` y `pnpm build` en `web/`.
- Fase 1, tests nuevos en `web/db/test/`: libro en dos Salas y en ninguna; borrar una Sala conserva los libros; un libro ajeno da 404; asistente por libro, Sala y biblioteca; repetir un `POST` no duplica.
- Migración: contar libros, subrayados, notas, tarjetas y páginas vivos antes y después. Solo puede cambiar el número de lecturas, y cada diferencia debe explicarse.
- Fase 4: test de posición (guardar, volver, salto que no la pisa).
- En el navegador con `playwright-cli` y `make dev` + `make worker`: subir un PDF sin Sala, leer, cerrar y volver al mismo punto; subrayar y preguntar; añadir un libro en papel y avanzar su página; ver ambos en una Sala. En claro, oscuro y ancho de móvil, y solo con teclado.
- Revisar cada pantalla nueva con la skill `deslop-ui`.

## Forma de trabajo
Una rama y un PR por fase; el usuario revisa y hace merge. Commits y PR sin atribución a Claude. Antes de cada fase se detallan sus tareas; la aprobación de este plan arranca solo las fases 0 y 1.
