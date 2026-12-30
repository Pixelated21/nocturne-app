import { z } from "zod";

const secret = z.string().min(32);
const trustedHeader = z.enum(["cf-connecting-ip", "x-real-ip"]).optional();

const serverEnv = z
	.object({
		NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
		PORT: z.coerce.number().int().min(0).max(65535).default(3000),
		DATABASE_URL: z.string().min(1),
		BETTER_AUTH_SECRET: secret,
		INTERNAL_PROXY_SECRET: secret,
		PUBLIC_ORIGIN: z.url(),
		CATALOG_MODE: z.enum(["live", "fixtures"]),
		TMDB_API_KEY: z.string().optional(),
		// Overridden only by tests, which point it at a local fake.
		TMDB_API_URL: z.url().optional(),
		TMDB_TIMEOUT_MS: z.coerce.number().int().positive().optional(),
		TRUSTED_IP_HEADER: trustedHeader,
		TURN_ENABLED: z.stringbool().default(false),
		GIT_SHA: z.string().default("dev"),
	})
	.superRefine((env, context) => {
		if (env.NODE_ENV === "production" && !env.TRUSTED_IP_HEADER) {
			context.addIssue({
				code: "custom",
				path: ["TRUSTED_IP_HEADER"],
				message: "required in production",
			});
		}
	});

const webEnv = z.object({
	NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
	INTERNAL_API_URL: z.url(),
	PUBLIC_ORIGIN: z.url(),
	INTERNAL_PROXY_SECRET: secret,
	// Where the proxy in front of the web server puts the visitor's address.
	TRUSTED_IP_HEADER: trustedHeader,
}).superRefine((env, context) => {
	// Without it every visitor to a server-rendered page would share one limit.
	if (env.NODE_ENV === "production" && !env.TRUSTED_IP_HEADER) {
		context.addIssue({ code: "custom", path: ["TRUSTED_IP_HEADER"], message: "required in production" });
	}
});

/** Names the variables that are wrong and never prints their values. */
function parse<T>(schema: z.ZodType<T>, source: Record<string, string | undefined>): T {
	const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
	const result = schema.safeParse(present);
	if (result.success) return result.data;
	const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
	throw new Error(`Missing or invalid environment variables: ${names.join(", ")}`);
}

export const parseServerEnv = (source: Record<string, string | undefined>) =>
	parse(serverEnv, source);

export const parseWebEnv = (source: Record<string, string | undefined>) => parse(webEnv, source);
