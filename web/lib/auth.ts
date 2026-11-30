import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/node-postgres";

// Opciones compartidas con db/gen-auth-sql.mts, que genera migrations/0000_auth.sql a partir de ellas.
export const authOptions = {
  emailAndPassword: { enabled: true },
} satisfies BetterAuthOptions;

// shortcut: conexión como dueño y sin `schema`; el paso 4 pasa a study_app y al esquema de drizzle-kit pull.
export const auth = betterAuth({
  ...authOptions,
  database: drizzleAdapter(drizzle(process.env.DATABASE_URL!), { provider: "pg" }),
});
