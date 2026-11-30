import { createAuthClient } from "better-auth/react";

// Mismo origen que la app: las rutas viven en /api/auth/*.
export const authClient = createAuthClient();
