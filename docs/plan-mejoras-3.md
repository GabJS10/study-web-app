<!-- Mejoras del 17 dic. 2026 (docs/mejoras.md). -->
# Plan: Hoy más completa y /Resumir desde las referencias (mejoras del 17 dic. 2026)

## Context

Dos mejoras nuevas en `docs/mejoras.md`:
1. **Hoy** solo muestra tareas y exámenes con fecha (7/14 días). Las lecturas de la Agenda, su avance y las tareas «en curso» sin fecha no aparecen.
2. **/Resumir** en una página vacía falla con 400 «no tiene texto». El usuario quiere que se le ofrezca resumir las **referencias** de la página (subrayados enlazados con sus notas, y notas enlazadas).

Decisiones del usuario: en Hoy, mostrar lecturas en curso, tareas «en curso» sin fecha y **páginas leídas hoy** (necesita historial). En /Resumir, **ofrecerlo con un botón**, no automático.

## Diagrama de alto nivel

```mermaid
flowchart LR
  A[Agenda: PATCH /readings/id] -->|1 pages_read cambia| L[(reading_log: delta)]
  H[Hoy] -->|2 GET /today| T[lib/today.ts]
  T -->|3 lecturas + delta del día| L
  T -->|4 tareas doing sin fecha| K[(tasks)]
  E[Editor /Resumir] -->|5 página vacía: 400 source| P[AiPreview]
  P -->|6 botón: source.references=true| C[lib/commands.ts]
  C -->|7 subrayados + notas que enlazan a la página| R[(links, highlights, notes)]
  C -->|8 resumen en vivo| P
```

### Paso a paso
1. Al cambiar `pages_read`, `readings.update` guarda la diferencia en `reading_log`.
2. Hoy pide `/today` como siempre.
3. `today.ts` agrega las lecturas en curso y lo leído hoy (suma de deltas del día local).
4. Y las tareas en estado `doing` sin fecha.
5. /Resumir en página vacía devuelve el 400 de siempre; el panel lo reconoce.
6. El panel ofrece «Resumir sus referencias» y repite el pedido con `references: true`.
7. `commands.ts` arma el material con los subrayados y notas que enlazan a la página.
8. Se resume igual que una página (mismo prompt, cupo y caché).

## A. Hoy

**Migración** `web/db/migrations/0013_lecturas_hoy.sql` (mismo patrón que `0012_clave_propia.sql`):
- `reading_log(id uuid default uuid_v7() pk, user_id text not null, reading_id uuid not null, pages int not null check (pages <> 0), created_at timestamptz default now())`, FK `(reading_id, user_id)` → `readings (id, user_id)` (nuevo `UNIQUE (id, user_id)` en readings) con `on delete cascade` (y user → `"user"` cascade), índice `(user_id, created_at)`, RLS `FORCE` + política `user_id = app_user_id()`, `GRANT SELECT, INSERT` a `study_app`. Luego `drizzle-kit pull` para `db/schema.ts`.

**`web/lib/readings.ts` → `update()`**: si `set.pagesRead` difiere de `cur.pagesRead`, insertar `{ userId, readingId: id, pages: next - cur }` en la misma transacción. (`create` no registra: lo inicial no es lectura de hoy.)

**`web/lib/today.ts` → `get()`** agrega:
- `readings`: vivas con `status = 'reading'`, o `to_read` con `target_date ≤ date+14`; cada una con `pages_today` = `greatest(sum(delta del día local), 0)` (mismo cálculo de día que `focus_minutes_today`). Orden: `target_date nulls last`, `position`. Reusar `toReading` (exportarlo de `lib/readings.ts`).
- `doing`: tareas vivas `status = 'doing'` y `due_date is null` (las con fecha ya salen en agenda), con `toTask`.

**`web/lib/api-types.ts` → `Today`**: `readings: (Reading & { pages_today: number })[]` y en `agenda` un `doing: Task[]`.

**`web/app/app/hoy.tsx`**:
- Bloque nuevo «Lecturas»: título (enlace al lector si tiene `document_id`, vía `hrefFor`), `Progress` (exportar el de `app/app/agenda/agenda.tsx:341`), «N págs. hoy» si > 0, y «meta hoy/mañana/en N días» o «meta vencida». Encabezado con el total de páginas de hoy. Vacío: «No tienes lecturas en curso. Agrégalas en la Agenda.»
- Bloque Agenda: filas `doing` con la etiqueta «En curso» (en `TaskRow`, sin `due_date` → «En curso» en vez de «hoy»); el mensaje vacío cuenta también `doing`.

## B. /Resumir con referencias

**`web/lib/api-types.ts` → `CommandSource`** de página: `references?: true` (excluye `block_ids`).

**`web/lib/commands.ts`**:
- `parse()`: aceptar `references: true` solo con `type: "page"` y sin `block_ids`; si no, el mismo `invalid({ source })`.
- `readSource()`: con `references`, `assertAlive` de la página y luego `referencesText(tx, pageId)`.
- **`referencesText`** nuevo en `web/lib/links.ts` (junto a `backlinks`, mismas tablas): enlaces vivos `target_type='page'`, `target_id=pageId`, origen `highlight` → «Subrayado (Documento, p. N): texto» + sus notas vivas; origen `note` → «Nota: cuerpo» + el texto de su subrayado si tiene. Excluye documentos/subrayados en la papelera. Devuelve texto plano; el tope de 6.000 palabras y el 413 existentes aplican igual. Va al modelo como material citado (`quoted`), nunca como instrucciones.

**`web/app/app/ai-preview.tsx`**:
- `source` pasa a estado local (`useState(p.source)`); `start()` y `origin` usan ese estado.
- En `failure`/render: si el error es `invalid_request` con `details.fields.source` («no tiene texto»), comando `summarize`, origen página sin `block_ids` ni `references` → mensaje «La página está vacía.» y botón **«Resumir sus referencias»** que pone `references: true` y `setRun(v7())`. **Desde el 24 dic. 2026** `/Explicar` ofrece lo mismo («Explicar sus referencias»), también si el bloque del cursor está vacío.
- Si también falla con referencias: «Esta página no tiene contenido ni referencias para resumir.»
- Título del panel con referencias: «Resumen de las referencias». «Insertar» sigue igual (inserta el resumen en la página).

## Tests
- `web/db/test/fase7.test.ts`: lectura `reading` aparece con `pages_today` (dos PATCH hoy suman; uno de ayer no), `to_read` lejana no aparece, tarea `doing` sin fecha aparece en `doing`; RLS: el log de otro usuario no se ve.
- Test de comandos (el existente de `commands`/`review`): `references: true` arma material con subrayado + nota; subrayado en la papelera excluido; `references` con `block_ids` → 400; página ajena → 404.
- `web/app/app/hoy.test.tsx`: renderiza el bloque Lecturas y la fila «En curso».
- `web/app/app/ai-preview.test.tsx`: 400 «no tiene texto» muestra el botón y el segundo pedido lleva `references: true`.

## Docs y entrega
- `docs/plan-mejoras-3.md` con este plan (Diagrama + Paso a paso). Marcar ✅ los dos ítems en `docs/mejoras.md`.
- Rama `feat/hoy-y-resumir` desde `main` (llevando el cambio sin commitear de `docs/mejoras.md`), commits sin atribución, PR para que el usuario apruebe.

## Verificación
- `make dev`; aplicar la migración; `make test` desde la raíz (recrea la base de pruebas y corre Vitest y pytest); `pnpm lint` y `tsc` en `web/`.
- A mano: en Agenda crear una lectura «leyendo» con 120 págs., subir páginas leídas 10 → Hoy muestra el avance y «10 págs. hoy». Tarea «haciendo» sin fecha → aparece «En curso».
- Página nueva vacía con un subrayado enlazado (y su nota) → /Resumir → «La página está vacía» + botón → resumen en vivo de las referencias → Insertar.

Fuera de alcance: las lecturas no suman a la racha; las páginas que enlazan a la página no entran en el resumen (solo subrayados y notas, como se pidió).
