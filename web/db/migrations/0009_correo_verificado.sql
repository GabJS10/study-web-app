-- Verificación del correo obligatoria (docs/plan-auth.md, bloque B): las cuentas creadas antes no la tenían y,
-- sin esto, ya no podrían entrar. Solo afecta a las filas que existen al aplicarla; las nuevas se verifican por correo.
UPDATE "user" SET "emailVerified" = true WHERE "emailVerified" = false;
