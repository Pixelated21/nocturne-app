import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import { sampleFor } from "./sample";
import type { ImportsService } from "./service";
import { invalid, maxUploadBytes, tooLarge } from "./upload";

type Dependencies = {
	imports: ImportsService;
	limiter: Pick<Limiter, "consume" | "refund">;
	getSession: GetSession;
};

/** Counted as it arrives: Content-Length is only what the sender says. */
async function readBody(request: Request) {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of request.body ?? []) {
		size += chunk.length;
		if (size > maxUploadBytes) throw tooLarge("The file is larger than 5 MB.");
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

const isSampleRequest = (request: Request) =>
	request.headers.get("content-type")?.startsWith("application/json") ?? false;

/** The demo sends `{ sample: true }` and nothing else: its file is ours. */
async function readSampleRequest(request: Request) {
	const text = (await readBody(request)).toString();
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		body = null;
	}
	if (JSON.stringify(body) !== '{"sample":true}') throw invalid("Send { \"sample\": true }.");
}

async function readForm(request: Request) {
	const type = request.headers.get("content-type") ?? "";
	const expected = "Send the export file as a form with a source and a file.";
	if (!type.startsWith("multipart/form-data")) throw invalid(expected);
	const body = await readBody(request);
	const form = await new Response(body, { headers: { "content-type": type } })
		.formData()
		.catch(() => null);
	const keys = [...(form?.keys() ?? [])].sort().join();
	const file = form?.get("file");
	if (keys !== "file,source" || !(file instanceof File)) throw invalid(expected);
	const source = form?.get("source");
	if (source !== "letterboxd" && source !== "anilist") {
		throw invalid("Only Letterboxd and AniList files can be imported.");
	}
	return { source, filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } as const;
}

const id = t.String({ minLength: 1, maxLength: 64 });
const params = t.Object({ id });
const strict = { additionalProperties: false };
const choice = t.Union([
	t.Object({ skip: t.Literal(true) }, strict),
	t.Object({ titleId: id }, strict),
	t.Object(
		{
			tmdbId: t.Integer({ minimum: 1, maximum: 2_000_000_000 }),
			type: t.Optional(t.Union([t.Literal("movie"), t.Literal("tv")])),
		},
		strict,
	),
]);
const state = t.Union([
	t.Literal("pending"),
	t.Literal("matched"),
	t.Literal("ambiguous"),
	t.Literal("unmatched"),
	t.Literal("skipped"),
]);

export function importRoutes({ imports, limiter, getSession }: Dependencies) {
	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.post(
			"/imports",
			async ({ actor, request }) => {
				const sample = isSampleRequest(request);
				await imports.assertMayUpload(actor.id, sample);
				// Reading a file costs something even when it is refused, so tries have their own limit.
				const tries = await limiter.consume(`import-try:${actor.id}`, { window: 3600, max: 30 });
				if (!tries.allowed) {
					throw new ApiError("RATE_LIMITED", "Too many files tried. Wait before the next one.", {
						retryAfter: tries.retryAfter ?? 3600,
					});
				}
				const key = `import:${actor.id}`;
				const limit = await limiter.consume(key, { window: 86_400, max: 5 });
				if (!limit.allowed) {
					throw new ApiError("RATE_LIMITED", "Five imports a day is the limit.", {
						retryAfter: limit.retryAfter ?? 86_400,
					});
				}
				try {
					if (sample) {
						await readSampleRequest(request);
						const file = new TextEncoder().encode(sampleFor(imports.source));
						return await imports.create(actor.id, "letterboxd", await imports.read("letterboxd", file, "watched.csv"));
					}
					const { source, filename, bytes } = await readForm(request);
					return await imports.create(actor.id, source, await imports.read(source, bytes, filename));
				} catch (error) {
					// Only an import that was started counts towards the five.
					await limiter.refund(key);
					throw error;
				}
			},
			// Not parsed by the framework: the size is checked while it streams in.
			{ session: "session", parse: "none" },
		)
		.get("/imports", ({ actor }) => imports.latest(actor.id), { session: "session" })
		.patch(
			"/imports/:id/items/:rowNo",
			async ({ actor, params, body }) => {
				// Only a pick by hand can reach the upstream catalogue.
				if ("tmdbId" in body) {
					const limit = await limiter.consume(`import-pick:${actor.id}`, { window: 60, max: 120 });
					if (!limit.allowed) {
						throw new ApiError("RATE_LIMITED", "Too many changes at once. Wait a moment.", {
							retryAfter: limit.retryAfter ?? 60,
						});
					}
				}
				return imports.choose(actor.id, params.id, params.rowNo, body);
			},
			{
				session: "owner",
				params: t.Object({ id, rowNo: t.Numeric({ minimum: 1, multipleOf: 1 }) }),
				body: choice,
			},
		)
		.post("/imports/:id/apply", ({ actor, params, body }) => imports.apply(actor.id, params.id, body.onConflict), {
			session: "owner",
			params,
			body: t.Object({ onConflict: t.Union([t.Literal("keep"), t.Literal("replace")]) }, strict),
		})
		.post("/imports/:id/cancel", ({ actor, params }) => imports.cancel(actor.id, params.id), {
			session: "owner",
			params,
		})
		.get("/imports/:id", ({ actor, params }) => imports.get(actor.id, params.id), {
			session: "owner",
			params,
		})
		.get("/imports/:id/items", ({ actor, params, query }) => imports.items(actor.id, params.id, query), {
			session: "owner",
			params,
			query: t.Object(
				{
					// Not UnionEnum: it defaults to its first value and would filter silently.
					state: t.Optional(state),
					cursor: t.Optional(t.Numeric({ minimum: 0, multipleOf: 1 })),
					limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50, multipleOf: 1 })),
				},
				{ additionalProperties: false },
			),
		});
}
