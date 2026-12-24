# Plan de la fase 1b: pomodoro y ruidos de fondo

## Contexto

La fase 1 está cerrada y revisada: editor, páginas, imágenes y los 16 fallos de la revisión arreglados. La 1b agrega lo que, según Notion, sirve «desde el primer día»: un pomodoro ajustable con 5 ruidos de fondo. Las fuentes son la página **14 · Pomodoro y ruidos de fondo**, la fila 6 de **00 · MVP** y la sección Pomodoro de **00.2 · Contratos**. Las tablas `sounds`, `focus_settings` y `focus_sessions` ya existen en `0001_mvp.sql`, con RLS.

**Criterio de aceptación** (de 00 · MVP): *uso un pomodoro completo con un ruido sonando en bucle sin cortes.*

## Diagrama de alto nivel

```mermaid
flowchart LR
  subgraph Nav["Navegador"]
    Pill["Pastilla del pomodoro y su panel"]
    Timer["lib/pomodoro.ts<br/>fase y hora de fin"]
    LS[("localStorage")]
    Audio["lib/audio.ts con Web Audio<br/>ruidos generados y grabaciones en bucle"]
  end
  Pill -->|"1. GET /focus/settings y /sounds"| API["/api/v1"]
  Pill -->|"2. Iniciar"| Timer
  Pill -->|"3. guarda el estado"| LS
  Pill -->|"4. suena la mezcla"| Audio
  Audio -->|"5. lluvia, cafetería y bosque (.m4a)"| Pub["web/public/sounds"]
  Timer -->|"6. sesión terminada"| Pill
  Pill -->|"7. POST /focus-sessions<br/>con la materia y la página abiertas"| API
  Pill -->|"8. PUT /focus/settings y GET /focus-sessions/stats"| API
  API -->|"9"| PG[("Postgres<br/>focus_settings, focus_sessions, sounds")]
```

**Paso a paso** (los números son los de las flechas):

1. Al cargar, la pastilla pide los ajustes del usuario y la lista de sonidos.
2. Al tocar «Iniciar», el temporizador calcula la hora de fin de la fase.
3. La pastilla guarda el estado en `localStorage`, así sobrevive a recargar la página.
4. El audio arranca con la mezcla elegida: ruido blanco y marrón generados, o grabaciones.
5. Las grabaciones se descargan de `web/public/sounds` y se repiten en bucle sin cortes.
6. Al llegar la hora de fin, el temporizador avisa que la sesión terminó y pasa a la fase siguiente.
7. La pastilla registra la sesión, con la materia y la página abiertas.
8. Al cambiar los ajustes se guardan, y el panel muestra los minutos de enfoque del día y de la semana.
9. Todo eso queda en Postgres.

## Alcance

**Entra**
- Temporizador ajustable: enfoque (25 min por defecto), descanso corto (5), descanso largo (15) y cuántos ciclos de enfoque van antes del descanso largo (4). Se puede iniciar, pausar, seguir, saltar la fase y detener.
- Cálculo con **hora de fin**, no restando segundos: no se desvía si la pestaña duerme. Sobrevive a recargar la página (estado en `localStorage`).
- Aviso al cambiar de fase: una notificación del navegador, si hay permiso, y un tono corto. **Desde el 24 dic. 2026** sale un aviso dentro de la página (Sonner) y la del navegador solo si la app no está delante.
- 5 sonidos que se pueden mezclar, cada uno con su volumen:
  - Ruido blanco y ruido marrón generados en el navegador (Web Audio, sin archivo).
  - Lluvia, cafetería y bosque como grabaciones en bucle **sin cortes** (`AudioBufferSourceNode.loop = true` sobre el audio ya decodificado, nunca `<audio loop>`).
- Opción «silencio en descansos» (`mute_on_breaks`). Los ajustes y la mezcla se guardan en `focus_settings`.
- Cada sesión terminada se registra en `focus_sessions`, ligada a la materia y la página abiertas.
- Resumen simple: minutos de enfoque de hoy y de la semana por materia (`/focus-sessions/stats`), como texto, sin gráfico.

**No entra**
- `focus_active` (ver la sesión activa en otro dispositivo): la página 14 dice que la versión personal no lo necesita.
- La caché de sonidos para usar sin conexión (service worker): va con el modo sin conexión.
- Gráficos de estadísticas: van con la página Hoy (fase 7).

## Decisiones técnicas

| Tema | Elección | Por qué |
|---|---|---|
| Dónde se ve | **Pastilla en la barra superior** (`bg-focus-bg`, `border-focus-line`, `text-focus-ink`, botón `bg-focus-solid`), como en el diseño combinado. Al hacer clic se abre un panel con controles, tiempos y la mezcla de sonidos | Diseño aprobado ([lienzo](https://claude.ai/artifact/4tucnGYqC2EUs7wwwzaMa8)) |
| Estado del temporizador | Módulo puro `web/lib/pomodoro.ts`: fase, hora de fin, ciclo y pausa → siguiente fase. Sin React ni `Date.now()` adentro: recibe la hora como parámetro | Se prueba sin navegador y sin esperar minutos reales |
| Audio | `web/lib/audio.ts`: un `AudioContext` y un `GainNode` por sonido. El ruido blanco y el marrón se generan en un buffer de unos 4 s con fundido en el empalme. Las grabaciones se cargan una vez, se decodifican y se repiten con `loop` | Página 14: «la etiqueta deja un pequeño silencio al reiniciar; Web Audio repite sin corte» |
| Archivos de sonido | `web/public/sounds/{rain,cafe,forest}.m4a`, servidos por Next (y por la CDN de Vercel al desplegar). `GET /sounds` devuelve `url: "/sounds/rain.m4a"`, derivada de `s3_key` | Son públicos y no cambian: no hacen falta enlaces firmados ni S3 en local |
| Formato de audio | `.m4a` (AAC), como dice el esquema | Safari no decodifica bien Ogg |
| Autoplay | El audio arranca solo después de tocar «Iniciar» | Regla de los navegadores |

## API (de 00.2)

| Ruta | Detalle |
|---|---|
| `GET /focus/settings` | Si no hay fila, devuelve los valores por defecto (no crea nada) |
| `PUT /focus/settings` | Valida los rangos del esquema (1–180, 1–60, 1–120, 1–12). `sound_mix`: como máximo 5 entradas, `sound_id` debe existir en `sounds` y no repetirse, `volume` entre 0 y 1 |
| `GET /sounds` | Los 5 sonidos en orden. `url` solo para los de tipo `file` |
| `POST /focus-sessions` | `{ id, phase, started_at, ended_at, completed, subject_id?, page_id? }`. Idempotente, con `id_conflict` si cambian los datos. `ended_at > started_at`, ninguna fecha en el futuro (con unos minutos de tolerancia) y duración de 12 h como máximo. La materia o la página ajenas → 404 |
| `GET /focus-sessions/stats?from=&to=&tz=` | `by_day` y `by_subject` en minutos de enfoque. `tz` es una zona IANA validada (por defecto UTC) y el rango es de 366 días como máximo |

Aplican las lecciones de la revisión de la fase 1:
- Texto sin NUL.
- Números enteros en rango.
- Fechas ISO de entrada y de salida.
- Chequeo de origen (CSRF) en `handle()`.
- 404 para lo ajeno.
- Prueba de cada caso límite.

## Cómo se trabaja: worktrees y subagentes

Igual que en la fase 1. Primero yo escribo en `main` los tipos del contrato (`FocusSettings`, `Sound`, `FocusSession`, `FocusStats`) en `web/lib/api-types.ts`.

| Rama | Subagente | Qué hace |
|---|---|---|
| `feat/pomodoro-api` | A | Servicios y route handlers de las 5 rutas; pruebas con Vitest en su propia base (`make test TEST_DB=study_test_a`) |
| `feat/pomodoro-ui` | B | `lib/pomodoro.ts` y `lib/audio.ts` con sus pruebas, la pastilla y el panel en `/app`, guardar los ajustes y registrar las sesiones con `lib/api-client.ts` |

**Reglas**
- Cada subagente revisa con `git log` que su worktree parte de `main` con los tipos del contrato.
- No levantar Docker desde un worktree.
- Commits sin atribución.
- Integro primero A y después B, y regenero el lockfile si hace falta.

## Pruebas

**Vitest (A), API**
- Valores por defecto sin fila.
- Rangos inválidos, decimales, texto en lugar de número y `null` → 400.
- `sound_mix` con un id que no existe, repetido, con volumen 1,5 o con 6 entradas → 400.
- Sesión con `ended_at <= started_at`, en el futuro o de más de 12 h → 400.
- Idempotencia e `id_conflict`.
- Materia ajena → 404.
- Estadísticas que cruzan medianoche en una zona horaria que no es UTC.

**Vitest (B), lógica**
- **Transiciones:** enfoque → descanso corto, y al cuarto ciclo → descanso largo.
- **Pausa y reanudación:** la hora de fin se corre lo que duró la pausa.
- **Recargar con una fase ya vencida:** pasa a la siguiente fase y registra la sesión una sola vez.
- **Ajustes a mitad de fase:** cambiar los minutos con una fase en curso no altera la fase actual.

**Aceptación en el navegador (playwright-cli, reloj simulado con `page.clock`)**
- Iniciar un pomodoro con lluvia y adelantar el reloj 25 min: cambia a descanso, sale el aviso y aparece `POST /focus-sessions` con `completed: true`.
- Recargar a mitad de fase: el tiempo restante sigue igual.
- Mezclar lluvia y ruido marrón con volúmenes distintos: se guardan en `focus_settings` y vuelven al recargar.
- **Bucle sin cortes:** la prueba automática solo confirma que el nodo usa `loop = true` sobre un buffer decodificado. **Escucharlo es manual:** tú, unos 2 minutos, durante la demo en vivo.

**Además:** `make test`, `tsc` y `eslint` en verde.

## Decisión abierta: las grabaciones

Faltan los 3 archivos de audio: lluvia, cafetería y bosque. Tienen que ser **de licencia libre** (CC0 o equivalente), de unos 30–60 s y unos 2 MB en `.m4a`, y estar editados para que el final empalme con el inicio (mismo nivel de sonido, sin clic).

**Opciones**
1. **Los traes tú.**
2. **Los busco yo** en una fuente CC0, como Freesound con el filtro CC0, y los convierto con `ffmpeg`, agregando un fundido cruzado en el empalme. Te muestro de dónde salen antes de agregarlos al repo.

**Mientras tanto,** B trabaja con archivos de prueba generados localmente, que no se suben al repo. Lo demás no depende de esto.

## Riesgos

- **Pestaña en segundo plano:** el navegador limita los temporizadores, así que el aviso puede llegar hasta 1 minuto tarde. El tiempo mostrado siempre se calcula con la hora de fin, así que no se desvía. Si la tardanza molesta, el aviso se puede programar desde un service worker (fase sin conexión).
- **iPhone (Safari):** suspende el audio con la pantalla bloqueada y solo muestra notificaciones web si la app está instalada como PWA. Queda anotado; no bloquea la web de escritorio.
- **Varias pestañas abiertas:** cada pestaña tiene su propio temporizador. Para la versión personal basta con avisar si ya hay un pomodoro corriendo en otra (`BroadcastChannel`).
