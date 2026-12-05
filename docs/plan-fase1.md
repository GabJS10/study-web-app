# Plan de la fase 1: editor y páginas

## Contexto

El Sprint 0 está cerrado: hay entorno local (`make dev`), esquema con RLS, login con Better Auth, `withUser()`, S3 y SQS en el emulador, y 20 evals. La fase 1 es la primera que se **usa a diario**. Según la tabla de fases de Notion: «Organizar materias y apuntes en páginas agrupadas, con imágenes y Mermaid».

**Criterio de aceptación** (de 00 · MVP): *creo una materia, una página con subpágina, y pego una imagen, un diagrama Mermaid y una fórmula.*

## Diagrama de alto nivel

```mermaid
flowchart LR
  subgraph Nav["Navegador"]
    Side["Barra lateral<br/>materias y árbol de páginas"]
    Ed["Editor BlockNote<br/>código, imagen, Mermaid y fórmula"]
  end
  Side -->|"1. /subjects, /pages, /pages/{id}/move"| API["Route handlers /api/v1"]
  Ed -->|"2. POST /images/upload-url"| API
  Ed -->|"3. PUT firmado"| S3[("S3 del emulador")]
  Ed -->|"4. POST /images/{id}/complete"| API
  Ed -->|"5. PATCH /pages/{id} con base_version<br/>(guardado automático)"| API
  API -->|"6"| Lib["lib/pages.ts y subjects.ts<br/>plain_text e idioma al guardar"]
  Lib -->|"7. withUser + RLS"| PG[("Postgres<br/>subjects, pages, images")]
  API -->|"8. 409 version_conflict"| Ed
```

**Paso a paso** (los números son los de las flechas):

1. Desde la barra lateral se crean, mueven y reordenan materias y páginas.
2. Al pegar una imagen, el editor pide a la API un enlace firmado.
3. El navegador sube la imagen directo a S3 con ese enlace.
4. El editor confirma la subida, y el bloque guarda la ruta `/api/v1/images/{id}`.
5. Un segundo después de dejar de escribir, el editor guarda la página con la versión en la que se basó (`base_version`).
6. La API llama a los servicios de `web/lib`, que sacan el texto plano y detectan el idioma.
7. Los servicios escriben en Postgres dentro de `withUser()`, con RLS.
8. Si otra pestaña guardó antes, la API responde `409` y el editor ofrece recargar o guardar encima.

## Alcance

**Entra**
- Materias: crear, renombrar, cambiar color e icono, reordenar y mandar a la papelera.
- Árbol de páginas por materia: subpáginas sin límite, arrastrar para mover y reordenar, papelera (incluye las subpáginas).
- Editor BlockNote con texto, títulos, listas, tareas, toggles, citas, tablas, **código** con resaltado, **imagen**, **Mermaid** y **fórmula** (KaTeX).
- Guardado automático con control de versión: si otra pestaña guardó antes, se avisa y no se pisa.
- Al guardar, el servidor extrae `plain_text` y detecta el idioma, para que la búsqueda de la fase 5 funcione sin migrar datos.

**No entra** (va en otra fase)
- Menciones `@` y `[[`, y el panel de backlinks: van con los subrayados en la fase 5, para escribir la lógica de `links` una sola vez.
- Barra de búsqueda (la columna `search` ya se llena desde ahora) y colecciones con etiquetas.
- Miniaturas de imágenes (el worker las hará después): por ahora se sirve el original.
- PDFs, asistente y pomodoro (es la fase 1b).

## Decisiones técnicas

| Tema | Elección | Por qué |
|---|---|---|
| UI de BlockNote | `@blocknote/react` + `@blocknote/shadcn` 0.57 | Usa Tailwind 4, que ya está en el proyecto; Mantine sumaría otro sistema de estilos |
| Código | `@blocknote/code-block` | Bloque oficial con resaltado |
| Mermaid y fórmula | Dos **bloques propios** de BlockNote: guardan el texto en `props` y dibujan en el navegador con `mermaid` (import dinámico) y `katex` | 00.1 y 09: se guardan como texto, sin carga en el servidor |
| IDs | `uuid` v7 generado en el cliente (`v7()`) | Contrato 00.2: el cliente manda el ID y repetir el `POST` no duplica |
| Orden | `fractional-indexing` (`generateKeyBetween`) en el cliente; el servidor valida el formato | Mover una página cambia una sola fila |
| Idioma | `franc-min` → `spanish`, `english` o `simple` (si el texto es corto o no se reconoce) | El esquema indexa cada texto con su diccionario |
| API | Route handlers REST en `/api/v1/...` según 00.2, sobre módulos de servicio en `web/lib/` que usan `withUser()` | El contrato es para varios clientes (apps nativas después); la UI usa la misma API |
| Sesión en la API | `auth.api.getSession()` en cada handler; sin sesión → `401 unauthenticated` | Formato de error de 00.2 |

Antes de escribir código, leer `web/AGENTS.md` (documentación de Next 16.4 que trae el paquete, con `cacheComponents` activo) y la documentación de bloques propios de BlockNote en `node_modules`.

## API que se implementa (de 00.2)

| Ruta | Detalle |
|---|---|
| `GET/POST /subjects`, `PATCH/DELETE /subjects/{id}` | `DELETE` manda a la papelera la materia y sus páginas |
| `GET /subjects/{id}/pages` | Árbol completo sin `content` |
| `POST /pages`, `GET/PATCH/DELETE /pages/{id}` | `PATCH` con `base_version`: si no coincide → `409 version_conflict` con `current_version` |
| `POST /pages/{id}/move` | Cambia de padre o de posición. **`400` si crea un ciclo** o si el padre está en otra materia |
| `POST /images/upload-url`, `POST /images/{id}/complete`, `GET /images/{id}` | Presigned PUT con `lib/storage.ts`, límite de 10 MB, solo png, jpeg, webp y gif. `GET` responde `302` al enlace firmado |

Reglas comunes de 00.2:
- Recurso ajeno → `404`.
- Mismo `POST` con el mismo ID → devuelve lo ya creado; mismo ID con otros datos → `409 id_conflict`.
- Validación de entrada en el servidor (es la frontera de confianza) → `400 validation_error` con `details.fields`.

## Diseño visual (aprobado el 30 nov. 2026)

- **Lienzo:** https://claude.ai/artifact/4tucnGYqC2EUs7wwwzaMa8 (página «Diseño combinado»: página de apuntes, tema oscuro con ⌘K, lector PDF, Hoy, login y móvil).
- **Combina tres propuestas:**
  - De Grafito: barra lateral densa, ⌘K y datos secundarios en mono.
  - De Papel: la página como hoja blanca sobre un fondo gris cálido.
  - De Enfoque: pomodoro en la barra superior, vista dividida PDF/apuntes y colores de subrayado.
- **Variables:** en `web/app/globals.css`. Los componentes usan `bg-app`, `bg-sheet`, `border-line`, `text-ink`, `text-ink-2`, `text-muted`, `bg-accent`/`text-on-accent`, `bg-accent-soft`/`text-accent-ink`, `focus-*` (pomodoro), `hl-*` (subrayados) y `rounded-sheet/block/control`. No hace falta `dark:`.
- **Tema:** el del sistema, salvo que `<html data-theme>` lo fije. El interruptor va en ⌘K.
- **Tipografía:** Geist para la interfaz y la lectura; Geist Mono para metadatos (versión, páginas citadas, atajos).

## Interfaz

- **`/app`** (protegida; sin sesión redirige a `/login`): barra lateral con las materias y el árbol de páginas.
  - Arrastrar y soltar con la API nativa de HTML5 drag and drop, sin otra librería, para mover y reordenar.
- **`/app/p/[id]`**: título, icono y editor.
  - Guarda 1 segundo después de dejar de escribir.
  - Indicador «Guardado / Guardando / Sin conexión».
  - Ante un `409`, ofrece «recargar la versión nueva» o «guardar la mía encima».
- **Imágenes**: el `uploadFile` de BlockNote pide la URL firmada, sube directo a S3 y guarda en el bloque `/api/v1/images/{id}`.
- Mermaid y fórmula: el bloque muestra el dibujo y, al hacer clic, el texto editable. Un texto inválido muestra el error en el bloque y no rompe la página.

## Cómo se trabaja: worktrees y subagentes

Igual que en el Sprint 0. Primero yo escribo en `main` `web/lib/api-types.ts`, con los tipos del contrato (`Subject`, `PageSummary`, `Page` y los errores), para que las dos ramas compartan el contrato desde el inicio.

| Rama | Subagente | Qué hace |
|---|---|---|
| `feat/pages-api` | A | Servicios y route handlers de materias, páginas e imágenes; extracción de texto e idioma; pruebas con Vitest sobre `study_test` |
| `feat/editor-ui` | B | `/app`, barra lateral con árbol y arrastre, página con BlockNote, bloques Mermaid y fórmula, subida de imágenes |

- B desarrolla contra los tipos del contrato y prueba de punta a punta cuando A ya está integrada.
- Integro primero A y después B. Los conflictos que espero están en `package.json` y el lockfile, y regenero el lock.
- Las reglas del Sprint 0 siguen: no levantar Docker desde un worktree, usar `study_test` en las pruebas y commits sin atribución.

## Pruebas

**Vitest (A), como `study_app` sobre `study_test`**
- Idempotencia del `POST` y `id_conflict`.
- `404` para una materia o página de otro usuario.
- `409` con `base_version` vieja.
- `move` que crea un ciclo → `400`.
- La papelera de una página incluye sus subpáginas.
- `plain_text` y `language` correctos para un texto en español y uno en inglés.

**Vitest (B)**
- Extraer el texto plano del JSON de BlockNote, incluidos Mermaid y fórmula.
- Calcular la posición al soltar entre dos hermanas.

**Aceptación en el navegador (playwright-cli)**
- El criterio de 00 completo: materia → página → subpágina → imagen, Mermaid y fórmula.
- Recargar: todo sigue ahí.
- Reordenar con arrastre.
- Dos pestañas editando la misma página → aparece el aviso de conflicto.

**Además:** `make test` sigue verde, `tsc --noEmit` y `eslint` limpios.

## Riesgos

- **API de bloques propios de BlockNote:** cambia entre versiones, así que se usa la documentación instalada (0.57), no la memoria.
- **Peso de Mermaid** (unos 1 MB): import dinámico, se carga solo en páginas que tengan ese bloque.
- **`cacheComponents` en Next 16.4:** todo lo que lee la sesión va dentro de `<Suspense>`, como en la portada actual.
- **RAM:** dos subagentes con Next en paralelo y unos 2,2 GB libres. Si se pone justo, B arranca cuando A termine.
- **Contenido grande:** el esquema limita una página a unos 2 MB. El servidor responde `413` antes de llegar a la base, y las imágenes nunca van dentro del JSON.
