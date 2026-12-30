/**
 * Every route declares who may call it with `{ access: ... }`. The declaration is
 * the guard, and route-inventory.test.ts fails for a route without one.
 */
import { Elysia } from "elysia";

import { ApiError } from "./errors";

export const accessLevels = ["public", "session", "user", "owner"] as const;
export type AccessLevel = (typeof accessLevels)[number];

export type SessionUser = { id: string; name: string; email: string };
export type GetSession = (headers: Headers) => Promise<{ user: SessionUser } | null>;

declare module "elysia" {
	interface DocumentDecoration {
		access?: AccessLevel;
	}
}

/**
 * `session` for any signed-in caller; `user` and `owner` rules (real accounts,
 * ownership) are checked by the service, which knows the data.
 */
export const sessionGuard = (getSession: GetSession) => {
	const actors = new WeakMap<Request, SessionUser>();
	return new Elysia({ name: "session-guard" }).macro({
		session: (level: Exclude<AccessLevel, "public">) => ({
			detail: { access: level },
			// Before validation: a visitor learns nothing about what a body should hold.
			async transform({ request }: { request: Request }) {
				const session = await getSession(request.headers);
				if (!session) throw new ApiError("UNAUTHENTICATED", "Sign in to continue.");
				const { id, name, email } = session.user;
				actors.set(request, { id, name, email });
			},
			resolve({ request }: { request: Request }) {
				return { actor: actors.get(request) as SessionUser };
			},
		}),
	});
};

export const publicRoute = { detail: { access: "public" as const } };

type Inventory = {
	routes: { method: string; path: string; hooks?: { detail?: { access?: string } } }[];
};

export const routesWithoutAccess = (app: Inventory) =>
	app.routes
		.filter((route) => !accessLevels.includes(route.hooks?.detail?.access as AccessLevel))
		.map((route) => `${route.method} ${route.path}`);
