import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import * as relations from "../db/relations";
import * as schema from "../db/schema";

// Como study_app: no es dueño de las tablas ni tiene BYPASSRLS, así que RLS siempre aplica.
export const db = drizzle(process.env.APP_DATABASE_URL!, { schema: { ...schema, ...relations } });

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Pone en fila, hasta el fin de la transacción, los cambios de un usuario al árbol de páginas, a los enlaces y a la
 * papelera. Sin esto, dos move cruzados crean un ciclo, y guardar o enlazar mientras algo va a la papelera se bloquean
 * entre sí (deadlock) o dejan un enlace vivo a algo borrado. */
export const lockUser = (tx: Tx, userId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pages:${userId}`}))`);

/** Corre `fn` en una transacción donde RLS solo deja ver y escribir las filas de `userId` (00.1). */
export function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}
