# Plan de mejoras del uso diario

## Contexto

Las fases 1 a 8 están cerradas. Al usar la app a diario aparecieron 14 problemas (anotados el 10 dic. 2026). La mayoría están en el lector PDF. Los demás afectan al marco de la app, al entorno local y al worker.

Este plan los agrupa en tres bloques, con un PR cada uno:
- **A:** marco de la app.
- **B:** lector PDF.
- **C:** entorno local y worker.

**Causas ya encontradas:**
- **Los PDF se pierden.**
  - El AWS Emulator guarda S3 solo en memoria («State is in memory only»): `make down`, un reinicio del equipo o una actualización vacían el bucket.
  - Postgres sí tiene volumen (`pgdata`), así que las filas de `documents` siguen ahí.
  - `GET /documents/{id}/file` solo firma la URL y responde 302 hacia un objeto que ya no existe.
- **Sale la pantalla de error de Next en vez del aviso del lector.**
  - react-pdf 11 usa `suspense = true` por defecto: el fallo de carga se lanza a un error boundary y la prop `error` de `<Document>` nunca se ve.
  - Además no hay ningún `error.tsx` ni `not-found.tsx` en `web/app`.
- **El navegador hace scroll más allá del lector.**
  - El marco (`web/app/app/layout.tsx`) usa `min-h-dvh`, y la barra lateral no tiene `overflow`.
  - El documento mide lo que mida la barra, o la barra superior más `calc(100dvh-3rem)`, así que se puede bajar hasta el fondo `bg-app`.
- **El parpadeo.** Causa encontrada al hacer el bloque B: con `suspense = true` (el valor por defecto de react-pdf 11), cada `<Page>` que se monta suspende mientras carga. El límite de `<Suspense>` más cercano, el de `dynamic()` en `reader.tsx`, oculta entonces **todo** el visor y muestra «Cargando PDF…» un instante: es el parpadeo, y como el visor desaparece, también se corta el scroll. Con `suspense={false}` las páginas cargan sin suspender. Además, como causas menores:
  - Si el ancho del visor cambia aunque sea 1 px (por ejemplo, porque aparece o desaparece la barra de scroll del body), el `ResizeObserver` cambia `width`.
  - Entonces react-pdf redibuja **todos** los canvas, y mientras dibuja los deja en `visibility: hidden`.
  - Las páginas que salen de `near` se desmontan: al volver, se dibujan desde cero.
  - Al arrastrar el scroll rápido se montan todas las páginas por las que se pasa, y eso bloquea el hilo principal.
- **El 429 de OpenRouter.**
  - El worker ya reintenta 4 veces cada lote de vectores, con esperas de 2, 4 y 8 s (o el `Retry-After`).
  - SQS lo reintenta 3 veces, siempre a los 30 s.
  - Si el límite dura más que eso, el documento queda en `error`.

**Decisión:** para los PDF perdidos, un **espejo local de S3 solo en desarrollo**. El stack no cambia (ni MinIO ni otra cosa).

## Criterios de aceptación

1. La barra lateral se pliega y se despliega:
   - con un botón y con Ctrl/⌘+\;
   - el estado se recuerda al recargar;
   - el navegador nunca hace scroll más allá del contenido.
2. Un título de página largo se ve entero, en varias líneas.
3. Un documento inexistente, o cuyo archivo se perdió, muestra un aviso dentro del lector. Una ruta que no existe muestra la página «no encontrada» de la app, y cualquier otro fallo, su página de error. Nunca sale la pantalla de error de Next.
4. En el lector:
   - botones de página anterior y siguiente;
   - ← y → cambian de página;
   - escribir un número + Enter salta a esa página.
5. Pasar páginas rápido, arrastrar el scroll, guardar una nota o cerrar el panel con ✕ no hacen parpadear las páginas ya dibujadas, y el scroll no se traba.
6. El lector tiene los modos Claro, Sepia y Oscuro, y recuerda el elegido.
7. El menú que sale al seleccionar texto siempre se ve entero, aunque la palabra esté en un borde.
8. En desarrollo, un PDF subido se sigue abriendo después de `make down` y `make dev`, o de reiniciar el equipo.
9. Un 429 pasajero de OpenRouter ya no deja el documento en error. Si el error persiste, el mensaje dice qué respondió OpenRouter.

## Diagrama de alto nivel

```mermaid
flowchart LR
  subgraph Nav["Navegador"]
    Shell["Marco: barra plegable<br/>y main con su propio scroll"]
    Lector["Lector PDF<br/>(pdf-view.tsx)"]
  end
  Shell -->|"1. abre /app/d/{id}"| Lector
  Lector -->|"2. GET /documents/{id}/file"| API["/api/v1"]
  API -->|"3. 302 a URL firmada"| S3[("S3 del AWS Emulator<br/>(en memoria)")]
  Lector -->|"4. PUT firmado + POST complete"| API
  API -->|"5. espejar(key)"| Esp[("web/.data/s3<br/>(espejo local)")]
  Dev["make dev → seed"] -->|"6. vuelve a subir el espejo"| S3
  API -->|"7. mensaje del PDF"| SQS[("SQS")]
  SQS --> W["Worker"]
  W -->|"8. vectores bge-m3"| OR["OpenRouter"]
  OR -->|"9. 429"| W
  W -->|"10. vuelve a la cola: 30 s, 2 min, 5 min"| SQS
```

**Paso a paso** (los números son los de las flechas):

1. El marco ya no hace scroll en el navegador: la barra lateral y `<main>` tienen cada uno el suyo. El lector ocupa el alto que queda.
2. El lector pide el archivo del documento.
3. La API responde con la URL firmada. Si el objeto no está, el lector muestra el aviso «el archivo se perdió» (con `suspense={false}`, sin lanzar).
4. Al subir un PDF o una imagen, el navegador hace el PUT firmado y luego `complete`.
5. En desarrollo, `complete` copia el objeto a `web/.data/s3/<key>` antes de confirmar. Si la copia falla, `complete` responde 500 (`internal_error`), la subida sigue en «subiendo» y el navegador puede volver a confirmarla.
6. `make dev` corre el seed: crea el bucket y sube todo lo que haya en el espejo.
7. La API deja el mensaje del PDF en SQS, como hasta ahora.
8. El worker pide los vectores a OpenRouter, por lotes.
9. Ante un 429, reintenta el lote (`Retry-After` o una espera creciente) y guarda en el error parte de lo que respondió OpenRouter.
10. Si se agotan los reintentos del lote, el mensaje vuelve a la cola con una espera cada vez más larga, hasta 5 intentos.

## Bloque A: marco de la app (PR 1)

1. **Que el navegador no haga scroll** (problema 14, y probable causa del parpadeo):
   - `web/app/app/layout.tsx`: el contenedor pasa a `flex h-dvh` (sin `flex-wrap`), y la barra lateral y `<main>` llevan cada uno `overflow-y-auto`;
   - `web/app/app/d/[id]/reader.tsx`: la sección cambia `h-[calc(100dvh-3rem)]` por `min-h-0 flex-1`;
   - nadie usa `window.scroll*`, así que nada depende del scroll del navegador.
2. **Barra lateral plegable** (problema 1), en `web/app/app/sidebar.tsx`:
   - el botón «Ocultar barra lateral» va en la cabecera, con `aria-expanded` y `aria-controls`. Plegada, queda un riel estrecho con el botón «Mostrar barra lateral»;
   - Ctrl/⌘+\ va en el mismo `useEffect` que Ctrl+K, con el mismo filtro de campos editables;
   - el estado se guarda en `localStorage` (`estudio:barra:plegada`), con el patrón de `agenda.tsx` (`readView` y `chooseView`);
   - en pantallas de menos de 768 px la barra va **encima** del contenido (no lo comprime), empieza plegada y se pliega al navegar. Eso reemplaza al `flex-wrap`;
   - el panel del pomodoro pasa a `fixed`, para que el scroll de `<main>` no lo recorte.
3. **Títulos largos** (problema 8):
   - en `web/app/app/p/[id]/page-view.tsx`, el `<input id="titulo">` pasa a ser un `<textarea rows={1}>` con `resize-none`, que crece con el texto (`style.height = scrollHeight` al montar y en cada cambio);
   - Enter no inserta un salto de línea, y los saltos pegados se cambian por espacios;
   - el `<h1>` del lector cambia `truncate` por `break-words`, y el cuerpo del lector tiene un alto mínimo para que un título largo no lo deje en cero;
   - el título se vuelve a medir cuando cambia su ancho (`ResizeObserver`);
   - la barra lateral sigue truncando, pero con `title` para ver el título completo.
4. **Páginas de error** (problema 9, como red de seguridad):
   - `web/app/app/error.tsx` (cliente, con Reintentar y un enlace a Hoy) y `web/app/not-found.tsx` en la raíz, porque en Next 16 solo el `not-found` de la raíz atiende las direcciones que no existen;
   - `web/app/error.tsx` en la raíz reexporta la misma página: un `error.tsx` no cubre el layout de su segmento, y así también se atrapan los fallos del layout de `/app` (la sesión);
   - antes de escribirlas, leer en `web/node_modules/next/dist/docs/` la firma de `error.tsx` en Next 16.

## Bloque B: lector PDF (PR 2)

Archivos: `web/app/app/d/[id]/pdf-view.tsx`, `reader.tsx` y `menus.tsx`.

1. **La causa del parpadeo:** `suspense={false}` en `<Document>` y `<Page>` (ver Contexto). Además, `setBoxWidth` ignora los cambios de menos de 1 px.
2. **No volver a dibujar lo ya dibujado** (problemas 5 y 7):
   - histéresis: el `IntersectionObserver` actual (150 %) decide cuándo una página entra en `near`, y uno nuevo de `"400% 0px"` decide cuándo sale;
   - las páginas que entran se apuntan en un ref y pasan a `near` como mucho cada ~150 ms, solo las que siguen cerca. Al arrastrar el scroll rápido, las páginas por las que se pasa no se llegan a montar.
3. **Página anterior y siguiente** (problema 3):
   - botones «‹» y «›» en la barra (`aria-label` «Página anterior» y «Página siguiente»), que usan el `go({ page })` que ya existe;
   - ← y → en `window` mientras el lector está montado, salvo si se escribe en un campo editable o hay un menú abierto.
4. **Ir a una página** (problema 4):
   - «Página N / M» pasa a ser un `<input type="number" min=1 max=M>` con su etiqueta;
   - Enter llama a `go({ page })`, y al perder el foco vuelve a la página actual.
5. **Sepia y oscuro** (problema 6):
   - un selector Claro, Sepia u Oscuro en la barra, guardado en `localStorage` (`estudio:lector:tema`);
   - se aplica con la prop `pageColors` de `<Page>` (la de pdf.js, sin filtros propios). Sepia: fondo `#f4ecd8` y texto `#5b4636`. Oscuro: fondo `#1f1f1f` y texto `#d6d6d6`;
   - el `bg-white` del contenedor de cada página sigue el tema;
   - en modo oscuro, los subrayados cambian `mix-blend-multiply` por opacidad, porque multiply sobre fondo oscuro no se ve.
6. **El menú de selección se sale por el borde** (problema 13):
   - un `useLayoutEffect` sobre `menu` mide el menú (con un ref en su contenedor) y lo encaja dentro del área visible del visor, con `scrollLeft` y `clientWidth`;
   - si no cabe debajo, se abre encima de la selección.
7. **El archivo no se encuentra** (problema 9):
   - `suspense={false}` en `<Document>` y en `<Page>`;
   - el aviso dice «No se pudo abrir el PDF. Si el archivo se perdió, súbelo otra vez», con enlaces a Documentos y al visor del navegador.
8. **Parpadeo al guardar una nota o cerrar con ✕** (problema 12): debería desaparecer con los pasos 1 y 2. Se comprueba aparte en la verificación.
9. **Pruebas:**
   - en `pdf-view.test.tsx` y `reader.test.tsx`: las flechas, Enter en el campo de página y el tema guardado;
   - un fallo de carga muestra el aviso sin lanzar.

## Bloque C: entorno local y worker (PR 3)

1. **Espejo local de S3** (problema 2):
   - **activación:** el `Makefile` define `export S3_LOCAL_MIRROR ?= $(CURDIR)/web/.data/s3` después de `include .env`. Así `make dev`, `make seed` y `make worker` lo tienen sin tocar `.env`, y se puede cambiar o vaciar desde ahí. En producción no hay `Makefile` y la variable no existe, de modo que el espejo queda apagado. También se documenta en `.env.example`;
   - `web/lib/storage.ts` gana `espejar(key)`: si `S3_LOCAL_MIRROR` existe, hace `GetObject` y escribe el objeto en `<dir>/<key>` (en un archivo temporal que luego se renombra, para no dejar copias a medias). **No se traga los errores:** si falla, lanza `ApiErr(500, "internal_error", …)` (00.2 no tiene un código para esto y no se añade uno solo para desarrollo). Junto a cada archivo guarda su `Content-Type` (`<key>.content-type`), porque las claves de las imágenes no tienen extensión;
   - `complete()` de `web/lib/documents.ts` y `web/lib/images.ts` llama a `espejar` **después de validar lo subido y antes** de cambiar el estado y de encolar. Si el espejo falla, la transacción se deshace y el documento sigue en `uploading`. El navegador puede repetir `complete`: no es una segunda confirmación, porque la primera nunca se hizo. La regla de 409 para un documento ya confirmado no cambia;
   - **recuperación sin confirmar otra vez:** `make espejo` (con `web/scripts/espejo.mts`) baja del bucket todos los objetos que falten en el espejo. Sirve para lo subido antes de activar el espejo, o si se borró algo de `.data/`, siempre que el emulador no se haya reiniciado;
   - `web/scripts/seed.mts`: con la variable definida, después de crear el bucket sube con `PutObject` lo que haya en el directorio **y falte en el bucket** (si el emulador siguió en marcha, lo suyo es lo vigente y no se pisa);
   - `espejar` recibe el `ETag` del `HeadObject` que validó la subida (`IfMatch`): si el objeto cambió, falla en vez de copiar otros bytes. El tipo se escribe antes que el archivo, los dos con temporal y renombrado, y `make espejo` repara una copia a la que le falte cualquiera de los dos;
   - en Documentos, una subida que quedó en «Subiendo» tiene «Confirmar subida», que repite `complete` con el mismo id;
   - el worker no arranca si la cola manda a la DLQ antes de `MAX_INTENTOS` recepciones (pide `make seed`);
   - `web/.data/` va a `.gitignore`;
   - shortcut: los borrados no se quitan del espejo; si algún día molesta, se limpia con un script;
   - los PDF que ya se perdieron no se recuperan: hay que volver a subirlos.
2. **429 de OpenRouter** (problema 10):
   - `worker/src/worker/embed.py`: el error lleva los primeros 200 bytes del cuerpo del 429, para saber si el límite es de la cuenta o del proveedor de bge-m3;
   - `worker/src/worker/__init__.py` y `proceso.py`: la vuelta a la cola espera 30 s, 2 min y luego 5 min, en lugar de 30 s fijos;
   - `MAX_INTENTOS` pasa de 3 a 5, y el `maxReceiveCount` de la DLQ en `seed.mts` toma el mismo valor. La política va con `SetQueueAttributes`, porque `CreateQueue` con otros atributos falla en una cola que ya existe;
   - la espera sale de `ApproximateReceiveCount` del mensaje;
   - `make test` corre con `S3_LOCAL_MIRROR=` vacío, para no llenar el espejo de desarrollo con archivos de prueba;
   - la espera total de un lote nunca supera los 300 s de visibilidad del mensaje;
   - una prueba en `worker/tests` para la espera escalonada.

## Verificación

- `make test` (vitest y pytest), más `pnpm lint` y `pnpm tsc` en `web/`.
- A mano, con `make dev` y `make worker`:
  - **A:**
    - el navegador no hace scroll más allá del lector;
    - la barra se pliega con el botón y con Ctrl+\, y sigue plegada al recargar;
    - un título de 200 caracteres se ve entero;
    - una ruta inválida (`/app/no-existe`) muestra la página «no encontrada» de la app, y un fallo forzado en una vista muestra la de error con Reintentar;
    - `/app/d/<uuid inexistente>` muestra el aviso del lector, no una página de error (se comprueba otra vez en el bloque B).
  - **B:**
    - con un PDF de más de 100 páginas: ← y →, los botones, escribir 50 + Enter y arrastrar el scroll rápido. Con «Paint flashing», las páginas ya dibujadas no parpadean;
    - guardar una nota y cerrar con ✕ no hacen parpadear;
    - sepia y oscuro se ven bien, también en un PDF escaneado;
    - una palabra en el borde derecho y en el borde inferior: el menú se ve entero.
  - **C:**
    - subir un PDF con `make dev` y comprobar que aparece en `web/.data/s3/<key>`;
    - hacer `make down` y luego `make dev`: el PDF se sigue abriendo;
    - con el directorio del espejo sin permisos de escritura, la subida falla con 500 y queda en «subiendo». Al devolver los permisos y confirmar otra vez, se procesa;
    - borrar un archivo del espejo con el emulador en marcha y correr `make espejo`: el archivo vuelve;
    - quitar el archivo del espejo y reiniciar el emulador: el lector muestra el aviso.
