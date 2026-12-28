# Plan del diseño «Mesa de estudio» (papel y tinta)

## Contexto

El 11 dic. 2026 se eligió la dirección **Mesa de estudio** entre cinco propuestas, y luego se ajustó con el estudiante. El lienzo con todas las pantallas, en claro y en oscuro, está en la página «Mesa de estudio» de https://claude.ai/artifact/5yZrXu5aronoj1TWTA3jAe#page-mesa.

**Decisiones del estudiante:**
- **Carácter:** papel y tinta, con detalles técnicos.
  - Fondo de papel cálido.
  - Títulos en serif (Newsreader).
  - Etiquetas, páginas, atajos y cifras en monoespaciada (IBM Plex Mono).
- **Acento:** azul tinta (`#1D3F94` en claro, `#8EA7E6` en oscuro), en lugar del índigo.
- **Tono:** de biblioteca, serio. Sin saludos ni flechas decorativas.
- **Densidad:** compacta. La interfaz usa 13 px y los controles miden de 30 a 32 px de alto.
- **Movimiento:** la app no debe sentirse tosca. Usará transiciones cortas y con sentido, y ninguna en el contenido del PDF.

**Lo que ya existe y se aprovecha:**
- `web/app/globals.css` ya define los colores como variables, con su versión oscura, y `@theme inline` las expone a Tailwind como `bg-app`, `text-ink`, `border-line`, etc. Los componentes **no usan `dark:`**, así que cambiar los valores cambia toda la app.
  - Solo hay dos colores fijos sueltos: un `bg-white` y un `text-red-600`.
- El tema oscuro ya funciona: sigue al sistema, o a `<html data-theme>`.
  - Nadie escribe `data-theme` todavía: no hay selector de tema.
  - El editor (`p/[id]/editor.tsx`) y `lib/mermaid.ts` ya leen `data-theme`.
- El lector ya tiene los temas de hoja Claro, Sepia y Oscuro (`PAGE_COLORS` en `pdf-view.tsx`).
- No hay **ninguna** transición ni animación en `web/app`. Hoy todo cambia de golpe.
- React 19.3 incluye `<ViewTransition>`. Según `node_modules/next/dist/docs/01-app/02-guides/view-transitions.md`, funciona en el App Router sin configuración. Sin soporte del navegador la app funciona igual, solo que sin animar. **No hace falta ninguna dependencia nueva.**

**Fuera de este plan:** el diseño muestra algunas cosas que la app no tiene. Este plan cambia el aspecto, no las funciones.
- **Buscar:** el diseño la dibuja como una ventana sobre la pantalla actual. Aquí se rediseña la página `/app/buscar` tal como existe; convertirla en ventana es otro cambio.
- **Datos de ejemplo:** «Hoy · semana 49», «Próximo examen» y los intervalos en los botones de Repaso solo se muestran si la app ya tiene esos datos. No se inventa nada.
- **Pantallas sin diseño propio** (Agenda, Calidad, Perfil, entrar y registrarse): toman los colores, las fuentes y los componentes nuevos, sin rediseño.

## Criterios de aceptación

1. Todas las pantallas usan la paleta de papel y tinta en claro y en oscuro, y los textos cumplen un contraste de 4,5:1.
2. Fuentes:
   - **Newsreader:** títulos de pantalla y marca.
   - **Inter 13 px:** interfaz.
   - **IBM Plex Mono:** etiquetas de sección, encabezados de tabla, páginas, atajos, tiempos y porcentajes.
   - **Source Serif 4:** texto para leer (páginas y modo «Texto»).
   - Todas se cargan con `next/font`, sin salto de fuente al cargar.
3. En Perfil se elige el tema de la app: **Sistema**, **Claro** u **Oscuro**.
   - Se recuerda al recargar.
   - No hay destello del tema equivocado al cargar.
   - El tema «Auto» de la hoja del lector sigue al de la app.
4. Las pantallas Hoy, Lector, Página, Documentos, Repaso y Buscar se parecen a las del lienzo en estructura, colores, tipos y densidad.
5. Cada cambio de estado visible se anima según la tabla del bloque D: abrir y cerrar paneles y menús, cambiar de página de la app, plegar la barra, mostrar la respuesta de una tarjeta, el progreso y el tema.
   - Ninguna animación pasa de 260 ms, salvo el anillo del pomodoro.
6. Con «reducir movimiento» activado en el sistema no hay desplazamientos ni escalas, como mucho fundidos de 1 ms.
7. El lector PDF no pierde nada de lo que arregló `plan-mejoras.md`: sin parpadeo y sin redibujar páginas al plegar la barra.

## Diagrama de alto nivel

```mermaid
flowchart LR
  Lienzo["Lienzo «Mesa de estudio»<br/>(claro y oscuro)"] -->|"1. valores de color, tipos y medidas"| Tokens["globals.css<br/>variables + @theme"]
  Fuentes["next/font<br/>Inter, Newsreader,<br/>Plex Mono, Source Serif"] -->|"2. --font-*"| Tokens
  Perfil["Perfil:<br/>Sistema / Claro / Oscuro"] -->|"3. guarda estudio:tema:app"| LS[("localStorage")]
  LS -->|"4. script antes de pintar"| Html["&lt;html data-theme&gt;"]
  Html -->|"5. elige el bloque de variables"| Tokens
  Tokens -->|"6. bg-app, text-ink, font-display…"| Comp["Componentes<br/>(@utility + clases)"]
  Comp -->|"7. pantallas"| Pant["Hoy, Lector, Página,<br/>Documentos, Repaso, Buscar"]
  Mov["Movimiento:<br/>--dur-*, --ease-*,<br/>starting:, ViewTransition"] -->|"8. transiciones"| Pant
  SO["Sistema operativo:<br/>reducir movimiento"] -->|"9. apaga desplazamientos"| Mov
```

**Paso a paso** (los números son los de las flechas):

1. Los colores del lienzo pasan a las variables de `globals.css`: los mismos nombres de hoy más unos pocos nuevos.
2. `next/font` carga las cuatro fuentes y las expone como variables; `@theme` crea `font-sans`, `font-display`, `font-mono` y `font-read`.
3. En Perfil, el estudiante elige el tema y se guarda en `localStorage` con la clave `estudio:tema:app`, con el patrón `estudio:<área>:<cosa>` que ya se usa.
4. Un script corto en el `<head>` del layout raíz lee esa clave y pone `data-theme` antes de que se pinte nada. Así no hay destello.
5. `data-theme`, o el sistema si no hay nada guardado, elige el bloque de variables claro u oscuro. Ese mecanismo ya existe.
6. Los componentes usan solo las utilidades del tema (`bg-sheet`, `text-muted`, `etiqueta`…), nunca colores sueltos.
7. Cada pantalla se rehace con esos componentes, siguiendo el lienzo.
8. El movimiento usa las mismas variables de duración y curva en toda la app:
   - CSS (`transition-*` y la variante `starting:` de Tailwind 4) para lo que aparece y cambia de estado;
   - `<ViewTransition>` de React para cambiar de página y de tema.
9. Con `prefers-reduced-motion: reduce`, una sola regla de `globals.css` quita desplazamientos y escalas.

## Bloque A: fundamentos (PR 1)

Ninguna pantalla cambia de estructura. Solo cambian colores, fuentes, densidad base y el selector de tema.

1. **Colores** (`web/app/globals.css`):
   - Cambian los valores actuales:
     - `--app` es el papel (`#F4F1EA` en claro, `#111214` en oscuro), `--sheet` el panel, y `--line`, `--ink`, `--ink-2` y `--muted` siguen el lienzo;
     - `--accent`, `--accent-soft`, `--accent-ink` y `--on-accent` pasan a azul tinta.
   - Variables nuevas, en claro y en oscuro:
     - `--soft`: fondo de controles segmentados, barras de progreso y burbujas;
     - `--paper`: la hoja para leer, `#FFFEFA` en claro;
     - `--read-ink`: el texto para leer;
     - `--ok`, `--warn` y `--err`, cada una con su versión `-soft`: los estados de documentos y de repaso. Sustituyen el `text-red-600` suelto;
     - `--scrim`: el fondo de los diálogos;
     - `--shadow`: una sombra por tema.
   - Los colores de subrayado (`--color-hl-*`) siguen fijos, porque van sobre la hoja del PDF. En el tema oscuro de la app ya se ven con opacidad.
   - El bloque oscuro se repite en `@media` y en `[data-theme="dark"]`, como ahora. Se añade un comentario que apunte al lienzo nuevo en lugar del antiguo.
   - El pomodoro conserva sus colores `--focus-*`, ajustados a la paleta nueva: naranja quemado sobre papel.
2. **Fuentes** (`web/app/layout.tsx`):
   - `next/font/google` reemplaza Geist por:
     - Inter: 400, 500 y 600;
     - Newsreader: 400 y 500, con eje óptico;
     - IBM Plex Mono: 400 y 500;
     - Source Serif 4: 400 y 600.
   - Todas con `display: "swap"` y `subsets: ["latin"]`.
   - En `@theme`: `--font-sans`, `--font-display`, `--font-mono` y `--font-read`.
   - Hay que revisar los 39 usos de `font-mono` y `font-serif`: los que eran código siguen en mono, y los de lectura pasan a `font-read`.
3. **Densidad base:**
   - el `body` pasa a 13 px;
   - las alturas de control quedan en 30 px (`h-[30px]`) para botones e inputs y 28 px para filas de la barra;
   - los radios bajan un paso: `--radius-control` de 8 a 6 px y `--radius-block` de 12 a 10 px, para un aire más de papel.
4. **Utilidades** (`@utility` en `globals.css`), solo para lo que se repite en muchas pantallas:
   - `etiqueta`: mono, 11 px, mayúsculas y espaciado 0,08 em, en `text-muted`;
   - `cifra`: mono, 0,92 em, con números tabulares.
   - Los botones y campos siguen escritos con clases, como hasta ahora. No se crea una librería de componentes.
5. **Selector de tema** (`web/app/app/perfil/perfil.tsx`):
   - un grupo de opciones Sistema, Claro y Oscuro;
   - guarda `estudio:tema:app`, y con «Sistema» borra la clave y quita `data-theme`;
   - el layout raíz lleva en el `<head>` un `<script>` en línea de pocas líneas que aplica la clave antes de pintar. `<html>` lleva `suppressHydrationWarning`;
   - antes de escribirlo hay que comprobar en `node_modules/next/dist/docs/` la forma recomendada en Next 16 para un script en línea en el layout raíz.
6. **Variables de movimiento** (`globals.css`), que usa el bloque D:
   - `--dur-1: 120ms` (hover y pulsación), `--dur-2: 180ms` (menús y fundidos) y `--dur-3: 240ms` (paneles y barra);
   - `--ease-out: cubic-bezier(.2,.7,.2,1)` y `--ease-in-out: cubic-bezier(.4,0,.2,1)`;
   - `@media (prefers-reduced-motion: reduce)` pone todas las duraciones de `transition` y `animation` a 1 ms y quita `transform` en `::view-transition-*`.
7. **Pruebas:**
   - `perfil.test.tsx`: elegir Oscuro guarda la clave y pone `data-theme`, y «Sistema» la borra.
   - Que el tema efectivo del editor (`editor.tsx`) siga leyendo `data-theme`: la prueba que ya existe basta.

## Bloque B: marco y pantallas principales (PR 2)

Cada pantalla sigue su artboard del lienzo. Solo se cambia el marcado de estilos y la estructura visual; la lógica y los datos no se tocan.

1. **Barra lateral** (`sidebar.tsx`), según el artboard «Componente: barra lateral»:
   - marca «Estudio» en `font-display`, «Buscar» con `Ctrl K` en `cifra` y las filas de 28 a 30 px;
   - la fila activa usa `bg-accent-soft text-accent-ink`;
   - «Materias» va como `etiqueta`, y el árbol lleva una línea guía `border-l border-line`;
   - el pomodoro va abajo, en una tarjeta `bg-soft`, con el anillo de progreso.
2. **Hoy** (`hoy.tsx`):
   - encima va «Hoy» como `etiqueta` y la fecha como título en `font-display`;
   - tres tarjetas: repasar, seguir leyendo y lo próximo de la agenda, cada una solo si hay datos;
   - las tareas van en una lista con bordes entre filas y la materia como chip con borde;
   - en «Recientes», el tipo (PDF o página) se marca con un icono pequeño;
   - sin saludo.
3. **Documentos** (`documentos.tsx`):
   - una zona para arrastrar el PDF, con borde discontinuo;
   - la tabla lleva encabezados en `etiqueta` y el estado como chip con los colores `ok`, `warn` y `err`;
   - «Procesando» lleva una barra fina de progreso;
   - en error se ve el motivo y «Reintentar»; si la subida no está confirmada, «Confirmar subida»;
   - la tabla va dentro de una caja con `overflow-x-auto`.
4. **Repaso** (`repaso/`):
   - la tarjeta va sobre `bg-sheet`, con la pregunta y la respuesta en `font-read`;
   - el origen va como chip (documento y página en `cifra`);
   - los cuatro botones de calificación llevan el color del estado y el atajo en `cifra`;
   - el resumen por materia va al lado si cabe y debajo en pantallas estrechas.
5. **Buscar** (`buscar/buscar.tsx`):
   - un campo grande arriba y los resultados agrupados (En tus PDF, Páginas), con `etiqueta` como encabezado de grupo;
   - el fragmento va en `font-read`, con lo encontrado en negrita, y la página en `cifra`;
   - la opción activa usa `bg-accent-soft`.
6. **Pantallas sin diseño propio** (Agenda, Calidad, Perfil, `error.tsx`, `not-found.tsx`, entrar y registrarse):
   - títulos en `font-display` y etiquetas en `etiqueta`;
   - el `bg-white` suelto se cambia por `bg-sheet`.
7. **Pruebas:** las de los componentes buscan por rol y texto, no por clase, así que deberían seguir pasando. Las que dependan de un texto que cambia, como el saludo de Hoy, se actualizan.

**Cambios posteriores (dic. 2026):**
- Repaso no lleva barra de progreso (repetía «Tarjeta 1 de 6») y la pestaña va en la URL (`?tab=quizzes`).
- El tema de la hoja y «Colores» del lector están en el menú «Vista».
- «Asistente» es un botón secundario: el principal es el de cada pantalla.
- Agenda tiene un solo botón «Nuevo», con menú; las filas de Agenda y Documentos abren su elemento.
- Los ajustes del pomodoro van plegados.

## Bloque C: lector y página (PR 3)

1. **Lector** (`d/[id]/reader.tsx`, `pdf-view.tsx` y `menus.tsx`):
   - la barra superior lleva la ruta, PDF/Texto como control segmentado, el zoom y el tema de la hoja (Claro, Sepia y **Auto**, que sustituye a «Oscuro» y sigue al tema de la app);
   - el control de página baja a una barra flotante centrada abajo: ‹, «Ir a la página [n] / M» en `cifra`, y ›;
   - el menú de selección es tinta oscura (`#1C1B18`) en los dos temas, con «Preguntar a la IA» en azul tinta;
   - la hoja usa `--paper` y `--read-ink` en el modo «Texto». En el modo PDF, la hoja la pinta pdf.js con `PAGE_COLORS`, que se ajustan a la paleta nueva. **Se mantienen como constantes**, para no redibujar páginas.
2. **Asistente** (`assistant.tsx`):
   - la columna derecha lleva la cabecera «Asistente · Solo tus documentos»;
   - las citas son chips `[n] Documento · pág. N`;
   - las sugerencias van como pastillas, y el campo lleva el chip del documento en contexto.
3. **Página** (`p/[id]/page-view.tsx` y `editor.tsx`):
   - el título va en `font-display`, a 34 px, y los metadatos en `text-muted`;
   - el cuerpo va en `font-read` y los subtítulos en `font-display`;
   - en el tema de BlockNote, las variables de color del editor apuntan a las de la app, y el menú `/` y la barra de formato usan `bg-sheet`, `border-line` y `shadow`;
   - a la derecha, si cabe: «En esta página» y «Enlaces a esta página» (`references.tsx`), con encabezados en `etiqueta`.
4. **Pruebas:** las de `reader.test.tsx` y `pdf-view.test.tsx` siguen. Se añade una: el tema «Auto» de la hoja usa los colores oscuros cuando `data-theme="dark"`.

## Bloque D: movimiento (PR 4)

**Reglas comunes:**
- solo se animan `opacity`, `transform` y colores;
- nunca `width`, `height` ni `top` en elementos grandes, salvo la barra lateral, que se explica abajo;
- duraciones y curvas solo de las variables `--dur-*` y `--ease-*`;
- nada anima el canvas de las páginas del PDF;
- todo respeta «reducir movimiento».

| Qué | Cómo | Duración |
|---|---|---|
| Hover y pulsación de botones, filas y chips | `transition-colors`, y `active:scale-[.98]` en botones | `--dur-1` |
| Foco del teclado | el anillo aparece con `transition-shadow` | `--dur-1` |
| Menús: menú `/`, menú de selección, menús ⋯, selector de tema y sugerencias de Buscar | entran con `starting:opacity-0 starting:scale-[.98]` y `origin-*` hacia su ancla; salen sin animación | `--dur-2` |
| Diálogos (pomodoro, confirmaciones) | el fondo `--scrim` se funde y la caja sube 4 px y se funde | `--dur-2` |
| Panel del asistente y panel de notas del lector | entran deslizando 12 px desde su borde y fundiéndose (`starting:`). Al cerrar con ✕ salen igual, con `<ViewTransition>` y `exit` | `--dur-3` |
| Plegar y desplegar la barra lateral | ver la nota de abajo | `--dur-3` |
| Cambiar de página de la app | `<ViewTransition>` en el `<main>` del layout `/app`: fundido cruzado del contenido. La barra lateral lleva su propio `view-transition-name` y no se anima | `--dur-2` |
| Esqueletos de carga (`loading.tsx`, Suspense) | el esqueleto se funde con el contenido real (`<ViewTransition>` alrededor del `<Suspense>`) | `--dur-2` |
| Mostrar la respuesta de una tarjeta | la respuesta baja 4 px y se funde. Al calificar, la tarjeta sale hacia la izquierda y la siguiente entra (`<ViewTransition>` con `key` de la tarjeta) | `--dur-2` |
| Barras de progreso (repaso, procesando, seguir leyendo) | `transition-[transform]` sobre una barra escalada con `scaleX`, no `width` | `--dur-3` |
| Marcar una tarea | el tachado y el color pasan con `transition-colors` y la casilla hace un pequeño `scale` | `--dur-1` |
| Estado de un documento que cambia (Procesando → Listo) | el chip cambia de color con `transition-colors` | `--dur-2` |
| Anillo del pomodoro | `stroke-dashoffset` con `transition` lineal de 1 s, al ritmo del reloj | 1 s |
| Cambiar el tema de la app | `document.startViewTransition` al aplicar `data-theme`: fundido de toda la pantalla, solo si el navegador lo soporta | `--dur-2` |
| Saltar a una página del PDF | scroll instantáneo, como ahora. Un scroll suave sobre 248 páginas montaría todas las intermedias | — |

**La barra lateral, en detalle:**
- Hoy está `hidden`. Pasará a animar su ancho con `transition-[width]`, con el contenido de la barra fundiéndose a la vez.
- Es el único caso en que se anima un tamaño, porque es la forma de que el contenido acompañe.
- **Riesgo:** con el lector abierto, cada fotograma de la animación cambiaría el ancho del visor, y el `ResizeObserver` de `pdf-view.tsx` redibujaría todas las páginas.
- **Solución:** durante la transición, el visor ignora los cambios de ancho y aplica solo el final, en `transitionend` de la barra (o tras `--dur-3` si no llega).
- Se prueba en `pdf-view.test.tsx`: varios cambios de ancho seguidos durante la transición dan un solo `setBoxWidth`.

**Pruebas:**
- jsdom no anima, así que las pruebas no esperan nada nuevo.
- Se añade una prueba de que la regla de «reducir movimiento» existe en `globals.css` (lectura del archivo) y una de la barra lateral con el lector.

## Verificación

- `make test` (vitest y pytest), y `pnpm lint` y `pnpm tsc` en `web/`.
- A mano, con `make dev`, en claro y en oscuro:
  - **Comparar con el lienzo:** cada pantalla de los bloques B y C, lado a lado con su artboard.
  - **Contraste:** comprobar con las herramientas del navegador que `text-muted` sobre `bg-app` y sobre `bg-sheet` pasan 4,5:1 en los dos temas.
  - **Tema:**
    - elegir Oscuro en Perfil y recargar: sin destello claro;
    - volver a Sistema: sigue al sistema operativo.
  - **Movimiento:**
    - abrir y cerrar el asistente, los menús, el pomodoro y la barra; cambiar de página de la app; repasar 5 tarjetas;
    - nada tarda más de lo que dice la tabla y nada salta.
  - **Reducir movimiento** activado en el sistema: no hay desplazamientos.
  - **Lector:**
    - con un PDF de más de 100 páginas, plegar y desplegar la barra con «Paint flashing»: las páginas no se redibujan durante la animación, solo una vez al final;
    - pasar páginas rápido sigue sin parpadear.
  - **Rendimiento:** en Performance de DevTools, abrir el asistente y cambiar de página no deja tareas largas de más de 50 ms debidas a las animaciones.
