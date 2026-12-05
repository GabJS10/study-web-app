# Plan de la fase 5b: búsqueda básica

## Contexto

La fase 5 está cerrada y en `main` (PR #5, #6 y #7). Ya puedes leer y subrayar PDFs, crear notas y enlazar todo con tus páginas, pero para encontrar algo todavía tienes que recordar dónde estaba. Esta fase agrega la barra de búsqueda.

Fuentes en Notion:
- Fila 5 de **00 · MVP**: «Por palabras, en español e inglés, sobre páginas, notas y texto de PDFs; sin autocompletado», y su criterio de aceptación.
- Sección «Búsqueda» de **00.2 · Contratos**: `GET /search` y `SearchResult`.
- **11 · Búsqueda y autocompletado**. Su sección «En tu versión personal» dice: una sola consulta de texto completo en Postgres; el autocompletado puede esperar.

**Lo que ya existe:**
- **Columnas e índices de búsqueda:** `pages`, `notes`, `highlights` y `chunks` tienen cada una una columna `search` (`tsvector` generado con el diccionario de su `language`) y su índice GIN (`0001_mvp.sql`). En `pages`, el título pesa más (`A`) que el texto (`B`).
- **Idioma detectado al guardar:** `detectLanguage()` (`lib/page-text.ts`) para páginas, notas y subrayados. El worker hace lo mismo con cada fragmento de PDF.
- **Texto plano de las páginas:** `plain_text` se rehace en cada `PATCH` y desde la fase 5 incluye `@etiqueta` de las menciones.
- **Una consulta con los dos diccionarios:** `lib/rag.ts` ya busca en `chunks` con `websearch_to_tsquery('spanish', q) || websearch_to_tsquery('english', q)`.
- **Abrir algo en su lugar exacto:** `/app/go/{tipo}/{id}` lleva a la página, al lector o al lector en el subrayado. El lector también abre en `?page=N`.

**Lo que falta:** la ruta `GET /search` y la pantalla para buscar.

**Criterios de aceptación:**
1. **Busco una palabra en español y otra en inglés y encuentro páginas, notas y texto de PDFs** (criterio del MVP). «Notas» son las que salen de un subrayado: las sueltas no tienen dónde abrirse (ver «No entra»). Las variaciones también cuentan: «subrayados» encuentra «subrayado» y «studying» encuentra «study», también en una nota de una o dos palabras.
2. Los resultados aparecen mientras escribo, unos 300 ms después de dejar de teclear, agrupados por tipo y con el fragmento donde está la palabra marcado.
3. Cada resultado me lleva a su lugar:
   - una página, a la página;
   - una nota o un subrayado, al lector en ese subrayado;
   - el texto de un PDF, al lector en la página del libro donde aparece.
4. Puedo limitar la búsqueda a una materia.
5. Nada de lo que está en la papelera ni nada de otro usuario aparece en los resultados.

## Diagrama de alto nivel

```mermaid
flowchart LR
  K["Ctrl+K o «Buscar»"] -->|"1"| UI["/app/buscar<br/>espera 300 ms, q en la URL"]
  UI -->|"2. GET /search?q=&subject_id="| S["lib/search.ts<br/>español, inglés y simple + prefijo"]
  S -->|"3. una consulta sin lo borrado;<br/>RLS: solo lo del usuario"| PG
  subgraph PG["Postgres: columnas search con índice GIN"]
    P["pages"]
    N["notes de subrayados"]
    H["highlights"]
    C["chunks: el mejor fragmento<br/>de cada página del libro"]
  end
  S -->|"4. resultados con el fragmento marcado"| UI
  UI -->|"5. abre en su lugar"| Go["/app/p/{id}, /app/go/{tipo}/{id}<br/>o /app/d/{doc}?page=N"]
```

**Paso a paso** (los números son los de las flechas):

1. `Ctrl+K` o el enlace «Buscar» abren `/app/buscar`. Mientras escribes, la pantalla espera 300 ms sin teclear y deja la búsqueda en la URL.
2. La pantalla llama a `GET /search`, opcionalmente limitada a una materia.
3. `lib/search.ts` arma la consulta en español, inglés y `simple`, con la última palabra como prefijo, y busca en una sola consulta en páginas, notas, subrayados y fragmentos de PDFs. Deja fuera lo borrado, y RLS deja solo lo del usuario.
4. Vuelven los mejores resultados, con las palabras encontradas marcadas, y se muestran agrupados por tipo.
5. Cada resultado abre su lugar: la página, el lector en el subrayado o el lector en la página del PDF.

## Alcance

**Entra:**
- `GET /api/v1/search` según 00.2.
- La pantalla `/app/buscar`, con un enlace «Buscar» en la barra lateral y el atajo `Ctrl+K` / `⌘K`.

**No entra:**
- **Autocompletado con trigramas** (`pg_trgm`): 00 · MVP lo deja fuera.
- **Saltar al bloque exacto dentro de una página:** `plain_text` es de la página entera. El resultado abre la página.
  `shortcut:` buscar por bloque cuando haga falta.
- **Búsqueda sin tildes** (que «pagina» encuentre «página»): exige cambiar las columnas generadas con `unaccent` y recalcularlas. Ver Decisiones.
- **Notas sueltas** (sin subrayado): no tienen un lugar donde abrirse (`/app/go` no las resuelve) y la interfaz todavía no las crea. Quedan fuera de los resultados y del criterio 1. Entran cuando tengan su vista.

## Decisiones técnicas

| Decisión | Elegido | Por qué |
|---|---|---|
| Motor | Una sola consulta SQL (`UNION ALL` de las cuatro tablas), ordenada por puntaje y con `limit` | Lo pide 11; los índices GIN ya existen |
| Diccionarios | La consulta se arma con `spanish ∥ english ∥ simple` y se compara con la columna `search` (indexada) | Buscas en un idioma sobre un libro en otro |
| Textos sin idioma detectado | `detectLanguage` da `simple` a los textos cortos (menos de unos 10 caracteres, como una nota «Estudiar»), y `simple` no reconoce variaciones. Por eso, en las filas con `language = 'simple'`, la consulta compara además con `to_tsvector('spanish', texto)` y `to_tsvector('english', texto)`, calculados al vuelo. `shortcut:` eso no usa el índice; sirve porque son pocas filas por usuario. Si pesa, se agregan columnas generadas para los dos idiomas | Que «estudiando» encuentre la nota «Estudio» |
| Palabra a medio escribir | La última palabra también se busca como prefijo (`palabra:*`, solo letras y números) | Así «equil» ya encuentra «equilibrio» mientras escribes. Es un `to_tsquery` más, no autocompletado |
| Puntaje | `ts_rank` de cada tabla. A igual puntaje gana lo más reciente | Las cuatro tablas usan la misma escala. La tabla 11 pide relevancia y recencia |
| PDFs | Un resultado por página del libro: el mejor fragmento de cada (documento, página) | Diez fragmentos de la misma página no aportan nada. Esa página es a la que se salta |
| Fragmento | `ts_headline` sobre los 20 resultados, con marcas `\u0001`/`\u0002` que el cliente convierte en `<mark>` | Nunca se inserta HTML del servidor: el texto de los PDFs no es de fiar |
| Materia | `subject_id` opcional. Los subrayados y los PDFs toman la materia de su documento | Así lo dice 00.2 |
| Límite | 20 por defecto, de 1 a 50. `q` de 1 a 200 caracteres | 11: «límite de 20 resultados» |

## Contrato (`/api/v1`, mismas reglas de 00.2)

| Método y ruta | Respuesta |
|---|---|
| `GET /search?q=&subject_id=&types=page,note,highlight,document&limit=20` | `200 { items: SearchResult[] }` · `400` si `q` está vacía o `types` no es válido · `404` si `subject_id` es ajena |

```ts
type SearchResult = {
  type: "page" | "note" | "highlight" | "document";
  id: Id;                 // de la página, la nota, el subrayado o el documento
  title: string;          // título de la página o del documento; «Documento · p. N» en un subrayado o una nota
  snippet: string;        // texto con \u0001…\u0002 alrededor de las coincidencias
  subject_id: Id;
  document_id?: Id;       // subrayado, nota de subrayado y PDF
  page_number?: number;   // subrayado y PDF
  score: number;
};
```

`api-client.ts`: `search(q, { subject_id?, types?, limit? })`.

## Interfaz

- **`/app/buscar?q=&materia=`:**
  - Un campo de búsqueda con foco al abrir y un selector de materia («Todas» por defecto).
  - Mientras escribes, espera 300 ms sin teclear (`latestOnly` de `mention.tsx`, sacado a `lib/`) y deja `q` en la URL con `router.replace`. Así el botón «atrás» del navegador vuelve a la búsqueda.
- **Resultados:** agrupados en «Páginas», «Notas», «Subrayados» y «En tus PDFs». Cada uno muestra:
  - el título;
  - el fragmento con `<mark>`;
  - para los PDFs, «p. N».
- **Adónde lleva cada resultado:**
  - una página, a `/app/p/{id}`;
  - una nota o un subrayado, a `/app/go/{tipo}/{id}`;
  - un PDF, a `/app/d/{document_id}?page=N`.
- **Estados:** «Escribe para buscar», «Buscando…», «Sin resultados para «…»» y el error con «Reintentar».
- **Barra lateral:** un enlace «Buscar», junto a «Agenda» y «Documentos». `Ctrl+K` / `⌘K` lleva a `/app/buscar` desde cualquier pantalla de la app, salvo con el foco dentro de un campo de texto.
- **Accesibilidad:**
  - El campo tiene etiqueta.
  - Los resultados forman una lista con encabezados por grupo.
  - Una región `aria-live` anuncia cuántos resultados hay.

## Cómo se trabaja

Es una fase chica, así que va en una sola rama `feat/fase5b`:
1. **Yo:** el contrato (`SearchResult` en `api-types.ts` y `search` en `api-client.ts`).
2. **En paralelo, en dos worktrees:**
   - **A · API:** `lib/search.ts`, la ruta y sus pruebas contra `study_test_a`.
   - **B · Pantalla:** `/app/buscar`, el enlace, el atajo y sus pruebas en jsdom con la API simulada.
3. **Yo:**
   - Integro las dos ramas.
   - Pruebo los 5 criterios en el navegador con playwright-cli, con el libro de las evals (en español) y una página y una nota en inglés.
   - Corro los dos revisores con contexto nuevo y arreglo lo que encuentren.
   - Abro un PR hacia `main`.

Reglas de siempre: una base de pruebas por worktree, no levantar Docker desde un worktree, commits sin atribución, ponytail y TDD.

## Pruebas

- **API** (vitest contra la base):
  - «subrayados» encuentra un subrayado que dice «subrayado».
  - «studying» encuentra una nota en inglés: «I need to study the break-even chapter again».
  - Una nota corta, guardada con `simple`, se encuentra por sus variaciones: «estudiando» encuentra «Estudio» y «studies» encuentra «Study».
  - Una página se encuentra por su título y por su texto, y el título puntúa más.
  - «equil» encuentra «equilibrio» (prefijo).
  - El texto de un PDF da un solo resultado por página del libro, con su `page_number`.
  - No aparece nada de lo que está en la papelera:
    - una página;
    - una nota;
    - un subrayado de un documento borrado;
    - los fragmentos de un documento borrado.
  - No aparecen las notas sueltas.
  - Lo de otro usuario no aparece. Con una `subject_id` ajena, la respuesta es 404.
  - `subject_id` filtra los cuatro tipos y `types` limita los tipos.
  - Una `q` vacía, un `types` desconocido o un `limit` fuera de rango dan 400.
  - Una `q` con `:*`, `&`, `!`, comillas o paréntesis no rompe la consulta.
  - El fragmento trae las marcas y nunca HTML.
- **jsdom:**
  - Escribir rápido hace una sola llamada.
  - `q` queda en la URL y al volver se restaura.
  - Los resultados salen agrupados y cada uno lleva a su lugar.
  - Las marcas se convierten en `<mark>` y un `<script>` dentro del texto se ve como texto.
  - `Ctrl+K` abre la búsqueda, pero no dentro del editor.
- **Navegador:** los 5 criterios con playwright-cli.

## Costos

Esta fase no usa IA: $0.

## Decisiones

Las tomo yo salvo que digas otra cosa:
1. **Sin tildes** («pagina» → «página»): fuera de la 5b. Exige una migración que cambie las cuatro columnas generadas por `to_tsvector(language, unaccent(…))` con una función `immutable`, y recalcularlas. Queda anotada en `pendientes.md` si al usarla se nota.
2. **Pantalla propia** (`/app/buscar`) en vez de un cuadro flotante: se puede enlazar, «atrás» funciona y reutiliza el diseño de la app. El cuadro flotante puede venir después, sobre la misma ruta de la API.
3. **Prefijo en la última palabra:** sí (ver Decisiones técnicas).

## Riesgos

- **Páginas guardadas antes de la fase 5:** su `plain_text` todavía no tiene las etiquetas de las menciones. Recién las tiene cuando se vuelven a guardar. No hace falta migrar nada.
- **Puntajes entre tablas:** `ts_rank` no es perfectamente comparable entre textos de largo muy distinto (una página entera contra un subrayado de una línea). Los resultados salen agrupados por tipo, así que el orden entre grupos importa poco. Si molesta, se normaliza por largo (`ts_rank(…, 1)`).
- **`ts_headline` es caro:** se calcula solo para los 20 resultados finales, no para todas las coincidencias.
