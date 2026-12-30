import { createAuthClient } from "better-auth/react";

// Same origin as the page, so no server URL is configured.
export const authClient = createAuthClient({ basePath: "/api/auth" });
