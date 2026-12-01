# Pendientes técnicos

Cosas conocidas que no bloquean, pero que hay que resolver más adelante. Al cerrar una, bórrala de aquí y menciona el commit.

## 1. Imágenes subidas que nunca se confirman (anotado el 30 nov. 2026)

**Qué pasa:** la URL firmada de subida (`web/lib/storage.ts`, `urlSubida`) no fija el `Content-Type` ni el tamaño. El control se hace después, en `complete()` (`web/lib/images.ts`): si el tipo o el tamaño no coinciden con lo declarado, rechaza y borra el archivo de S3. Pero si el cliente sube y **nunca llama a `complete`**, el archivo queda en S3 para siempre: puede tener otro tipo o ser enorme.

**Por qué no se firmó el tipo:** el test [R1-1] de `web/db/test/review.test.ts` exige que la subida con otro tipo llegue a `complete`. Si se firma el `Content-Type`, S3 rechaza esa subida antes de que llegue ahí.

**Qué hacer:**
- Un trabajo periódico (Vercel Schedules o EventBridge, o el worker) que borre de S3 los objetos `images/*` cuya fila en `images` siga con `uploaded = false` después de 24 h, y también esa fila. Es lo que prevé la página 03 de Notion: «si la app no confirma la subida en 24 horas, un trabajo limpia el archivo huérfano».
- Además, firmar el `Content-Type` (y, si se puede, un límite de tamaño) en la URL de subida, y ajustar el test [R1-1] para que espere que S3 rechace el PUT.

## 2. El candado del árbol de páginas es por usuario (anotado el 30 nov. 2026)

**Qué pasa:** para evitar ciclos y páginas huérfanas, `create`, `move` y `remove` de páginas y `remove` de materias toman `pg_advisory_xact_lock(hashtext('pages:<user_id>'))` (`web/lib/pages.ts`, `lockTree`; `web/lib/subjects.ts`, `remove`). Así, todos los cambios al árbol de un mismo usuario se hacen uno tras otro, incluso entre materias distintas.

**Por qué está bien por ahora:** con un solo usuario y pocas operaciones simultáneas no se nota.

**Cuándo revisarlo:** si llegan la colaboración entre usuarios, la sincronización desde varios dispositivos con muchas operaciones, o si aparecen esperas en los logs de Postgres.

**Qué hacer entonces:**
- Bajar el candado a la materia (`pages:<subject_id>`). Hay que cuidar el `move` entre materias: tomar los dos candados en orden fijo para no bloquearse.
- O, en su lugar, impedir los ciclos con un trigger en la base y bloquear con `SELECT … FOR UPDATE` solo las filas involucradas.
- Mantener los tests de concurrencia de `review.test.ts` ([R1-3], [R2-3]) como garantía.
