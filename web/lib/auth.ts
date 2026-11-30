import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { account, session, user, verification } from "../db/schema";
import { db } from "./db";

// Opciones compartidas con db/gen-auth-sql.mts, que genera migrations/0000_auth.sql a partir de ellas.
export const authOptions = {
  emailAndPassword: { enabled: true },
} satisfies BetterAuthOptions;

// Las tablas de Better Auth no tienen RLS: solo el servidor de auth las toca, como study_app.
export const auth = betterAuth({
  ...authOptions,
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
});
