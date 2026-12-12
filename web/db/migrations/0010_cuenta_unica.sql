-- Entrar con Google (docs/plan-auth.md, bloque C): una identidad de un proveedor se une a una sola cuenta. Sin esto, dos
-- primeras entradas a la vez podían insertar dos filas iguales, y Better Auth rechaza las lecturas que encuentran dos.
CREATE UNIQUE INDEX account_provider_cuenta_unica ON account ("providerId", "accountId");
