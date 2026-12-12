# Prueba adversarial de la cuenta (12 dic. 2026)

Dos revisores, A y B, cada uno en un contexto nuevo, buscaron fallos en la cuenta: `docs/plan-auth.md`, bloques B y C. Aquí está el veredicto de cada fallo y cómo se arregló. Cada fallo aceptado tiene un test que fallaba antes del arreglo y que ahora lo protege:
- `web/db/test/auth-adversarial.test.ts` (F1, F2, F3, F4, F7, F8 y F10), desde el lado del atacante, por HTTP;
- `web/app/auth-adversarial.test.ts` (F6).

## Arreglos

- **F1, F8 y F10: crear la cuenta sin contraseña** (lo decidió el estudiante).
  - `/signup` pide nombre y correo. El endpoint `/registro` (plugin de `lib/auth.ts`) crea la cuenta sin contraseña y envía «Elige tu contraseña», que es el enlace de recuperar la contraseña.
  - Al guardar la contraseña con ese enlace, el correo queda verificado (`onPasswordReset`).
  - Si la cuenta ya existe, el mismo correo sirve para cambiar la contraseña, y la respuesta es igual en los dos casos.
  - Por HTTP, `/sign-up/email` responde 404. Solo lo usan el servidor, las pruebas y los scripts.
  - Desaparecen el correo «Confirma tu correo» y `emailVerification`.
- **F2: cupo por cuenta para entrar.** Son 5 intentos cada 10 minutos por correo, sea cual sea la IP (`hooks.before`).
  - shortcut: quien sepa tu correo puede bloquear tu entrada con contraseña durante 10 minutos. Google y «¿Olvidaste tu contraseña?» siguen funcionando. Si molesta, contar solo los intentos fallidos.
- **F3: el cupo por dirección se cuenta antes de saber si la cuenta existe, y responde 429.** Son 3 correos cada 10 minutos por dirección, compartidos por `/registro` y `/request-password-reset`.
  - El 429 no delata nada, porque cuenta igual exista o no la cuenta.
  - Quien recibe el 429 sabe que tiene que esperar: no le decimos «te enviamos un enlace» si no se envió.
  - **El test cambió de lo que pedía:** el test rojo pedía que la víctima recibiera su enlace aunque otro hubiera gastado el cupo. No se puede pedir eso sin quitar el tope que protege de los envíos masivos. Ahora pide un 429 honesto.
- **Revisión del PR #40:**
  - Los cupos solo cobran lo que llega por HTTP. Antes, `/registro` cobraba dos veces, porque llama a `requestPasswordReset` por dentro. Ahora el alta y dos reenvíos salen, y el cuarto recibe 429.
  - `/verify-email` responde 404: el correo solo se verifica al elegir la contraseña.
- **F4:** el nombre va de 1 a 80 caracteres, y el correo se valida en `/registro`.
- **F5:** pruebas nuevas:
  - el límite por HTTP;
  - el contador en memoria con Redis caído (`lib/auth-limite.test.ts`);
  - la migración 0010;
  - `correo.ts` de verdad (`lib/correo.test.ts`).
  - Además, las comparaciones de respuestas con y sin cuenta, y `correosEnviados()` en lugar de esperas fijas.
- **F6:** el `proxy` conserva `?error=` al mandar a `/login`. `errorDeEntrada()` distingue los errores de Google (en minúsculas) de los del enlace (en mayúsculas).
- **F7:** sin `SES_FROM` en producción, `lib/correo.ts` no carga. Durante `next build` no se comprueba.
- **F9:** `/signup` usa `connection()` y `/login` lee el entorno dentro de su `<Suspense>`, así que el botón de Google se decide al arrancar.
- **F11:** `db/schema.ts` tiene el índice único.

## Aceptados

### F1 · Secuestro previo por el enlace de verificación
- **Lo encontraron:** A (fallo 2) y B (fallo 1).
- **Gravedad:** alta.
- **Cómo se reprodujo:** con un test contra Better Auth y la base.
- **Qué pasa:**
  1. Alguien se registra con el correo de otra persona y una contraseña que él elige.
  2. El enlace de verificación le llega al dueño real del correo.
  3. Si el dueño real abre ese enlace, verifica la cuenta del atacante y entra en ella. Puede abrirlo desde «Revisa tu correo» → «Reenviar», o porque se lo pide el aviso de `account_not_linked` («abre el que ya te enviamos»).
  4. La contraseña del atacante sigue valiendo, y si luego el dueño entra con Google, se une a esa misma cuenta.
- **Por qué no lo cubre el plan:** el plan da por evitado el secuestro previo con `requireLocalEmailVerified`, pero eso solo cubre la unión con Google, no este camino.

### F2 · El límite por IP se salta con `X-Forwarded-For`
- **Lo encontraron:** A (fallo 1) y B (fallo 2).
- **Gravedad:** alta.
- **Cómo se reprodujo:** con `curl` contra `make dev` (8 intentos con IP distinta: 8 veces 401; con la misma IP, 429 desde el cuarto) y con un test que pasa por `auth.handler`.
- **Por qué:**
  - Si `AUTH_TRUSTED_PROXIES` está vacía, Better Auth acepta un `X-Forwarded-For` de una sola IP aunque lo mande el cliente.
  - Next solo pone esa cabecera si falta (`??=`), así que no pisa la del cliente.
- **Consecuencia:** se pueden probar contraseñas sin límite contra una cuenta.
- **Además:** el comentario de `lib/auth.ts` lo presenta como seguro y remite a un punto de `pendientes.md` que no está en el repositorio.

### F3 · Cualquiera puede gastar el tope de correos de otra dirección
- **Lo encontraron:** A (fallo 3) y B (fallo 3).
- **Gravedad:** media.
- **Cómo se reprodujo:** con un test.
- **Qué pasa:**
  - Bastan 3 pedidos de recuperación cada 10 minutos para que la víctima no reciba nunca sus enlaces.
  - La pantalla le sigue diciendo «te enviamos un enlace».
- **A tener en cuenta al arreglarlo:** el tope por dirección evita que se use la app para mandar correos masivos a alguien. No se puede quitar sin más: hay que cambiar qué se cuenta o separar los topes.

### F4 · El nombre del registro no tiene largo máximo y va dentro de correos a direcciones ajenas
- **Lo encontraron:** A (fallo 5) y B (fallo 4).
- **Gravedad:** media-baja.
- **Cómo se reprodujo:** con un test (acepta 3.000 caracteres con una URL).
- **Qué pasa:** el registro manda el correo de verificación a cualquier dirección, desde nuestro remitente, con el texto que elija el atacante. Sirve para phishing.

### F6 · Un enlace de verificación vencido termina en `/login` sin explicación
- **Lo encontró:** A (fallo 4).
- **Gravedad:** media.
- **Cómo se reprodujo:** con `curl` (`verify-email` con un token inválido → 302 a `/app?error=INVALID_TOKEN` → 307 a `/login`, sin el error) y con un test.
- **Además:** `/login?error=CUALQUIERA` dice «No se pudo entrar con Google», aunque el error no venga de Google.

### F7 · Sin `SES_FROM` en producción, nadie puede verificar su cuenta y nadie se entera
- **Lo encontraron:** A (fallo 7) y B (fallo 8).
- **Gravedad:** media.
- **Cómo se reprodujo:** con un test (la app arranca igual).
- **Qué pasa:**
  - El error queda dentro del envío en segundo plano y solo llega a `console.error`.
  - La interfaz dice que el correo salió.

### F8 · Cambiar la contraseña con el enlace del correo no verifica el correo
- **Lo encontró:** B (fallo 7).
- **Gravedad:** baja-media.
- **Cómo se reprodujo:** con un test (después del cambio, entrar da 403 `EMAIL_NOT_VERIFIED`).
- **Qué pasa:**
  - El enlace del correo ya demuestra que la persona controla el buzón.
  - La pantalla dice «Ya puedes entrar», pero no se puede.
- **Relación con F1:** arreglar esto también ofrece una salida, porque al cambiar la contraseña desde el buzón se sustituye la del atacante.

### F10 · Quien ya tiene cuenta y se registra otra vez queda atascado
- **Lo encontró:** A (fallo 9). B lo menciona dentro del F1.
- **Gravedad:** baja.
- **Cómo se reprodujo:** con un test.
- **Qué pasa:**
  - Better Auth responde con un éxito falso para no delatar que la cuenta existe, y no envía nada.
  - La persona ve «Revisa tu correo» y no le llega ningún correo.
  - Le pasa, por ejemplo, a quien solo entraba con Google.
- **Posible arreglo:** `onExistingUserSignUp`, que mande un aviso de «ya tienes cuenta».

## Aceptados, sin test que falle

Son fallos de las pruebas o de la configuración del despliegue, no del comportamiento. No hay un test que falle hoy que los demuestre.

### F5 · Faltan pruebas que pide el plan
- **Lo encontraron:** A (fallo 6) y B (fallos 5 y 6).
- **Qué falta:**
  - el límite por IP a través de HTTP (las pruebas usan `auth.api`, que no pasa por el limitador; el test de F2 ya lo hace);
  - el contador en memoria cuando Redis cae;
  - las migraciones 0009 y 0010;
  - `correo.ts` de verdad (`vitest.setup.ts` lo simula en todas las pruebas).
- **Pruebas débiles:**
  - «un correo sin cuenta responde lo mismo» no compara con la respuesta de una cuenta que existe, y su espera de 50 ms no prueba nada;
  - «tope de correos» espera 100 ms y cuenta: si los envíos llegan tarde, pasaría aunque el tope no funcionara;
  - «muestra el error del servidor» simula una respuesta que el servidor ya no da.

### F9 · El botón de Google se decide al compilar
- **Lo encontró:** A (fallo 8).
- **Qué pasa:**
  - Con `cacheComponents`, `/signup` es estática y `conGoogle()` lee `process.env` durante `next build`. Pasa lo mismo en el contenido de respaldo de `/login`.
  - Si las variables cambian entre la compilación y la ejecución, el botón no coincide con la configuración real.
- **Por qué no hay test:** un test unitario siempre lee el entorno del momento. Solo se ve con `next build`.

### F11 · `db/schema.ts` no tiene el índice único de la migración 0010
- **Lo encontró:** A (fallo 11, primera parte).
- **Gravedad:** baja.
- **Qué pasa:** el esquema que genera `drizzle-kit pull` quedó atrasado. No cambia nada al ejecutar.

## Rechazados

### La migración 0009 marca como verificadas cuentas que nadie verificó
- **Lo encontraron:** A (fallo 10) y B (fallo 9).
- **Por qué se rechaza:** es cierto, pero solo afecta a cuentas creadas antes del cambio, y hoy solo existen en desarrollo. Ya se habló al decidir la migración. En producción no hay cuentas anteriores.

### `seed.mts` pide el acceso de producción de SES sin comprobar que esté en el emulador
- **Lo encontró:** A (fallo 11, segunda parte).
- **Por qué se rechaza:** el script entero solo sirve para el emulador. `make seed` fija `AWS_ENDPOINT_URL` en `127.0.0.1:9297` y las credenciales del emulador. Para llegar a AWS real habría que correrlo a mano con otras credenciales, y en ese caso también crearía buckets y colas.

## Marcador

Cada fallo grave, real y aceptado vale un punto.
- **Graves:** los de gravedad alta (F1 y F2). Los dos los encontraron ambos revisores.
- **Medios:** A encontró F3, F4, F6 y F7. B encontró F3, F4 y F7.
- **Lo que tuvo cada uno en exclusiva:** A, F6 (medio), F9 y F10. B, F8.

**Gana A** por F6, el único fallo de gravedad media que solo vio uno de los dos y que se pudo reproducir.
