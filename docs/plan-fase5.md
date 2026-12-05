# Plan de la fase 5: lector de PDF con subrayado y enlaces

## Contexto

Las fases 1 a 4 están cerradas, revisadas y en `main`. Ya puedes subir PDFs, preguntarle al asistente y ver la página citada, pero todavía no puedes **leer** el PDF dentro de la app, subrayarlo ni relacionar lo que subrayas con tus páginas.

Según el «Plan por fases» de Notion, al terminar esta fase puedes **subrayar, convertir fragmentos en notas y enlazarlos con tus páginas**.

Fuentes en Notion:
- Filas 3 y 4 de **00 · MVP** y sus criterios de aceptación.
- Secciones «Subrayados», «Notas» y «Enlaces y backlinks» de **00.2 · Contratos**.
- **09 · Páginas, bloques y enlaces**.
- En la página principal: «Lector de PDF», «Subrayar y crear una nota» y «Relacionar subrayados, notas y páginas».

**Lo que ya existe:**
- **Tablas:** `highlights`, `notes` y `links`, con RLS, FK compuestas `(x_id, user_id)`, `search` generado por idioma e índices de backlinks (`0001_mvp.sql`). El enum `highlight_color` tiene amarillo, verde, azul, rojo y morado.
- **Documentos:** la API (`file` responde 302 al enlace firmado, que en desarrollo pasa por el proxy `/_s3`) y la página `/app/documentos`.
- **Citas del asistente:** abren `/api/v1/documents/{id}/file#page=N` en el visor del navegador. Esta fase las lleva al lector propio.
- **Pendiente de esta fase:** `web/lib/rag.ts` ya anota que «el refuerzo a lo enlazado llega con la fase 5».

**Lo que falta:**
- El lector de PDF.
- La API de subrayados, notas, enlaces y backlinks.
- Las menciones `@` en el editor.
- El panel de referencias entrantes.

**Criterios de aceptación** (de 00 · MVP y del plan por fases):
1. Abro un PDF dentro de la app, paso de página y hago zoom sin que se trabe. Un PDF de 300 páginas no se carga entero de una vez.
2. Selecciono texto, elijo un color y el subrayado queda guardado: al recargar sigue en el mismo lugar, con cualquier zoom.
3. **Subrayo un fragmento, creo una nota desde él y la enlazo a una página; la página muestra el backlink** (criterio del MVP).
4. En una página escribo `@` y elijo una página, una nota o un subrayado. Al guardar queda el enlace, y el destino lo muestra en su panel de referencias. Al hacer clic en un subrayado mencionado, se abre el PDF en ese lugar.
5. Si borro algo enlazado, el enlace queda marcado como roto en vez de desaparecer.
6. Las citas del asistente abren el lector en la página citada.
7. Las evals siguen en **≥ 80 %** de aciertos y de citas después del refuerzo a lo subrayado y enlazado.

## Diagrama de alto nivel

```mermaid
flowchart LR
  subgraph Nav["Navegador"]
    Lector["Lector /app/d/[id]<br/>react-pdf, páginas virtualizadas"]
    Editor["Editor de páginas<br/>menciones @"]
    Refs["Panel «Referencias»"]
  end
  Lector -->|"1. PDF por enlace firmado (302)"| S3[("S3")]
  Lector -->|"2. subrayados (posición 0..1), notas y «Enlazar a página»"| API["/api/v1"]
  API -->|"3. subrayados, notas y enlaces"| PG
  Editor -->|"4. GET /mentions/search y PATCH /pages/{id}"| API
  API -->|"5"| Sync["syncLinks: el contenido de la página<br/>rehace sus enlaces"]
  Sync -->|"5"| PG
  Refs -->|"6. GET /backlinks"| API
  API -->|"7"| Trash["Papelera: los enlaces que llegan<br/>quedan rotos"]
  Trash -->|"7"| PG[("Postgres<br/>highlights, notes, links, highlight_labels")]
  PG -->|"8"| RAG["RAG: más peso a lo subrayado<br/>y a lo que menciona la página"]
```

**Paso a paso** (los números son los de las flechas):

1. El lector abre el PDF con un enlace firmado y dibuja solo las páginas visibles y las cercanas.
2. Al seleccionar texto se crea un subrayado, con su posición relativa a la página; desde él se crean notas y enlaces a páginas.
3. La API los guarda en Postgres.
4. En el editor, `@` busca páginas, notas y subrayados, y al guardar la página se manda su contenido con las menciones.
5. En el mismo guardado, `syncLinks` rehace los enlaces de esa página a partir de sus menciones.
6. El panel «Referencias» muestra quién enlaza a lo que estás viendo.
7. Al mandar algo a la papelera, los enlaces que llegan a él quedan marcados como rotos.
8. El asistente da más peso a los fragmentos subrayados y a lo que menciona la página abierta.

## Alcance

**Entra**
- **Lector de PDF** en `/app/d/[id]`:
  - Páginas virtualizadas: solo se dibujan las visibles y las cercanas.
  - Zoom, salto a página (`?page=N`) y salto a un subrayado (`?h=<id>`).
  - Capa de texto seleccionable.
  - Desde la lista de `/app/documentos`, cada PDF listo abre el lector.
- **Subrayados:**
  - Al seleccionar texto aparece un menú con los 5 colores.
  - Se guarda la página, el texto, el color y la posición en **coordenadas normalizadas a la página** (0 a 1), así que no dependen del zoom.
  - Se puede cambiar el color y mandar a la papelera.
  - Una lista lateral muestra los subrayados del documento por página.
- **Notas:**
  - Desde un subrayado se crea una nota de texto plano (`body`). También se puede crear una nota suelta en una materia.
  - Se editan y se mandan a la papelera.
  - En el lector, la nota se ve junto a su subrayado y desde ella se vuelve al lugar exacto.
- **Enlaces:**
  - **«Enlazar a página»** desde un subrayado o una nota usa `POST /links` (origen: subrayado o nota; destino: página).
  - **Menciones `@` en el editor:** un menú de sugerencias busca páginas, notas y subrayados por título o texto, e inserta una mención (inline content propio de BlockNote, con tipo, id y texto visible).
  - Al guardar la página (`PATCH /pages/{id}`), el servidor lee las menciones del contenido y actualiza `links` en la misma transacción. Así lo dice 00.2: el contenido es la única fuente.
- **Backlinks:**
  - `GET /backlinks` y un panel «Referencias» en la página, en la nota y en el subrayado.
  - Cada referencia muestra el título del origen, un fragmento y si está rota.
- **Enlaces rotos:** al mandar a la papelera una página, nota, subrayado o documento, los enlaces que llegan a él quedan con `broken = true`, en la misma transacción.
- **RAG:**
  - **Más peso a lo subrayado:** un fragmento que contiene un subrayado suma puntos en la mezcla RRF.
  - **Desde una página, más peso a lo enlazado a ella:** documentos y subrayados que la página menciona.
  - Las evals se vuelven a correr para medir el cambio.
- **Citas del asistente:** abren `/app/d/{id}?page=N` en lugar del visor del navegador.

**No entra (fases siguientes)**
- **Menú del subrayado con IA** (Explicar, Flashcard, Preguntar): fase 6. Esta fase deja solo «Nota» y «Enlazar a página».
- **Flashcards y resumen de subrayados:** fases 6 y 7.
- **Subrayar PDFs escaneados:** no tienen capa de texto. Se hará cuando llegue el OCR.
- **Restaurar desde la papelera** (y «desromper» los enlaces).
- **Notas con bloques ricos:** las notas son texto plano, como dice el contrato.
- **Búsqueda básica** (`GET /search`, fila 5 del MVP): va en la **fase 5b**, justo después de esta (decidido el 4 dic. 2026). Las columnas `search` de subrayados y notas quedan listas para ella.

## Decisiones técnicas

| Tema | Decisión | Por qué |
|---|---|---|
| Librería del lector | **`react-pdf` 11** (MIT, React 19, sobre `pdfjs-dist`) con una **capa de subrayado propia**. `react-pdf-highlighter` queda como plan B | Notion propone `react-pdf-highlighter`, pero su última versión es `8.0.0-rc.0`, de 2024. Además fija un pdf.js viejo y no promete React 19 (la variante `-extended` pide React 18). `react-pdf` está al día y pide React 19. La primera tarea de la tanda 1 es una prueba corta de las dos opciones en Next 16; si `react-pdf-highlighter` funciona sin parches, se usa |
| Formato de `position` | El de react-pdf-highlighter: `{ boundingRect, rects[], pageNumber }`, con `x1, y1, x2, y2, width, height`, pero normalizado (`width = height = 1`) | Cumple 00.2 sin migrar, y el mismo subrayado se ve igual con cualquier zoom |
| De selección a rectángulos | `Range.getClientRects()` sobre la capa de texto, unidos por línea y divididos por el tamaño de la página | Es el método del navegador. Funciona con selecciones de varias líneas y deja fuera los márgenes |
| Worker de pdf.js | Se sirve desde `public/` (copiado en `postinstall`) o con `new URL(..., import.meta.url)`; se elige el que funcione con Turbopack | Es un riesgo conocido de Next. Lo resuelve la prueba inicial |
| Menciones | Inline content `mention` de BlockNote (`createReactInlineContentSpec`) con `{ type, id, label }`. El menú se abre con `@` (`SuggestionMenuController`). `[[` se agrega solo si BlockNote lo permite sin parches | 00.2 manda leer las menciones del contenido. BlockNote solo acepta un carácter como disparador |
| Enlaces desde el editor | `syncLinks(tx, page)` dentro del `PATCH`: borra y vuelve a insertar las filas de esa página (`source_type='page'`). Cada destino debe ser del usuario: los ajenos o inexistentes se descartan sin error. Los que están **en la papelera se conservan con `broken = true`**, para que una mención a algo borrado no desaparezca al volver a guardar | Lo ajeno no existe (404 implícito), y un enlace roto debe seguir viéndose como roto |
| Enlaces rotos | Se marcan en el mismo `remove()` de cada tipo; las materias se marcan en cascada | Sin triggers nuevos, igual que la papelera actual |
| Colores | Los 5 colores del enum son fijos, pero su **significado lo edita el usuario**. Por defecto: amarillo = definición, verde = fórmula, azul = ejemplo, rojo = duda (tokens `hl-*` del diseño) y morado = importante (token nuevo) | Decidido el 4 dic. 2026. Lo que se guarda en el subrayado es el color, no el nombre: cambiar un significado no reescribe nada. La memoria de la fase 7 buscará las dudas por color (`red`), no por nombre |
| Refuerzo en RAG | Un término más en la suma RRF: `+ 1/(60 + 1)` si el fragmento contiene un subrayado o es de un documento enlazado a la página del alcance. Se ajusta con las evals | Es un cambio pequeño y medible. Si baja el puntaje, se revierte |

## Esquema

`highlights`, `notes` y `links` ya están. La migración `0005_subrayado.sql` agrega una sola tabla para los significados editables:

- `highlight_labels (user_id text PRIMARY KEY, labels jsonb NOT NULL, updated_at)`, con RLS como el resto.
- Si no hay fila, la API devuelve los valores por defecto (igual que `focus_settings`).

Si la tanda 1 encuentra un índice que falta (por ejemplo, para buscar subrayados por texto en el menú `@`), va en la misma migración, con su prueba en `schema.sql`.

## Contrato (`/api/v1`, mismas reglas de 00.2)

| Método y ruta | Cuerpo | Respuesta |
|---|---|---|
| `GET /documents/{id}/highlights` | — | `200 { items: Highlight[] }` |
| `POST /highlights` | `{ id, document_id, page_number, color, text, position }` | `201 Highlight` · `id_conflict` |
| `PATCH /highlights/{id}` | `{ color }` | `200 Highlight` |
| `DELETE /highlights/{id}` | — | `204` (papelera, con sus notas; rompe los enlaces que llegan) |
| `GET /notes?highlight_id=`, `?subject_id=` o `?document_id=` (notas de sus subrayados vivos) | — | `200 { items: Note[], next_cursor }` |
| `POST /notes` | `{ id, body, highlight_id?, subject_id? }` | `201 Note` |
| `PATCH /notes/{id}` | `{ body }` | `200 Note` |
| `DELETE /notes/{id}` | — | `204` |
| `POST /links` | `{ id, source_type, source_id, target_type, target_id }` | `201 Link`. `source_type` solo `highlight` o `note`; con `page` responde 400, porque los enlaces de una página salen de su contenido |
| `DELETE /links/{id}` | — | `204`. Un enlace con `source_type='page'` responde `409 invalid_state`: se quita borrando la mención en la página |
| `GET /links?source_type=&source_id=` | — | `200 { items: (Link & { target_label })[] }`: lo que enlaza ese elemento (nuevo, PR de arreglos) |
| `GET /backlinks?target_type=&target_id=` o `?targets=tipo:id,…` (hasta 200) | — | `200 { items: Backlink[] }`, cada uno con `target_type` y `target_id` |
| `GET /highlight-labels` | — | `200 { yellow, green, blue, red, purple }`: el significado de cada color (por defecto si no hay) |
| `PUT /highlight-labels` | `{ yellow, green, blue, red, purple }` (de 1 a 40 caracteres cada uno) | `200` con lo guardado |
| `GET /mentions/search?q=&types=` | — | `200 { items: { type, id, label, snippet }[] }`: para el menú `@` (nuevo; se agrega a 00.2) |

`Backlink = { link_id, source_type, source_id, source_title, source_block_id, snippet, broken }`.

**Validación:**
- `page_number` va de 1 a `page_count`.
- `text` tiene de 1 a 10.000 caracteres y `body` de 1 a 20.000, sin NUL ni surrogates sueltos (como `check()`).
- `position` se valida por forma: números finitos entre 0 y 1, con a lo sumo 200 rectángulos.
- En `POST /links`, el origen y el destino deben ser del usuario y no estar en la papelera. Esta regla no se aplica a `syncLinks`, que conserva los destinos en la papelera como rotos (ver Decisiones técnicas).
- Una nota tiene `highlight_id` o `subject_id`. Si solo trae `highlight_id`, toma la materia del documento.

Los tipos van primero en `web/lib/api-types.ts` (tanda 0), como en las fases anteriores.

## Interfaz

Sigue el diseño combinado aprobado (tokens de `globals.css`, incluidos los colores `hl-*` de subrayado): hoja central, barra de herramientas arriba y panel lateral derecho.

- **Barra:** título del documento, página `N / total`, zoom (− / + / ajustar al ancho) y botón «Subrayados».
- **Leyenda de colores:** muestra el significado de cada color. Un botón «Editar» deja renombrarlos (`PUT /highlight-labels`).
- **Menú de selección:** flotante, con los 5 colores (con nombre accesible y su significado), «Nota» y «Enlazar a página».
- **Panel lateral, con dos pestañas:**
  - «Subrayados»: por página, con color, fragmento, notas y enlaces.
  - «Referencias»: backlinks del documento.
- **En la página del editor:**
  - Menú `@` con resultados agrupados por tipo.
  - Las menciones se ven como chips. Un chip de subrayado lleva al lector en ese lugar; si el destino está roto, el chip aparece tachado.
  - El panel «Referencias» va al pie de la página.
- **Accesibilidad:** el menú de colores se maneja con teclado, cada subrayado tiene `aria-label` con su texto y la navegación de páginas tiene foco visible.

## Cómo se trabaja: worktrees, subagentes y PRs

1. **Tanda 0** (yo): los tipos del contrato en `api-types.ts`, en la rama `feat/fase5`. Abro un PR corto para tener la base en `main`.
2. **Tanda 1**, en paralelo:
   - **A · API:** la migración `0005_subrayado.sql`, `lib/highlights.ts` (con los significados de los colores), `lib/notes.ts`, `lib/links.ts` (`syncLinks`, `backlinks`, marcar rotos) y sus rutas. Las menciones en el `PATCH` de páginas, `GET /mentions/search` y las pruebas contra `study_test_a`.
   - **B · Lector:** primero la prueba de librerías (react-pdf o react-pdf-highlighter) y el worker de pdf.js en Next 16. Después `/app/d/[id]`, la capa de subrayado, el menú de colores y el panel lateral, con la API simulada en jsdom, y las citas del asistente apuntando al lector.
3. **Tanda 2:**
   - **C · Enlaces en la interfaz:** la mención `@` en BlockNote, el panel «Referencias», «Enlazar a página» y las notas en el lector, contra la API real.
   - **D · RAG:** el refuerzo a lo subrayado y lo enlazado, y una corrida de `make evals` antes y después.
4. Integro cada tanda en un PR hacia `main` y tú lo apruebas. Después vienen la aceptación en el navegador con playwright-cli (los 7 criterios), los dos revisores con contexto nuevo y el PR con los arreglos.

Reglas de siempre: una base de pruebas por worktree (`TEST_DB=study_test_<x>`), no levantar Docker desde un worktree, commits sin atribución, ponytail y TDD.

## Pruebas

- **API** (vitest contra la base):
  - Crear un subrayado con el mismo id da el mismo resultado; con otros datos, `id_conflict`.
  - `page_number` fuera de rango, `position` con NaN o 10.000 rectángulos, y un color inválido dan 400.
  - El documento de otro usuario da 404, y también un subrayado de un documento en la papelera.
  - Una nota desde un subrayado hereda la materia.
  - `POST /links` con un destino ajeno da 404; un enlace a sí mismo da 400; con `source_type='page'` da 400. `DELETE` de un enlace de página da 409 y el enlace sigue.
  - Una mención a algo que está en la papelera se conserva al volver a guardar, marcada como rota.
  - El `PATCH` de una página con menciones crea los enlaces; quitar la mención los borra; una mención a algo ajeno se ignora.
  - Borrar el destino marca `broken`, y el backlink lo muestra.
  - Dos `PATCH` simultáneos no duplican enlaces (`UNIQUE` + `FOR UPDATE` de la página que ya existe).
- **Lógica pura:** de selección a rectángulos normalizados (varias líneas y zoom distinto dan la misma posición), lectura de menciones del contenido de BlockNote, y el refuerzo RRF.
- **jsdom:** el menú de colores con teclado, el subrayado guardado que reaparece al recargar, «Enlazar a página», el panel «Referencias» con un enlace roto y el menú `@`.
- **Evals:** `make evals` antes y después del refuerzo; el criterio es ≥ 80 % de aciertos y de citas.
- **Navegador:** los 7 criterios de aceptación con playwright-cli, incluido el PDF de 30 páginas y uno grande (el libro de las evals, 176 páginas) para la virtualización.

## Costos

Esta fase casi no usa IA. Solo cuestan las corridas de evals para medir el refuerzo (unos $0,05 cada una; 3 o 4 corridas). Los subrayados y las notas no calculan vectores en esta fase.

## Decisiones (resueltas el 4 dic. 2026)

1. **Significado de los colores:** editable por el usuario. Los 5 colores son fijos y empiezan con definición, fórmula, ejemplo, duda e importante (ver Decisiones técnicas y Esquema).
2. **Búsqueda básica:** va en la fase 5b, justo después de esta.
3. **`[[` además de `@`:** solo si BlockNote lo permite sin parches. Si no, se queda solo `@`.

## Riesgos

- **pdf.js en Next 16 con Turbopack:** el worker y el `canvas` del lado del servidor. Se mitiga con la prueba inicial de la tanda 1 y cargando el lector solo en el cliente (`dynamic(..., { ssr: false })`).
- **RAM del PC (7 GB):** un PDF grande dibujado entero se come la memoria. Por eso las páginas se virtualizan y se dibujan a la escala justa.
- **Selecciones raras:** selecciones que cruzan columnas o páginas, o capas de texto mal alineadas en PDFs viejos. En el MVP una selección se limita a una página; si cruza, se corta en la primera.
- **Menciones y versiones:** el `PATCH` ya maneja `version_conflict`. Los enlaces se recalculan con el mismo contenido que se guarda, así que no se desincronizan.
- **El refuerzo puede bajar las evals.** Se mide antes y después; si baja de 80 %, se ajusta el peso o se revierte.
