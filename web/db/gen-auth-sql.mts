// Imprime el SQL de las tablas de Better Auth (user, session, account, verification) para las
// opciones de lib/auth.ts. Correr contra una base VACÍA: compara con lo que existe y solo emite lo que falta.
//   DATABASE_URL=<base vacía> pnpm tsx db/gen-auth-sql.mts > db/migrations/0000_auth.sql
import { getMigrations } from "better-auth/db/migration";
import { Pool } from "pg";
import { authOptions } from "../lib/auth";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const { compileMigrations } = await getMigrations({ ...authOptions, database: pool });
console.log(await compileMigrations());
await pool.end();
