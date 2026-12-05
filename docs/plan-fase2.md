# Plan de la fase 2: tareas, exámenes y lecturas

## Contexto

La fase 1 (editor y páginas) y la 1b (pomodoro) están cerradas, revisadas y en `main`. Según la tabla de fases de Notion, la fase 2 deja **«ver tareas, exámenes y lecturas en calendario»**. La página principal lo describe así: «bases de datos de lecturas, tareas y exámenes con vista de tabla, calendario y tablero». El modelo de datos de Notion define:

| Entidad | Campos | Se relaciona con |
|---|---|---|
| Tarea / examen | título, fecha, estado | Materia |
| Lectura | libro, autor, páginas leídas, estado | Documento |

Estas tablas todavía no existen: hace falta la migración `0003`. Además, las fases siguientes van a leer estos datos: la página Hoy (fase 7) muestra «exámenes y entregas cercanas» y las notificaciones avisan 3 días y 1 día antes de cada examen.

**Criterio de aceptación** (propuesto, porque 00 no lo define):
- Creo una tarea y un examen en una materia, y una lectura.
- Los veo en el calendario del mes en su día.
- Muevo la tarea a «Hecha» en el tablero.
- Al recargar sigue todo igual.

## Diagrama de alto nivel

```mermaid
flowchart LR
  subgraph Agenda["/app/agenda"]
    Tabla["Tabla"]
    Cal["Calendario mensual"]
    Tab["Tablero por estado"]
    Panel["Panel lateral de edición"]
  end
  Agenda -->|"1. GET /tasks y /readings"| API["/api/v1"]
  Panel -->|"2. crear y editar"| API
  Cal -->|"3. arrastrar a otro día"| API
  Tab -->|"3. arrastrar entre columnas"| API
  API -->|"4"| Lib["lib/tasks.ts y readings.ts"]
  Lib -->|"5. withUser + RLS"| PG[("Postgres, migración 0003_agenda<br/>tasks (tarea o examen) y readings")]
```

**Paso a paso** (los números son los de las flechas):

1. La agenda carga las tareas, los exámenes y las lecturas, y los muestra en tabla, calendario o tablero.
2. El panel lateral crea o edita un elemento sin cambiar de página.
3. Arrastrar en el calendario cambia la fecha; arrastrar en el tablero cambia el estado o el orden.
4. La API valida y llama a los servicios de `web/lib`.
5. Los servicios escriben en Postgres con RLS.

## Alcance

**Entra**
- **Tareas y exámenes:** título, materia (opcional), fecha, hora opcional, estado (*por hacer*, *en curso* o *hecha*) y notas cortas.
- **Lecturas:** título del libro, autor, páginas totales y leídas, estado (*por leer*, *leyendo* o *leída*), fecha objetivo opcional, y materia y documento opcionales.
- **Tres vistas** en `/app/agenda`:
  - **Tabla:** ordenable y filtrable por materia, tipo y estado.
  - **Calendario mensual:** tareas, exámenes y las lecturas que tengan fecha objetivo. Se puede arrastrar un elemento a otro día.
  - **Tablero:** columnas por estado; se puede arrastrar entre columnas y reordenar dentro de una.
- **Edición rápida:** crear o editar en un panel lateral, sin cambiar de página.
- **Progreso de lectura:** páginas leídas sobre total, con su barra.

**No entra**
- **Avisos de exámenes y entregas:** van en la fase de notificaciones; aquí solo se dejan los datos listos.
- **Tareas recurrentes, subtareas y adjuntos:** son mejoras, no esenciales.
- **Vincular la lectura al lector de PDF** (avanzar `pages_read` al leer): se hace en la fase 5. Aquí `document_id` solo se guarda.
- **Página Hoy:** fase 7.

## Decisiones técnicas

| Tema | Elección | Por qué |
|---|---|---|
| Tareas y exámenes | **Una tabla `tasks` con `kind`** (`task` o `exam`) | El modelo de Notion los trata como una sola entidad («Tarea / examen») y comparten campos y vistas. La página 15 los lista separados; si un examen necesita campos propios (lugar, porcentaje), se agregan con `kind` |
| Fechas | `due_date date` (día local, sin zona) y `due_time time` opcional | Una entrega «el 3 de diciembre» es ese día en cualquier zona horaria. Con `timestamptz` el día puede cambiar según la zona; es el tipo de fallo que encontró la revisión de la 1b |
| Orden en el tablero | `position text` con índice fraccional, validado con `fractional-indexing` como en `http.ts` | Mismo patrón que materias y páginas |
| Calendario | Cuadrícula mensual propia con CSS grid (7 columnas); arrastre con HTML5 nativo, como la barra lateral | Sin dependencias nuevas; solo hace falta la vista de mes |
| Borrado | Suave (`deleted_at`) y un trigger que marca los enlaces rotos (`entity_type` ya admite valores nuevos) | Igual que el resto |
| Seguridad | RLS por `user_id` y FK compuestas `(subject_id, user_id)` y `(document_id, user_id)` | Lo que aprendimos en la revisión de la fase 1: las FK no respetan RLS |

## Esquema (migración `0003_agenda.sql`)

```
tasks:    id, user_id, subject_id?, kind (task|exam), title, notes, due_date?, due_time?,
          status (todo|doing|done), position, created_at, updated_at, deleted_at
readings: id, user_id, subject_id?, document_id?, title, author?, total_pages?, pages_read,
          status (to_read|reading|done), target_date?, position, created_at, updated_at, deleted_at
```

**Restricciones**
- **Títulos:** entre 1 y 300 caracteres.
- **Páginas:** `pages_read >= 0` y `pages_read <= total_pages` cuando hay total.
- **Hora:** `due_time` solo puede existir si hay `due_date`.
- **Índices:** `(user_id, due_date)` y `(user_id, status, position)` cuando no hay borrado.
- **Base de datos:** RLS, FORCE y GRANT a `study_app`, con el mismo patrón de `0001`/`0002`. `make db-pull` regenera `db/schema.ts`.

## API (`/api/v1`, mismas reglas de 00.2)

| Ruta | Detalle |
|---|---|
| `GET /tasks?from=&to=&subject_id=&status=&kind=` | Para el calendario y la tabla. `from`/`to` son fechas `YYYY-MM-DD` reales, con un rango de 62 días como máximo; sin `from` y `to`, devuelve todo y pagina con `cursor` |
| `POST /tasks` | Idempotente con `id_conflict` |
| `PATCH /tasks/{id}` | Cualquier campo; el estado y la posición se cambian por separado para el tablero |
| `DELETE /tasks/{id}` | A la papelera |
| `GET/POST /readings`, `PATCH/DELETE /readings/{id}` | Igual que las tareas, con estas reglas: `pages_read` entre 0 y `total_pages`, y si la lectura pasa a *leída* sin páginas leídas, `pages_read` toma el total |

**Lecciones de las revisiones que se aplican desde el inicio:**
- Fechas reales (sin 30 de febrero ni año 0000) y horas `HH:MM` válidas.
- Textos sin NUL ni surrogates sueltos, usando `str()` de `http.ts`.
- Enteros en rango; posiciones que acepte la librería.
- Una materia o un documento ajenos → 404. Uno propio en la papelera → 400 al crear.
- `PATCH {}` → devuelve sin cambios.
- Fechas de respuesta en ISO.
- Chequeo de origen en escrituras.

## Interfaz

- **Barra lateral:** enlace **Agenda** debajo de «Hoy».
- **`/app/agenda`:** pestañas *Tabla · Calendario · Tablero* que recuerdan la última elegida, filtro por materia y un botón «Nuevo» (tarea, examen o lectura).
- **Calendario:**
  - Mes actual con navegación ← →; el día de hoy, marcado.
  - Los exámenes con `bg-focus-bg` / `text-focus-ink`, para que destaquen; las tareas con `bg-accent-soft`, y las lecturas con el borde de la materia.
  - Si hay más de 3 elementos en un día, «+N más».
  - En el celular se muestra como lista por días.
- **Tablero:** tres columnas por estado, con tarjetas que muestran materia, fecha y tipo. Las lecturas van en su propio tablero (*por leer / leyendo / leída*).
- **Panel lateral de edición:** todos los campos con `<label>` y fecha con `<input type="date">`; se guarda 600 ms después del último cambio.
- **Accesibilidad:**
  - El arrastre tiene alternativa con teclado: cambiar el estado o la fecha desde el panel, y Alt+↑/↓ para reordenar, como la barra lateral.
  - El calendario es una tabla con encabezados de día.

Solo las clases del diseño aprobado (`docs/plan-fase1.md`, «Diseño visual»).

## Cómo se trabaja: worktrees y subagentes

Igual que en las fases 1 y 1b:
1. Yo escribo en `main` los tipos del contrato (`Task`, `Reading`, sus `Create…`/`Update…`) en `web/lib/api-types.ts`.
2. Lanzo dos subagentes en paralelo:

| Rama | Subagente | Qué hace |
|---|---|---|
| `feat/agenda-api` | A | `0003_agenda.sql` con las pruebas del esquema en `db/test/schema.sql`, `make db-pull`, los servicios y las rutas, y las pruebas con Vitest en `TEST_DB=study_test_a` |
| `feat/agenda-ui` | B | `/app/agenda` con las tres vistas, el panel y el arrastre. La lógica pura (armar la cuadrícula del mes y calcular la posición al soltar) va con su prueba en Vitest; el componente, con pruebas en jsdom como las de la 1b |

3. Integro primero A y después B, corro todo y pruebo en el navegador.
4. Después, si quieres, otra **revisión con dos revisores** como en las fases 1 y 1b.

**Reglas:**
- Cada subagente revisa que su worktree parta del `main` correcto.
- No se levanta Docker desde un worktree.
- Commits sin atribución.

## Pruebas

**Esquema (`schema.sql`)**
- RLS entre usuarios.
- FK compuestas que rechazan la materia o el documento de otro usuario.
- `pages_read > total_pages` → error.
- `due_time` sin `due_date` → error.

**Vitest (A), API**
- Idempotencia e `id_conflict`.
- 404 para lo ajeno en todas las rutas.
- Fechas imposibles, rango invertido o de más de 62 días → 400.
- `pages_read` negativo, decimal o mayor que el total → 400.
- Al marcar la lectura como *leída* se completan las páginas.
- `PATCH {}`.
- NUL en el título.
- Una materia en la papelera.

**Vitest (B), lógica y componente**
- La cuadrícula de un mes que empieza en domingo, en febrero bisiesto y en un mes de 6 semanas.
- La posición al soltar entre dos tarjetas, incluso si tienen la misma posición.
- «+N más» con 5 elementos en un día.
- Mover a otro día llama a `PATCH` con la fecha nueva.

**Aceptación en el navegador (playwright-cli):** el criterio completo de arriba, más arrastrar un examen a otro día del calendario y recargar.

**Además:** `make test`, `tsc` y `eslint` en verde.

## Decisiones abiertas

1. **¿Va la fase 2 antes que el RAG?** La página 00 (MVP) **no incluye** tareas, exámenes ni lecturas; las deja para después. La tabla de fases sí la pone segunda.
   - **Hacer la 2 ahora:** completa la parte de organización que se usa a diario.
   - **Saltar a la 3 (evals) y la 4 (RAG):** llega antes a lo que la página 00 define como MVP y al primer uso de la IA.
2. **El criterio de aceptación de arriba es propuesto:** confírmalo o ajústalo.

## Riesgos

- **Lecturas sin fecha:** no aparecen en el calendario. Es intencional, pero hay que decirlo en la interfaz («sin fecha objetivo»).
- **Arrastre en pantallas táctiles:** el drag and drop nativo de HTML5 no funciona bien en el celular. Ahí se usa el panel de edición (cambiar el día o el estado) en vez de arrastrar.
- **Lectura enlazada a un PDF que se manda a la papelera:** `document_id` queda apuntando a un documento borrado. Se muestra como «documento en la papelera»; la relación completa llega en la fase 5.
