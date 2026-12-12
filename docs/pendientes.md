# Pendientes técnicos

Cosas conocidas que no bloquean, pero que hay que resolver más adelante. Al cerrar una, bórrala de aquí y menciona el commit.

## 1. Imágenes subidas que nunca se confirman (anotado el 30 nov. 2026)

**Qué pasa:** la URL firmada de subida (`web/lib/storage.ts`, `urlSubida`) no fija el `Content-Type` ni el tamaño. El control se hace después, en `complete()` (`web/lib/images.ts`): si el tipo o el tamaño no coinciden con lo declarado, rechaza y borra el archivo de S3. Pero si el cliente sube y **nunca llama a `complete`**, el archivo queda en S3 para siempre: puede tener otro tipo o ser enorme.

**Por qué no se firmó el tipo:** el test [R1-1] de `web/db/test/review.test.ts` exige que la subida con otro tipo llegue a `complete`. Si se firma el `Content-Type`, S3 rechaza esa subida antes de que llegue ahí.

**Qué hacer:**
- Un trabajo periódico (Vercel Schedules o EventBridge, o el worker) que borre de S3 los objetos `images/*` cuya fila en `images` siga con `uploaded = false` después de 24 h, y también esa fila. Es lo que prevé la página 03 de Notion: «si la app no confirma la subida en 24 horas, un trabajo limpia el archivo huérfano».
- Además, firmar el `Content-Type` (y, si se puede, un límite de tamaño) en la URL de subida, y ajustar el test [R1-1] para que espere que S3 rechace el PUT.

## 2. El candado del árbol de páginas y de los enlaces es por usuario (anotado el 30 nov. 2026; ampliado en la fase 5)

**Qué pasa:** todos toman `pg_advisory_xact_lock(hashtext('pages:<user_id>'))` (`lockUser` en `web/lib/db.ts`):
- Para evitar ciclos y páginas huérfanas: `create`, `move` y `remove` de páginas y `remove` de materias.
- Desde el PR de arreglos de la fase 5, también lo que escribe enlaces y las papeleras: el PATCH de una página con contenido (rehace sus enlaces), `POST /links`, crear una nota y mandar a la papelera una nota, un subrayado o un documento. Antes cada uno bloqueaba filas en su propio orden y podían bloquearse entre sí (deadlock y 500), o dejar un enlace vivo a algo que se estaba borrando.

Así, todos los cambios al árbol y a los enlaces de un mismo usuario se hacen uno tras otro, incluso entre materias distintas.

**Por qué está bien por ahora:** con un solo usuario y pocas operaciones simultáneas no se nota.

**Cuándo revisarlo:** si llegan la colaboración entre usuarios, la sincronización desde varios dispositivos con muchas operaciones, o si aparecen esperas en los logs de Postgres.

**Qué hacer entonces:**
- Bajar el candado a la materia (`pages:<subject_id>`). Hay que cuidar el `move` entre materias: tomar los dos candados en orden fijo para no bloquearse.
- O, en su lugar, impedir los ciclos con un trigger en la base y bloquear con `SELECT … FOR UPDATE` solo las filas involucradas.
- Mantener los tests de concurrencia de `review.test.ts` ([R1-3], [R2-3]) como garantía.

## 3. El aviso de error de la agenda es genérico (anotado el 1 dic. 2026)

**Qué pasa:** cuando un guardado falla por validación, la agenda (`web/app/app/agenda/agenda.tsx`, el `<p role="alert">`) muestra solo «Datos inválidos.», el `message` genérico de `invalid()` en `web/lib/http.ts`. El detalle llega en la respuesta (`details.fields`, p. ej. `pages_read: "no puede pasar de total_pages"`), pero la interfaz no lo muestra, así que el usuario no sabe qué corregir.

**Qué hacer:** que el aviso muestre los mensajes de `details.fields` (el `ApiRequestError` de `web/lib/api-client.ts` ya los trae en `details`), con el nombre del campo en lenguaje normal («Páginas leídas no puede pasar de las páginas totales»). Conviene hacerlo en un solo lugar para que lo usen también el pomodoro y el editor de páginas.

## 4. La zona horaria del cupo semanal puede cambiar si Redis se cae (anotado el 4 dic. 2026, CodeRabbit en el PR #2)

**Qué pasa:** la zona que fija el reinicio semanal se guarda en Redis (`rl:<user_id>:tz`, `web/lib/quota.ts`) sin copia en Postgres. Si Redis se cae, el respaldo en memoria usa la zona de la primera pregunta que vio ese proceso. Si Redis vuelve sin sus datos (no tiene persistencia), la próxima pregunta fija una zona nueva. En los dos casos el reinicio puede moverse y el conteo de la semana empieza de nuevo.

**Por qué está bien por ahora:** pasa poco (solo cuando Redis cae o pierde datos) y el efecto es un reinicio movido unas horas, no un salto del límite.

**Qué hacer:** guardar la zona del cupo en Postgres (p. ej. una columna en el usuario, que se fija con la primera pregunta) y que Redis y el respaldo en memoria la lean de ahí.

## 5. Una entrega doble de SQS puede dejar en error un documento bien procesado (anotado el 4 dic. 2026, CodeRabbit en el PR #2)

**Qué pasa:** si dos workers reciben el mismo mensaje, el segundo puede fallar después de que el primero dejó el documento listo y marcarlo como error. Desde el PR #2, `_error()` (`worker/src/worker/proceso.py`) solo cambia documentos que siguen en `processing`, y la escritura final bloquea la fila con `FOR UPDATE`. CodeRabbit dice que aún queda un camino; falta reproducirlo.

**Por qué está bien por ahora:** con un solo worker que recibe un mensaje a la vez, la entrega doble casi no ocurre.

**Qué hacer:** reproducirlo con dos workers sobre el mismo mensaje (prueba con dos hilos, como en `worker/tests/test_review.py`). Luego hacer que cada intento solo pueda cerrar el documento que él mismo marcó, por ejemplo comparando `attempts` en el `update` final y en `_error()`.

## 6. El lector necesita CORS de lectura en el bucket de producción (anotado el 4 dic. 2026, CodeRabbit en el PR #5)

**Qué pasa:** `/api/v1/documents/{id}/file` redirige al enlace firmado de S3 y el lector (pdf.js) lo descarga con `fetch` desde el navegador. Con S3 real eso es otro origen: si el bucket no permite `GET` desde el dominio de la app, el lector muestra «No se pudo abrir el PDF.». El seed solo configura CORS para `localhost:3000` en el emulador.

**Mientras tanto:** el lector ofrece «Abrir el PDF en el navegador», que navega directo al archivo y no depende de CORS.

**Qué hacer al desplegar:** configurar el CORS del bucket con `GET` (y `PUT` para la subida) desde el origen de la app, y comprobar que el lector abre un PDF antes de darlo por listo.

## 7. Volver a una versión sin menciones rompe las páginas que las tienen (anotado el 4 dic. 2026, CodeRabbit en el PR #6)

**Qué pasa:** desde la fase 5 el contenido de una página puede tener inline content `mention`. Una versión anterior del editor no registra ese tipo: si se vuelve a desplegar, BlockNote recibe un nodo que no conoce.

**Qué hacer si hay que volver atrás:** desplegar una versión que siga registrando `mention` (aunque sea solo para mostrarla como texto), o convertir antes las menciones a texto en la base. No volver atrás solo la aplicación.

## 8. La búsqueda no usa los índices GIN en páginas, notas y subrayados (anotado el 5 dic. 2026, revisión de la fase 5b)

**Qué pasa:** `lib/search.ts` compara cada fila con `search @@ q`, o, si su idioma es `simple`, además con `to_tsvector('spanish' | 'english', texto)` calculado al vuelo. Esa segunda rama no tiene índice, así que Postgres recorre las tablas enteras (de todos los usuarios: `notes` y `highlights` no tienen índice por `user_id`) y RLS filtra fila a fila. `simple` no son solo las notas cortas: `franc` lo da a todo lo que no reconoce como español o inglés.

**Por qué está así:** con un usuario y pocos datos responde al instante, y la alternativa pide una migración.

**Qué hacer cuando crezca:** índices de expresión parciales `gin ((to_tsvector('spanish', x) || to_tsvector('english', x))) WHERE language = 'simple'` (escribiendo la condición con la misma expresión para que haya BitmapOr), o partir cada rama en una consulta indexada más otra solo para `simple`, e índices `(user_id) WHERE deleted_at IS NULL` en `notes` y `highlights`. Medir antes con `EXPLAIN ANALYZE` y datos reales.

**Aceptado:** la consulta une los diccionarios con O, así que una palabra que es vacía en un idioma y no en otro («de» en inglés) no exige coincidir.

## 9. Abrir otra vez el mismo resultado de un PDF no salta a su página (anotado el 5 dic. 2026, revisión de la fase 5b)

**Qué pasa:** el lector salta solo cuando cambia la URL (así, al volver desde la caché de Next no pierde dónde ibas). Si abres «Libro, p. 12» desde la búsqueda, avanzas a la 30, vuelves y pulsas otra vez «p. 12», el lector sale de la caché con la misma URL y se queda en la 30.

**Resuelto en parte (12 dic. 2026):** con Buscar como ventana, elegir un resultado del PDF que está abierto debajo siempre salta a su página, aunque la URL no cambie. Sigue pasando si el lector sale de la caché desde otra pantalla, o al pulsar otra vez la misma cita del asistente.

**Qué hacer:** distinguir «atrás» de un clic nuevo, por ejemplo reflejando la página actual en la URL (`?page=` con `history.replaceState` al desplazarse, sin disparar el salto), de modo que un clic a otra página siempre cambie la URL.

## 10. `highlight_id` no se guarda en `assistant_messages` (anotado el 5 dic. 2026, revisión de la fase 6)

**Qué pasa:** la idempotencia de `POST /assistant/ask` compara el alcance y la pregunta, pero no el subrayado adjunto. Repetir el mismo id con otro `highlight_id` devuelve la respuesta anterior en vez de dar `id_conflict`.

**Qué hacer:** agregar una columna `highlight_id` (nullable) a `assistant_messages`, guardarla al reservar y compararla en la repetición.

## 11. Comandos con IA: cupo gastado dos veces o sin devolver (anotado el 5 dic. 2026, revisión de la fase 6)

**Qué pasa:** dos `POST /ai/commands` simultáneos con el mismo id pasan los dos antes de que exista la caché, así que llaman al modelo y gastan cupo dos veces. Además, si el comando falla (503), el cupo no se devuelve.

**Qué hacer:** reservar el id en Redis con `SET NX` antes de consumir el cupo (y que el segundo pedido espere o dé 409), y devolver el cupo cuando el comando termina en error.

## 12. Comando `/plan` sin fase (anotado el 6 dic. 2026, CodeRabbit en el PR #16)

**Qué pasa:** `plan-fase6.md` dejó `/plan` (plan de estudio escrito por el modelo) para la fase 7, pero la fase 7 no lo incluye: la página Hoy ya dice qué estudiar cada día con datos y sin gastar cupo.

**Qué hacer:** usar Hoy un tiempo. Si hace falta un plan de varios días (por ejemplo, hasta un examen), agregar `/plan` como otro comando de `POST /ai/commands` que reciba los exámenes cercanos y los temas débiles de `lib/today.ts` como contenido citado.

## 13. Servidor MCP remoto con OAuth (anotado el 6 dic. 2026, plan de la fase 8)

**Qué pasa:** la fase 8 hace el servidor MCP local, por stdio y para un solo usuario (`MCP_USER_EMAIL`). La página 08 de Notion pide, para muchos usuarios, un servidor remoto en `/mcp` por HTTP, donde cada estudiante autorice el acceso con OAuth y pueda revocarlo.

**Qué hacer:** al desplegar la app, agregar `@better-auth/oauth-provider` (en Better Auth 1.7 el proveedor OAuth para MCP es un paquete aparte, con sus propias tablas), montar el transporte HTTP del SDK en `app/mcp/route.ts` con las mismas herramientas de `web/mcp/`, y pasar las llamadas MCP por el mismo limitador que el resto de la API.

## 14. La cuenta de evals se identifica solo por su correo (anotado el 6 dic. 2026, CodeRabbit en el PR #21)

**Qué pasa:** `make evals` usa la cuenta `evals@estudio.local` y reutiliza sus documentos si ya existe. En local no importa, pero en una base con registro abierto alguien podría crear esa cuenta antes y controlar los PDF que miden los modelos. Desde la fase 8 ese veredicto decide qué modelos pueden elegir todos los usuarios.

**Qué hacer:** al desplegar, crear la cuenta de evals antes de abrir el registro (o reservar su correo en Better Auth) y que los scripts comprueben el hash de cada PDF de la cuenta antes de reutilizarlo.

## 15. `make dev` no arranca el worker (anotado el 7 dic. 2026, uso diario)

**Qué pasa:** `make dev` levanta Postgres, Redis, el AWS Emulator y Next.js, pero no el worker de Python (`make worker`). Un PDF subido deja su mensaje en SQS y se queda en «Procesando» sin que nadie lo procese, y la interfaz no dice nada.

**Qué hacer:** que `make dev` arranque también el worker en paralelo con `pnpm dev` (y que los dos se detengan juntos con Ctrl+C), o al menos que imprima un aviso de que hay que correr `make worker` en otra terminal.

## 16. Documentos consulta cada 3 s para siempre si el worker no responde (anotado el 7 dic. 2026, uso diario)

**Qué pasa:** `web/app/app/documentos/documentos.tsx` consulta `GET /subjects/{id}/documents` cada 3 s mientras algún documento siga en `uploading` o `processing`, como pide 00.2. Si el worker está caído, el documento nunca sale de ese estado y la página consulta indefinidamente sin avisar.

**Qué hacer:** si un documento lleva más de N minutos en `processing` (según su `updated_at`), dejar de consultar o espaciar las consultas, y mostrar un aviso del tipo «está tardando más de lo normal» con el botón Reintentar.

## 17. Antes de producción: SES y Google para la cuenta (anotado el 11 dic. 2026, plan de la cuenta)

**Qué pasa:** `docs/plan-auth.md` y `docs/auth-adversarial.md` dejan listos para desarrollo los correos de la cuenta (crear la cuenta y recuperar la contraseña, por SES) y la entrada con Google: SES va al AWS Emulator y el cliente OAuth de Google está en modo prueba, con `http://localhost:3000` como origen y `http://localhost:3000/api/auth/callback/google` como redirección. En producción, sin estos pasos, los correos no llegan y Google rechaza la entrada.

**Qué hacer al desplegar:**
- **SES:**
  - verificar el dominio del remitente (`SES_FROM`), con DKIM;
  - pedir a AWS la salida del modo de prueba de SES, en el que solo se puede escribir a direcciones verificadas.
- **Google Cloud Console:**
  - añadir al cliente OAuth el origen `https://<dominio>` y la URI `https://<dominio>/api/auth/callback/google`, o crear un cliente aparte para producción;
  - en «Público», pulsar «Publicar app». Mientras esté en modo prueba, solo entran los usuarios de prueba. Con los permisos básicos (`openid`, `email`, `profile`) no hace falta la revisión de Google; si se añade un logo, sí la verificación de marca, que tarda días;
  - poner `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `BETTER_AUTH_URL` de producción en los secretos del despliegue.
- **Proxy de la plataforma:** poner en `AUTH_TRUSTED_PROXIES` los rangos de IP del proxy (Railway u otro). Sin ellos, el límite por IP de Better Auth lo puede saltar cualquiera cambiando `X-Forwarded-For`. Los cupos por cuenta y por dirección siguen funcionando, porque no dependen de la IP (`docs/auth-adversarial.md`, F2).
