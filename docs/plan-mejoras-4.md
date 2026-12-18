<!-- Mejoras del 18 dic. 2026 (docs/mejoras.md). -->
# Plan: IA al seleccionar en páginas, selección de varias páginas del PDF, «Enlazar» sin salto, «Borrar chat» y saltos desde referencias (mejoras del 18 dic. 2026)

## Context

Cinco mejoras nuevas que el usuario encontró usando la app:
1. En las **páginas** (editor BlockNote), las opciones de IA (Resumir, Explicar, Mapa, Flashcards, Quiz) solo están en el menú «/». Las quiere también al **seleccionar texto**.
2. En el **PDF**, al seleccionar del capítulo 2 al 3 de la Retórica (varias páginas) **no sale el menú**. Decisión: **un subrayado por cada página tocada**, y la IA (Explicar, Flashcard, Preguntar) recibe **todo** el texto.
3. **Bug:** seleccionar texto en el PDF → «Enlazar a página» **lleva al inicio del PDF**.
4. En el **asistente**, un botón para **borrar el chat** y empezar de nuevo. Decisión: se **borra de la base** el historial de ese alcance, con confirmación.
5. **Bug:** al hacer clic en una referencia dentro de una página que debería llevar a cierta página del PDF, no salta.

Primer paso al ejecutar: anotarlas en `docs/mejoras.md` (sección «Nuevas mejoras (18 dic. 2026)») y escribir este plan como `docs/plan-mejoras-4.md` (con «Diagrama de alto nivel» y «Paso a paso»). Rama `feat/mejoras-4`, PR; el usuario hace merge.

## Diagrama de alto nivel

```mermaid
flowchart LR
  S[Selección en el editor] -->|1 barra de formato + botones IA| E[editor.tsx]
  E -->|2 onCommand: page + block_ids| C[POST /ai/commands]
  P[Selección en el PDF] -->|3 recorta por página| V[pdf-view.tsx]
  V -->|4 un POST /highlights por página| H[(highlights)]
  V -->|5 Explicar/Flashcard: highlight_ids| C
  V -->|6 Preguntar: highlight_ids| A[POST /assistant/ask]
  L[Enlazar a página] -->|7 foco sin desplazar| SD[side.tsx]
  B[Borrar chat] -->|8 confirm + DELETE /assistant/messages| M[(assistant_messages)]
  R[Referencia en una página] -->|9 /app/go → ?h=| RD[reader.tsx]
  RD -->|10 jump siempre, aunque la URL sea igual| V
```

### Paso a paso
1. Al seleccionar texto en una página aparece la barra de formato de BlockNote con un grupo IA.
2. Cada botón llama a `onCommand` con `block_ids` de los bloques seleccionados: ruta del servidor que ya existe.
3. La selección del PDF se recorta en cada página que toca, no solo en la primera.
4. Se crea un subrayado por página (mismo color); la nota y el enlace van al primero.
5. Explicar/Flashcard mandan todos los ids; el servidor junta sus textos en orden.
6. Preguntar adjunta todos los subrayados.
7. El buscador de «Enlazar» toma el foco con `preventScroll`: el PDF no se mueve.
8. «Borrar chat» confirma y borra los mensajes del alcance actual.
9. Una referencia a un subrayado pasa por `/app/go` y llega al lector con `?h=`.
10. El lector salta al subrayado aunque vuelva de la caché con la misma URL.

## 1. IA en la barra de selección del editor

`web/app/app/p/[id]/editor.tsx`
- `BlockNoteView formattingToolbar={false}` y dentro `<FormattingToolbarController formattingToolbar={() => <BarraConIA … />} />`: la barra de BlockNote (`getFormattingToolbarItems()`) y al final un desplegable «✦ IA» (`FormattingToolbar.Select`). Cinco botones sueltos no cabían en una pantalla de portátil.
- Opciones: Resumir, Explicar, Mapa, Flashcards, Quiz. Cada uno: `ids = editor.getSelection()?.blocks.map(b => b.id)`, `anchor` = último bloque, y `props.onCommand({ command, source: { type: "page", id, block_ids: ids }, anchor })`. Se reutiliza el mismo `ai()`/`startCommand` cambiando solo el origen de los ids.
- Sin cambios en el servidor: `lib/commands.ts` ya acepta `block_ids` y `page-view.tsx:146` ya guarda antes de correr el comando.
- Límite (se dice, no se arregla): la IA recibe los **bloques** que toca la selección, no solo los caracteres seleccionados.

## 2. Selección de varias páginas en el PDF

**Causa probable del menú que no sale** (confirmar antes de arreglar, ver Verificación): al arrastrar por varias páginas, la de inicio queda lejos (FAR) y el observador `sale` la desmonta (`pdf-view.tsx:126-141`); el nodo de inicio queda fuera del DOM, `closest("[data-page]")` da `null` y `onSelectEnd` sale sin menú.

`web/app/app/d/[id]/pdf-view.tsx`
- Mientras haya una selección no vacía dentro del visor (`selectionchange`), `sale` no desmonta páginas (estado `congelado` en las dependencias del efecto; al soltarse, el efecto se rehace y los observadores nuevos descargan lo lejano).
- `onSelectEnd`: página de inicio y de fin; para cada `[data-page]` entre ambas, `clipToPage(range, el)` + `toPosition`. Resultado: `parts: { position, text }[]` (tope 20 páginas; más que eso, aviso y no abre). El menú se ancla a la última parte.
- `fromSelection`: crea un subrayado por parte con `p.onCreate` (en orden) y pasa la lista a la acción. Tipo de `Menu.selection` y de las acciones: `(hs: Highlight[]) => void`.
- `web/lib/highlight-geometry.ts`: `clipToPage` ya sirve por página; sin cambios salvo test nuevo.

`web/app/app/d/[id]/reader.tsx`
- Nota y Enlazar usan `hs[0]`. Explicar/Flashcard: `side.kind === "ai"` guarda `hs`; el panel manda `source: { type: "highlight", id: hs[0].id, highlight_ids: hs.map(id) }` si hay más de uno. Preguntar: `askAbout` con todos.

Servidor
- `web/lib/commands.ts` `parse`/`readSource`: `highlight_ids` opcional (1–20 UUID, solo con `type: "highlight"`); lee cada uno con `aliveHighlight` (ajeno → 404), junta los textos en orden de página; contexto del chunk de la primera página, como hoy.
- `web/lib/assistant.ts`: `highlight_ids` opcional junto a `highlight_id`, mismo patrón; el texto unido va en el mismo bloque citado (datos, no instrucciones).
- `web/lib/api-types.ts`: añadir `highlight_ids?` a `CommandSource` (highlight) y `AskRequest`.
- Contrato 00.2 en Notion: anotar los dos campos (pedir permiso al usuario antes de editar Notion).

## 3. «Enlazar a página» lleva al inicio

**Causa probable:** `side.tsx:176` usa `autoFocus` en el buscador. La tarjeta aún no está colocada por `acomodar` (top 0) y el foco desplaza el visor arriba. Es el mismo problema ya resuelto en `menus.tsx:14-15`.
- Arreglo: quitar `autoFocus`; `ref` + `useEffect(() => ref.current?.focus({ preventScroll: true }), [])`.

## 4. Borrar el chat del asistente

- `web/lib/assistant.ts`: `clearMessages(userId, q)` valida `scope_type`/`scope_id` igual que `messages()` y hace `delete from assistant_messages where scope_type, scope_id` dentro de `withUser` (RLS limita al usuario). Responde `204`; idempotente.
- `web/app/api/v1/assistant/messages/route.ts`: `export const DELETE`, como el `GET` con `handle`.
- `web/lib/api-client.ts`: `clearAssistantMessages(scope)`.
- `web/app/app/assistant.tsx`: botón «Borrar chat» en el encabezado (junto a Cerrar), desactivado si no hay mensajes o `busy`; `confirm("¿Borrar esta conversación? No se puede deshacer.")` y luego vaciar la lista.
- Las respuestas ya no se usan como historial de la pregunta siguiente; `ai_calls` no se toca (`ON DELETE SET NULL` va en sentido contrario).
- Contrato 00.2: anotar `DELETE /assistant/messages`.

## 5. Clic en una referencia de una página no lleva a la página del PDF (bug añadido después)

Camino: chip `@` o referencia → `hrefFor` (`app/app/references.tsx:11`) → `/app/go/highlight/<id>` → redirige a `/app/d/<doc>?h=<id>` → `reader.tsx` salta con `jump`.

Causas confirmadas reproduciendo en el navegador (con el lector ya abierto antes, que vuelve de la caché de Next):
- **Otro subrayado:** al reaparecer, react-pdf vuelve a cargar el documento y sus páginas aún no existen cuando llega el salto; `pdf-view` no encuentra la página y el salto no se reintenta. Arreglo: `loads` en las dependencias del efecto del salto (`pdf-view.tsx`).
- **El mismo subrayado otra vez:** `searchKey === lastKey` y no salta. Arreglo: `/app/go` agrega `t=<marca>` en cada clic y el lector lo cuenta en `searchKey`. Volver con «Atrás» sigue sin mover el PDF (misma URL, mismo `t`).
- Una mención del documento entero abre donde quedó: no lleva página (otra mejora, si hiciera falta).

## Verificación

- Reproducir antes de arreglar 2 y 3 con `playwright-cli` contra `make dev`, con una cuenta local de prueba: Retórica, seleccionar del cap. 2 al 3 → sin menú; seleccionar y «Enlazar a página» → `scrollTop` cae a 0; en una página, clic en una referencia a un subrayado de la Retórica (con el PDF abierto antes y sin abrir) → no salta. Confirmar las causas de arriba.
- Tests (vitest, junto a los que hay):
  - `pdf-view.test.tsx`: selección que cruza 3 páginas → 3 `onCreate` con `page_number` 1..3 y la acción recibe 3 subrayados.
  - `lib/highlight-geometry` test: `clipToPage` en una página del medio toma todo su texto.
  - `lib/commands` test: `highlight_ids` válido junta textos; uno ajeno → 404; con `type: "page"` → 400.
  - Ruta DELETE de mensajes: borra solo el alcance pedido; otro usuario no borra nada.
  - `page-view.test.tsx` o editor: botón IA de la barra llama a `onCommand` con los `block_ids` de la selección.
- `pnpm test`, `pnpm lint`, `pnpm tsc --noEmit` en `web/`.
- A mano en el navegador: los cuatro puntos con la Retórica y una página con texto.
