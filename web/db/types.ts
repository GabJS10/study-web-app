// Tipos de Postgres que drizzle-kit pull no reconoce. `make db-pull` los conecta en db/schema.ts.
import { customType } from "drizzle-orm/pg-core";

export const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const regconfig = customType<{ data: string }>({ dataType: () => "regconfig" }); // 'spanish' | 'english' | 'simple'
export const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" }); // columna generada: solo lectura
