# Plan de mejoras 2: progreso al subir, Buscar como ventana y clave propia de OpenRouter

## Contexto

`docs/mejoras.md` tiene cuatro mejoras anotadas el 12 dic. 2026. Este plan cubre tres, con un PR cada una:
- **A:** barra de progreso al subir un PDF.
- **B:** Buscar como en el lienzo «Mesa de estudio».
- **C:** cada usuario usa su propia clave de OpenRouter.

El logo y el nombre de la app quedan fuera: se harán después.

**Por qué:** el repositorio es público y el registro está abierto. Hoy cualquier cuenta gasta los créditos de la clave del `.env`.

**Cómo funciona hoy:**
- **Clave:** la usan dos sitios. `web/lib/ai.ts` (asistente, comandos, MCP y juez de las evals) y `worker/src/worker/embed.py`, que calcula los vectores de cada PDF.
- **PDF:** solo se puede subrayar y buscar cuando está en `ready`, y llega ahí después de calcular **todos** los vectores. Si falla un lote, se vuelven a pagar los anteriores en el siguiente intento.
- **Buscar:** es una pantalla (`/app/buscar`). El plan del diseño dejó la ventana para después.
- **Subida:** `uploadDocument` usa `fetch`, que no informa del avance. El botón solo dice «Subiendo…».

**Decisiones del estudiante (12 dic. 2026):**
1. Sin clave propia no hay IA: ni asistente, ni comandos, ni vectores. No hay prueba gratis. El dueño de la app también pone la suya en Perfil.
2. Un PDF sin clave se prepara igual, sin vectores: se lee, se subraya y sale en Buscar. Los vectores se calculan solos al guardar la clave.

## Criterios de aceptación

1. Al subir un PDF se ve una barra con el porcentaje real. Después se ve el avance de la preparación, también con porcentaje.
2. Si la subida falla, la barra desaparece y el aviso dice qué pasó.
3. Ctrl/⌘+K o «Buscar» abren una ventana sobre la pantalla actual, en claro y en oscuro, como en el lienzo. Esc la cierra y devuelve el foco a donde estaba.
4. En la ventana, ↑ y ↓ mueven la selección, Enter abre el resultado y Ctrl/⌘+Enter lleva la pregunta al asistente **sin enviarla**.
5. «Atrás» desde un resultado vuelve a abrir la ventana con la misma búsqueda. Los enlaces viejos a `/app/buscar?q=…` siguen funcionando.
6. Ninguna llamada hecha por un usuario usa la clave del `.env`, ni en la web ni en el worker. Esa clave queda solo para las evals.
7. La clave se guarda cifrada. No vuelve al navegador ni sale en los registros: solo se ven sus 4 últimos caracteres.
8. Sin clave, un PDF nuevo queda «Listo · sin asistente» y se puede leer, subrayar y buscar.
9. Al guardar la clave, los PDF sin vectores se preparan solos y siguen abiertos mientras tanto.
10. Sin clave, con una clave rechazada o sin saldo, el aviso dice qué pasa y lleva a Perfil. No se gasta cupo.

**Fuera de este plan:**
- clave de otros proveedores, o varias claves por usuario;
- mostrar el saldo de OpenRouter;
- búsquedas recientes o sugeridas;
- cancelar una subida en curso;
- los pendientes 15 y 16 (worker en `make dev` y consultas sin fin).

## Enfoques considerados

**PDF sin clave**

| Enfoque | A favor | En contra |
|---|---|---|
| **Prepararlo sin vectores (elegido)** | Sin clave se puede leer, subrayar y buscar | La base admite fragmentos sin vector y el worker pasa a tener dos pasos |
| Dejarlo en espera hasta que haya clave | Menos código | Sin clave solo se abre en el visor del navegador |

**Cómo recibe la clave el worker**

| Enfoque | A favor | En contra |
|---|---|---|
| **Cifrada en la base; el worker la descifra (elegido)** | La base nunca ve el secreto, y se usa siempre la clave vigente | El worker lee una tabla más y suma la dependencia `cryptography` |
| `pgcrypto` | Sin dependencias nuevas | El secreto viaja a Postgres en cada consulta |
| En el mensaje de SQS | El worker no lee más tablas | La clave queda en texto claro en la cola y en la DLQ |

**Buscar**

| Enfoque | A favor | En contra |
|---|---|---|
| **Un `<dialog>` en el marco (elegido)** | El navegador resuelve el foco, Esc y el fondo inactivo | El estado de la búsqueda va en un parámetro de la URL actual |
| Rutas paralelas e interceptadas de Next | Cada búsqueda tiene su ruta | Más archivos y casos raros al recargar, para el mismo resultado |

## Diagrama de alto nivel

```mermaid
flowchart LR
  subgraph Nav["Navegador"]
    Perfil["Perfil:<br/>clave de OpenRouter"]
    Docs["Documentos:<br/>barra de progreso"]
    Busca["Ventana Buscar"]
    Asis["Asistente y comandos"]
  end
  Perfil -->|"1. PUT /ai/key"| API["/api/v1"]
  API -->|"2. comprueba la clave"| OR["OpenRouter"]
  API -->|"3. cifrada"| DB[("Postgres<br/>ai_keys, documents, chunks")]
  Docs -->|"4. PUT firmado con porcentaje"| S3[("S3")]
  Docs -->|"5. complete"| API
  API -->|"6. mensaje"| SQS[("SQS")]
  SQS -->|"7. recibe"| W["Worker"]
  W -->|"8. texto sin vectores: listo"| DB
  W -->|"9. vectores por lote<br/>con la clave del usuario"| OR
  W -->|"10. lote y avance"| DB
  Docs -->|"11. consulta cada 3 s"| API
  Busca -->|"12. GET /search"| API
  Busca -->|"13. lleva la pregunta"| Asis
  Asis -->|"14. pregunta"| API
  API -->|"15. con la clave del usuario"| OR
```

**Paso a paso** (los números son los de las flechas):

1. El estudiante pega su clave en Perfil.
2. La API comprueba con OpenRouter que la clave existe. Si la rechaza, no se guarda.
3. La guarda cifrada y vuelve a poner en la cola los PDF que no tienen vectores.
4. Al subir un PDF, el navegador lo manda directo a S3 y muestra el porcentaje.
5. Luego confirma la subida.
6. La API deja el mensaje en la cola.
7. El worker lo recibe.
8. Extrae el texto y guarda los fragmentos sin vector. El PDF ya está listo para leer, subrayar y buscar.
9. Si el usuario tiene clave, pide los vectores por lotes. Si no la tiene, termina ahí.
10. Guarda cada lote en cuanto llega, con el avance. Un reintento sigue desde el primer lote que falte.
11. Documentos consulta cada 3 s mientras haya algo en curso, como ahora, y pinta el avance.
12. La ventana Buscar usa la misma búsqueda de siempre, que no necesita vectores ni clave.
13. «Preguntar al asistente» abre el panel con la pregunta escrita.
14. El estudiante la envía.
15. La API llama a OpenRouter con la clave de ese usuario.

## Bloque A: barra de progreso (PR 1)

1. **Subida** (`web/lib/api-client.ts`):
   - `uploadDocument(file, subjectId, onProgress?)` hace el `PUT` con `XMLHttpRequest`, porque `fetch` no informa del avance. Las imágenes siguen con `fetch`;
   - un corte de red da «Sin conexión…», y una respuesta de error, el mensaje que ya existe.
2. **Avance del worker:**
   - migración `0011_progreso.sql`: `documents.progress smallint NOT NULL DEFAULT 0`, entre 0 y 100;
   - el worker lo actualiza al terminar cada lote de vectores. Vuelve a 0 al confirmar la subida y al reintentar;
   - `Document` gana `progress`. Después de migrar, `make db-pull`.
3. **Documentos** (`documentos.tsx`):
   - en la zona de subida: nombre del archivo, «Preparando…» mientras se calcula la huella, la barra con su porcentaje y «Confirmando…» al llegar al 100 %;
   - en la tabla, «Procesando 62 %» con la barra de 4 px del lienzo. Con 0 dice «Leyendo el PDF…», sin porcentaje inventado;
   - las barras llevan `role="progressbar"`, `aria-valuenow` y etiqueta.
4. **Pruebas:**
   - la subida informa del avance, y un error la termina con su aviso;
   - la tabla pinta el avance;
   - el worker guarda el avance por lote y no toca el documento de otro usuario.

## Bloque B: Buscar como ventana (PR 2)

Diseño: `MesaBuscar` y `MesaBuscarOscuro`, en la página «Mesa de estudio» del [lienzo](https://claude.ai/artifact/5yZrXu5aronoj1TWTA3jAe#page-mesa).

```
┌──────────────────────────────────────────────┐
│ 🔍 aviso de belarmino      Todas ▾     [Esc] │
├──────────────────────────────────────────────┤
│ En tus PDF                                   │
│ ▌PDF  Galileo y la Inquisición      pág. 12  │  ← seleccionado
│ ▌     …no debía sostener ni defender esa…    │
│ Páginas                                      │
│  ¶   Apuntes del 3 de nov.  Historia moderna │
│ Acciones                                     │
│  ✦   Preguntar al asistente: «aviso…» Ctrl ↵ │
├──────────────────────────────────────────────┤
│ ↑↓ moverse   ↵ abrir   Ctrl ↵ preguntar a IA │
└──────────────────────────────────────────────┘
```

1. **La ventana** (`web/app/app/buscar/buscar.tsx`, montada en `web/app/app/layout.tsx`):
   - un `<dialog>` con `showModal()`, de 640 px de ancho máximo y con scroll propio en los resultados;
   - conserva lo que ya funciona: espera de 300 ms, solo pinta la última búsqueda, «Reintentar», y fragmentos como texto y nunca como HTML;
   - los grupos van en el orden del lienzo: En tus PDF, Páginas, Notas, Subrayados y Acciones. Las páginas muestran su materia a la derecha;
   - el filtro por materia no está en el lienzo, pero ya existe y se conserva, junto al campo.
2. **Teclado:** el campo es un `combobox` con `aria-activedescendant`. El foco no sale del campo y la selección se mueve con ↑ y ↓. Cada resultado sigue siendo un enlace, para poder abrirlo en otra pestaña.
3. **URL:**
   - la búsqueda va en `?buscar=` y `?materia=` de la pantalla actual, con `replaceState` y sin tocar los demás parámetros (el lector usa `?page=`);
   - si la URL trae `buscar`, la ventana se abre sola. Así «atrás» la recupera. Cerrarla quita los dos parámetros;
   - **el lector** (`d/[id]/reader.tsx`) hoy salta de página ante cualquier cambio de la URL, así que escribir en Buscar lo movería. Su efecto pasa a comparar solo `page` y `h`;
   - `/app/buscar?q=…&materia=…` pasa a redirigir a `/app?buscar=…&materia=…`.
   - la ventana se abre con un evento, sin esperar a la URL: Next tardaba hasta 230 ms en reflejarla (medido en desarrollo) y lo tecleado entretanto se perdía;
   - elegir un resultado del PDF abierto debajo salta a su página aunque la URL no cambie (parte del pendiente 9).
4. **Barra lateral** (`sidebar.tsx`): «Buscar» pasa a ser un botón. Ctrl+K sigue sin actuar mientras se escribe en un campo o en el editor, como hoy.
5. **Asistente** (`assistant.tsx`): un evento nuevo, como el de `askAbout`, abre el panel con la pregunta escrita. No se envía sola, porque cuesta dinero.
6. **Movimiento:** entra como los menús del plan del diseño, y respeta «reducir movimiento».
7. **Pruebas:**
   - las de `buscar.test.tsx` se adaptan a la ventana;
   - nuevas: ↑, ↓, Enter y Ctrl+Enter; Esc limpia la URL; `?page=` se conserva y el lector no salta de página; la redirección.

## Bloque C: clave propia de OpenRouter (PR 3)

1. **Base** (`0012_clave_propia.sql`):
   - tabla `ai_keys`: `user_id` como clave primaria, la clave cifrada en `bytea`, los 4 últimos caracteres y `updated_at`. Con RLS forzado, como `ai_settings`;
   - `chunks.embedding` admite nulos;
   - `documents.vectors`: `pending`, `no_key`, `ready` o `error`. Los documentos que hoy están en `ready` pasan a `vectors = 'ready'`: nadie vuelve a pagar nada.
2. **Cifrado** (`web/lib/ai-key.ts` y `worker/src/worker/clave.py`):
   - AES-256-GCM con un nonce nuevo cada vez y el `user_id` como dato autenticado: una clave copiada a otra fila no se puede descifrar;
   - el secreto va en `AI_KEYS_SECRET` (`.env`, se genera con `openssl rand -hex 32`). Sin él, la API no guarda claves y el worker no arranca, con un mensaje claro;
   - si el secreto cambia, las claves guardadas dejan de servir y cada usuario vuelve a poner la suya;
   - una prueba descifra en Python una clave cifrada en Node.
3. **API** (`/api/v1/ai/key`):
   - `GET` devuelve `{ configured, last4 }`;
   - `PUT` la comprueba con `GET https://openrouter.ai/api/v1/key` y la guarda. Con un límite de 10 intentos cada 10 min, usando `consumir()`;
   - `DELETE` la borra. Los PDF ya preparados no cambian;
   - después de guardar, cada PDF en `no_key` o `error` pasa a `pending` y vuelve a la cola. Si la cola falla con alguno, ese queda como estaba, con su botón.
4. **Gateway** (`web/lib/ai.ts`):
   - `llamarIA()` usa la clave del `userId`. Solo sin usuario (el juez de las evals) usa la del `.env`. **Nunca se cae de una a otra**;
   - dos errores nuevos, 409: `ai_key_missing` y `ai_key_rejected`. El segundo cubre la clave inválida (401) y la falta de saldo (402), cada una con su mensaje;
   - el asistente y los comandos comprueban la clave **antes** de gastar cupo;
   - el cupo de 500 preguntas por semana se mantiene: ahora protege a cada usuario de un gasto inesperado.
5. **Worker, en dos pasos:**
   - **texto:** guarda los fragmentos sin vector y deja el documento en `ready`;
   - **vectores:** sin clave, `vectors = 'no_key'`. Con clave, pide los que falten, guarda cada lote con su costo y su avance, y termina en `ready`;
   - un mensaje sobre un documento `ready` con vectores pendientes hace solo el segundo paso;
   - una clave rechazada o sin saldo no se reintenta: queda en `error` con el motivo. Un 429 sigue volviendo a la cola. En los dos casos el PDF se puede seguir leyendo;
   - los mensajes salen con unos segundos de espera (`DelaySeconds`), para que el worker no lea el documento antes de que termine la transacción.
6. **Lecturas:**
   - `web/lib/rag.ts`: la búsqueda por vectores salta los fragmentos que no tienen;
   - `POST /documents/{id}/retry` acepta también un documento listo con los vectores en `error` o `no_key`.
7. **Interfaz:**
   - **Perfil:** sección «Clave de OpenRouter» con un campo de tipo contraseña, los 4 últimos caracteres, Cambiar y Borrar, y un enlace a la página de claves de OpenRouter. Aconseja ponerle un límite de gasto;
   - **Documentos:** «Listo», «Listo · preparando el asistente 62 %», «Listo · sin asistente» (con enlace a Perfil) o «Listo · el asistente falló» (con el motivo y Reintentar). Se consulta cada 3 s también mientras haya vectores pendientes;
   - **asistente y comandos:** los dos errores nuevos se muestran con un enlace a Perfil;
   - **MCP:** `buscar_apuntes` devuelve el mismo mensaje.
8. **Evals:** los scripts guardan la clave del `.env` como la de la cuenta de evals, y esperan a `vectors = 'ready'`. Así no hay ninguna excepción en el gateway ni en el worker.
9. **Documentos del proyecto:**
   - `AGENTS.md`: el worker también lee `ai_keys`, y cada usuario usa su clave;
   - `.env.example`: `AI_KEYS_SECRET`, y `OPENROUTER_API_KEY` como «solo evals»;
   - Notion: los errores y las rutas nuevas en 00.2, y las tablas en 00.1.
10. **Pruebas:**
    - con una clave en el `.env` y un usuario sin clave, no sale ninguna llamada a OpenRouter, ni en la web ni en el worker;
    - la clave no aparece en ninguna respuesta ni en `ai_calls.error`;
    - RLS: un usuario no lee la clave de otro;
    - PDF sin clave → listo, se subraya y sale en Buscar. Al guardar la clave, se completan sus vectores y los fragmentos conservan su id;
    - si falla el tercer lote, el reintento no vuelve a pagar los dos primeros;
    - clave rechazada y sin saldo: aviso correcto y cupo intacto.

## Verificación

- `make test`, y `pnpm lint` y `pnpm tsc` en `web/`, en cada bloque.
- Las migraciones se aplican a la base de desarrollo sin recrearla, para no perder datos.
- A mano, con `make dev` y `make worker`:
  - **A:** subir un PDF grande con la red limitada en DevTools: la barra avanza. Cortar la red a mitad: sale el aviso.
  - **B:** comparar con el lienzo en claro y en oscuro. Buscar desde el lector en la página 40, cerrar y seguir en la 40. Abrir un resultado y volver con «atrás».
  - **C:** con una cuenta nueva sin clave: subir, leer, subrayar y buscar; el asistente pide la clave. Poner la clave: el PDF termina de prepararse y el asistente responde. Con una clave inventada, Perfil la rechaza.
- `make evals` al final del bloque C, porque cambia la búsqueda del asistente. Gasta créditos: se pide permiso antes.

## Riesgos

- **Al desplegar el bloque C, nadie tiene IA hasta poner su clave**, tampoco el dueño.
- **Al desplegar el bloque C (o al revertirlo), primero se detienen todos los workers viejos.** Un worker viejo descarta los mensajes de los PDF ya listos y usa la clave del servidor. Orden: detener workers, migración, web, workers nuevos. Un PDF que pierda su mensaje muestra «Reintentar» a los 30 minutos.
- **El secreto y la base juntos bastan para leer las claves.** El secreto va solo en el entorno, nunca en la base ni en sus copias.
- **Un PDF a medio preparar responde peor:** el asistente solo encuentra por palabras lo que aún no tiene vector. Documentos lo muestra como «preparando».
