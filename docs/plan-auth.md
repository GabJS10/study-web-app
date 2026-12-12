# Plan de la cuenta: «Portada», verificar el correo, recuperar la contraseña y entrar con Google

## Contexto

Hoy las cuentas son solo de correo y contraseña. `web/lib/auth.ts` configura Better Auth 1.7.28 con `emailAndPassword: { enabled: true }`. Las pantallas `/login` y `/signup` son un formulario mínimo (`web/app/auth-form.tsx`).

El 11 dic. 2026 el estudiante:
- eligió la propuesta **2 · Portada** del lienzo «Entrar y registrarse · 3 propuestas» (Claude Design): pantalla dividida, portada en tinta azul a la izquierda y el formulario a la derecha;
- pidió añadir «¿Olvidaste tu contraseña?» y «Entrar con Google».

**Decisiones del estudiante:**
- **Correo:** Amazon SES. En local, el AWS Emulator ya responde a SES v1 y v2 (`aws sesv2 list-email-identities` contra `127.0.0.1:9297` responde una lista vacía).
- **Cuentas con el mismo correo:** se unen. Quien se registró con contraseña y luego entra con Google con ese correo tiene una sola cuenta.
- **Verificación del correo:** obligatoria. Una cuenta de correo y contraseña no puede entrar hasta confirmar su correo.

**Lo que ya existe y se aprovecha:**
- **Tablas de Better Auth** (`0000_auth.sql`):
  - `account` guarda cada forma de entrar de una persona (contraseña o Google);
  - `verification` guarda los enlaces de verificación y de recuperación;
  - `"user"."emailVerified"` ya existe.
  - **No hace falta cambiar el esquema.**
- **Better Auth trae todo lo necesario** (comprobado en `node_modules/better-auth/dist`):
  - `emailAndPassword.sendResetPassword`, `resetPasswordTokenExpiresIn` (1 h por defecto), `revokeSessionsOnPasswordReset` y `requireEmailVerification`;
  - `emailVerification.sendVerificationEmail`, `sendOnSignUp`, `sendOnSignIn` y `autoSignInAfterVerification`;
  - `socialProviders.google` y `account.accountLinking`;
  - `rateLimit` con `customStorage`, que puede guardarse en el Redis que ya existe (`web/lib/quota.ts`).
- **Cómo se comporta Better Auth 1.7.28:**
  - **Recuperar la contraseña** responde siempre lo mismo, exista o no el correo, y simula la búsqueda para que el tiempo de respuesta no lo delate.
  - **Quien solo entró con Google y pide recuperar la contraseña:** recibe el enlace y, al usarlo, Better Auth le crea una contraseña (`resetCredentialPassword`). Es correcto: el enlace prueba que el correo es suyo.
  - **Unir cuentas:** `accountLinking.requireLocalEmailVerified` vale `true` por defecto. Google solo se une a una cuenta de correo **ya verificada**; si no lo está, responde `account not linked`. Esto evita el «secuestro previo»: alguien registra tu correo con su contraseña y espera a que entres con Google. **Se deja así.**
- **`web/proxy.ts`** solo intercepta `/app`, así que `/api/auth` y las pantallas nuevas no pasan por él.

**Riesgos que este plan resuelve:**
- **Las cuentas que ya existen** tienen `emailVerified = false`. Con la verificación obligatoria no podrían entrar. Una migración las marca como verificadas.
- **Pruebas de base de datos:** 19 archivos de `web/db/test` crean usuarios con `auth.api.signUpEmail`. Con la verificación, el registro ya no abre sesión, y `focus.test.ts` (y las que lean la cookie del registro) fallarían.
- **Secretos:** el ID y el secreto de Google, y el remitente de SES, van solo en `.env`.

## Criterios de aceptación

1. `/login` y `/signup` tienen el diseño Portada, en claro y en oscuro.
2. **Registro:**
   - al crear una cuenta con contraseña llega un correo de verificación y la pantalla dice «Revisa tu correo», con un botón para reenviarlo;
   - el enlace verifica la cuenta, abre la sesión y lleva a `/app`;
   - entrar sin verificar muestra un aviso y reenvía el correo.
3. **Recuperar la contraseña:**
   - «¿Olvidaste tu contraseña?» pide el correo y siempre responde «Si el correo tiene cuenta, te enviamos un enlace»;
   - el enlace abre una pantalla para poner la contraseña nueva, de mínimo 8 caracteres;
   - guardarla cierra todas las sesiones abiertas;
   - un enlace vencido o ya usado muestra un aviso con la opción de pedir otro.
4. **Google:**
   - «Continuar con Google» crea la cuenta o entra en ella;
   - si ya existe una cuenta verificada con ese correo, se une;
   - si la cuenta existe y no está verificada, la pantalla explica que hay que verificar el correo primero.
5. **Límites:** pedir enlaces de recuperación o de verificación tiene límite por IP (Redis); al pasarlo se muestra un aviso en vez de un error genérico.
6. **Las cuentas existentes** siguen entrando como antes.
7. **En desarrollo:** los correos salen por SES del emulador, y el enlace también se escribe en la consola del servidor para poder abrirlo.
8. `make test` en verde, con pruebas nuevas para el envío de correos, la migración y los límites.

## Diagrama de alto nivel

```mermaid
flowchart LR
  P["Portada<br/>/login · /signup"]
  BA["Better Auth<br/>/api/auth/*"]
  C["lib/correo.ts"]
  SES[("SES<br/>(emulador en local)")]
  U(("Correo del<br/>estudiante"))
  R["/restablecer"]
  G["Google"]
  RD[("Redis")]
  A["/app"]
  P -->|"1. crear cuenta / entrar"| BA
  BA -->|"2. sendVerificationEmail / sendResetPassword"| C
  C -->|"3. SendEmail"| SES
  SES -->|"4. enlace"| U
  U -->|"5. /api/auth/verify-email"| BA
  U -->|"6. /api/auth/reset-password/:token"| R
  R -->|"7. POST /reset-password"| BA
  P -->|"8. Continuar con Google"| G
  G -->|"9. /api/auth/callback/google"| BA
  BA -->|"10. límites por IP"| RD
  BA -->|"11. sesión"| A
```

**Paso a paso** (los números son los de las flechas):

1. Portada envía el registro o el inicio de sesión a Better Auth.
2. Better Auth llama a la función de correo que le pasamos: la verificación al registrarse (y al intentar entrar sin verificar), y el enlace de recuperación.
3. `lib/correo.ts` envía el correo con SES (`@aws-sdk/client-sesv2`, `SendEmail`). En local va al emulador, y fuera de producción también escribe el enlace en la consola del servidor.
4. El estudiante recibe el enlace.
5. El enlace de verificación marca `emailVerified`, abre la sesión (`autoSignInAfterVerification`) y lleva a `/app`.
6. El enlace de recuperación pasa por Better Auth, que comprueba el token y redirige a `/restablecer?token=…`. Si el token no vale, redirige con `?error=INVALID_TOKEN`.
7. `/restablecer` envía la contraseña nueva. Better Auth la guarda, gasta el token y cierra las sesiones abiertas.
8. «Continuar con Google» llama a `authClient.signIn.social({ provider: "google", callbackURL: "/app" })`.
9. Google vuelve a `/api/auth/callback/google`, y Better Auth hace una de tres cosas:
   - crea la cuenta, ya verificada porque Google verificó el correo;
   - la une a una cuenta verificada con el mismo correo;
   - o la rechaza si esa cuenta no está verificada, y vuelve a `/login?error=account_not_linked`.
10. Better Auth lleva la cuenta de las solicitudes por IP en Redis (`customStorage`), con reglas más estrictas para los envíos de correo.
11. Con la sesión abierta se entra a `/app`. `proxy.ts` y `RequireSession` no cambian.

## Bloque A: Portada en la app (PR 1)

Solo el diseño. No cambia nada del comportamiento.

1. **`web/app/auth-form.tsx`:** Portada tal como está en el lienzo:
   - **a la izquierda**, la portada en `bg-accent`:
     - marca;
     - «Estudia con tu material. *Pregunta, y te cita la página.*» en Newsreader;
     - la muestra de cita del asistente;
     - la línea «PDF · Subrayados · Repaso · Pomodoro»;
   - **a la derecha**, el formulario:
     - etiquetas con `etiqueta`;
     - campos de una sola línea, con borde inferior;
     - el botón en `bg-accent`;
   - en pantallas estrechas, la portada pasa arriba y se acorta.
2. **Colores de la portada:** en oscuro, el fondo de la portada es `accent-soft` y no el azul fuerte. Hacen falta dos variables nuevas en `globals.css`, `--cover` y `--cover-ink`, con su versión oscura. Se mide el contraste.
3. **Lugares para lo que viene:** se dejan el enlace «¿Olvidaste tu contraseña?», el separador «o» y el botón de Google, todos detrás de `false` hasta los bloques B y C, para no mostrar algo que todavía no funciona.
4. **Pruebas:** las de `auth-form` que existan siguen pasando; se añade una que comprueba los campos de cada modo.

## Bloque B: correo, verificación y recuperar la contraseña (PR 2)

1. **SES:**
   - dependencia `@aws-sdk/client-sesv2`, de la misma familia que `client-s3` y `client-sqs`;
   - `web/lib/correo.ts` con `enviarCorreo({ para, asunto, texto, html })`, usando el mismo cliente y la misma configuración del emulador que `lib/storage.ts`;
   - variable `SES_FROM` (remitente) en `.env.example`;
   - `web/scripts/seed.mts` crea en el emulador la identidad de `SES_FROM` (`CreateEmailIdentity`, idempotente);
   - fuera de producción, además, `console.info` con el enlace. Nunca en producción: el enlace es un secreto.
2. **Plantillas** en `lib/correo.ts`, en español y en texto y HTML simple:
   - «Confirma tu correo»;
   - «Cambia tu contraseña». Si no lo pediste, puedes ignorar este correo.
   - Sin imágenes externas.
3. **`web/lib/auth.ts`:**
   - `emailAndPassword`: `requireEmailVerification: true`, `sendResetPassword`, `revokeSessionsOnPasswordReset: true` y `minPasswordLength: 8`;
   - `emailVerification`: `sendVerificationEmail`, `sendOnSignUp: true`, `sendOnSignIn: true` y `autoSignInAfterVerification: true`;
   - `rateLimit`: `enabled: true` también en desarrollo, `customStorage` sobre el cliente Redis de `lib/quota.ts` (no `secondaryStorage`: Better Auth guardaría ahí también las sesiones, y una caída de Redis las cerraría todas);
   - `customRules`: `/request-password-reset` y `/send-verification-email`, 3 por cada 10 minutos.
   - Antes de escribirlo, comprobar en los tipos de 1.7.28 los nombres exactos de las opciones de `rateLimit`.
   - `db/gen-auth-sql.mts` lee `authOptions`: hay que comprobar que estas opciones no cambian el SQL generado.
4. **Migración `0009_correo_verificado.sql`:** `update "user" set "emailVerified" = true`, para las cuentas creadas antes de este cambio. Se aplica una vez y no afecta a las nuevas.
5. **Pantallas,** con el mismo diseño Portada (formulario a la derecha):
   - `/signup`: tras registrarse, «Revisa tu correo» con «Reenviar» (`authClient.sendVerificationEmail`);
   - `/login`:
     - el error `EMAIL_NOT_VERIFIED` (403) muestra «Confirma tu correo: te enviamos el enlace otra vez»;
     - el enlace «¿Olvidaste tu contraseña?» se activa;
   - `/recuperar`: pide el correo (`authClient.requestPasswordReset({ email, redirectTo: "/restablecer" })`) y siempre responde lo mismo;
   - `/restablecer`:
     - con `?token=`, pide la contraseña nueva dos veces y llama a `authClient.resetPassword`; al terminar, lleva a `/login` con «Contraseña cambiada»;
     - con `?error=INVALID_TOKEN`, explica que el enlace venció o ya se usó y ofrece pedir otro;
   - el límite de solicitudes (429) muestra «Demasiados intentos, prueba en unos minutos».
6. **Pruebas:**
   - **Helper `crearSesion()` en `db/test`:** crea el usuario, lo marca como verificado y abre la sesión con `signInEmail`. Se usa en las pruebas que leían la cookie del registro.
   - **`db/test/auth-correo.test.ts`,** con `enviarCorreo` simulado:
     - el registro envía la verificación;
     - entrar sin verificar da 403;
     - el enlace verifica;
     - pedir la recuperación con un correo inexistente responde lo mismo y no envía nada;
     - el token de recuperación cambia la contraseña y cierra las sesiones;
     - un token gastado da error.
   - Pruebas de interfaz de `/recuperar` y `/restablecer`.

> **Cambió tras la prueba adversarial** (`docs/auth-adversarial.md`): crear la cuenta ya no pide la contraseña. `/signup` pide nombre y correo, y el correo trae el enlace para elegir la contraseña, que además verifica el correo. Así nadie fija la contraseña de un buzón que no controla. Desaparece el correo «Confirma tu correo», y hay cupos por cuenta y por dirección, que no dependen de la IP.

## Bloque C: entrar con Google (PR 3)

1. **Lo que hace el estudiante:**
   - en Google Cloud Console, crear un cliente OAuth de tipo «Aplicación web»;
   - en «URI de redireccionamiento autorizados», poner `http://localhost:3000/api/auth/callback/google` (y la de producción cuando exista);
   - copiar el ID y el secreto en `.env`: `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.
2. **`web/lib/auth.ts`:**
   - `socialProviders.google` con esas variables, y `prompt: "select_account"` para poder elegir entre varias cuentas de Google;
   - `account.accountLinking: { enabled: true }`, sin `trustedProviders`, para que Better Auth exija el `email_verified` de Google;
   - `requireLocalEmailVerified` se deja en su valor por defecto, `true`;
   - si faltan las variables, Google no se configura y el botón no aparece. Así la app sigue funcionando sin ellas, en desarrollo y en las pruebas.
3. **Pantallas:**
   - «Continuar con Google» en `/login` y `/signup`, con el logo y los colores que exigen las normas de marca de Google, que no se adaptan a la tinta azul;
   - `?error=account_not_linked` en `/login`: «Ya hay una cuenta con ese correo, todavía sin confirmar. Entra con tu contraseña (te reenviamos el enlace) o abre el que ya te enviamos». No hace falta un botón aparte: entrar sin verificar ya reenvía el enlace (`sendOnSignIn`), y quien no recuerde la contraseña tiene «¿Olvidaste tu contraseña?» en la misma pantalla;
   - un perfil de Google con el correo sin verificar no entra ni se une (`?error=unable_to_get_user_info`).
4. **Las cuentas de Google en la app:**
   - `user.id` sigue siendo `text`, y RLS no cambia;
   - el nombre de Google se usa como `name`;
   - la foto (`image`) no se muestra todavía.
5. **Pruebas:** no se llama a Google. Con `auth.api` y el perfil de Google simulado, se comprueban tres casos:
   - una cuenta nueva queda verificada;
   - una cuenta verificada con el mismo correo se une, sin crear un usuario nuevo;
   - una cuenta sin verificar no se une.

## Verificación

- `make test` (vitest y pytest), `pnpm lint` y `pnpm tsc` en `web/`.
- A mano, con `make dev`:
  - **A:** `/login` y `/signup` en claro, oscuro y ancho de móvil.
  - **B:**
    - registrarse: el enlace aparece en la consola, y abrirlo entra en `/app`;
    - intentar entrar antes de verificar muestra el aviso;
    - «¿Olvidaste tu contraseña?» → enlace → contraseña nueva → la sesión de otra pestaña se cierra;
    - usar el mismo enlace dos veces muestra el aviso;
    - pedir 4 enlaces seguidos muestra el límite;
    - una cuenta creada antes del cambio sigue entrando.
  - **C,** con las credenciales de Google en `.env`:
    - entrar con una cuenta de Google nueva;
    - entrar con Google usando el correo de una cuenta verificada: queda una sola cuenta, con las mismas materias;
    - con una cuenta sin verificar, aparece el aviso de `account_not_linked`.
- **Antes de producción**, fuera de este plan:
  - verificar el dominio del remitente en SES (DKIM);
  - pedir la salida del modo de prueba de SES;
  - añadir la URL de producción en Google Cloud Console.
