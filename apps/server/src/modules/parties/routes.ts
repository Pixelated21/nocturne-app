import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import { addressHeader } from "../../http/client-ip";
import { cursorPattern } from "../../http/cursor";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { Ice } from "../../realtime/ice";
import type { PartyHub, Seat } from "../../realtime/party-hub";
import type { PartiesService } from "./service";

const key = t.String({ minLength: 1, maxLength: 64 });
const params = t.Object({ id: key });
const name = t.String({ minLength: 1, maxLength: 60 });
const visibility = t.Union([t.Literal("public"), t.Literal("private")]);
const maxSize = t.Integer({ minimum: 2, maximum: 6 });
const strict = { additionalProperties: false } as const;

type Dependencies = {
	parties: PartiesService;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
	room: PartyHub;
	publicOrigin: string;
	ice: Ice;
};

export function partyRoutes({ parties, limiter, getSession, room, publicOrigin, ice }: Dependencies) {
	const seats = new WeakMap<Request, Seat>();
	/** ARCHITECTURE.md section 9. */
	const limit = async (bucket: string, window: number, max: number) => {
		const result = await limiter.consume(bucket, { window, max });
		if (!result.allowed) {
			throw new ApiError("RATE_LIMITED", "Too many requests. Try again later.", {
				retryAfter: result.retryAfter ?? window,
			});
		}
	};
	const session = "session" as const;

	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.ws("/parties/:id/ws", {
			detail: { access: session },
			// Every check is made before the upgrade, in the order of section 5.2. A
			// throw refuses it; Elysia ignores what `beforeHandle` returns for a socket.
			async transform({ request, params }) {
				if (request.headers.get("origin") !== publicOrigin) {
					throw new ApiError("FORBIDDEN", "This request did not come from Nocturne.");
				}
				const signedIn = await getSession(request.headers);
				if (!signedIn) throw new ApiError("UNAUTHENTICATED", "Sign in to continue.");
				const userId = signedIn.user.id;
				const partyId = (params as { id: string }).id;
				const { host } = await parties.admit(userId, partyId);
				await limit(`party-socket:${userId}`, 60, 20);
				seats.set(request, { partyId, userId, host, headers: new Headers(request.headers) });
			},
			open(ws) {
				const seat = seats.get((ws.data as unknown as { request: Request }).request);
				if (!seat) return ws.close(1011);
				void room.join(ws.id, seat, {
					send: (data) => ws.raw.send(data),
					close: (code) => ws.raw.close(code),
				});
			},
			message(ws, message) {
				void room.receive(ws.id, message);
			},
			close(ws) {
				room.left(ws.id);
			},
		})
		.get("/parties", ({ actor, query }) => parties.list(actor.id, query), {
			session,
			query: t.Object(
				{
					cursor: t.Optional(t.String({ pattern: cursorPattern })),
					limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50, multipleOf: 1 })),
				},
				strict,
			),
		})
		.post(
			"/parties",
			async ({ actor, body }) => {
				await limit(`party-create:${actor.id}`, 86_400, 10);
				return parties.create(actor.id, body);
			},
			{ session, body: t.Object({ name, visibility, maxSize, titleId: t.Optional(key) }, strict) },
		)
		.post(
			"/parties/join",
			async ({ actor, body, request }) => {
				const { code, partyId } = body;
				if (code !== undefined && partyId === undefined) {
					await limit(`party-code:${actor.id}`, 600, 10);
					await limit(`party-code-ip:${request.headers.get(addressHeader) ?? "unknown"}`, 3600, 30);
					return parties.join(actor.id, { code });
				}
				if (partyId !== undefined && code === undefined) return parties.join(actor.id, { partyId });
				throw new ApiError("VALIDATION", "Send a code or a party.");
			},
			{
				session,
				body: t.Object(
					{ code: t.Optional(t.String({ minLength: 1, maxLength: 32 })), partyId: t.Optional(key) },
					strict,
				),
			},
		)
		.get("/parties/:id", ({ actor, params }) => parties.get(actor.id, params.id), { session, params })
		.patch("/parties/:id", ({ actor, params, body }) => parties.update(actor.id, params.id, body), {
			session,
			params,
			body: t.Object(
				{
					name: t.Optional(name),
					visibility: t.Optional(visibility),
					maxSize: t.Optional(maxSize),
					locked: t.Optional(t.Boolean()),
				},
				strict,
			),
		})
		.post("/parties/:id/start", ({ actor, params }) => parties.start(actor.id, params.id), { session, params })
		.post("/parties/:id/end", ({ actor, params }) => parties.end(actor.id, params.id), { session, params })
		.post("/parties/:id/rotate-code", ({ actor, params }) => parties.rotateCode(actor.id, params.id), {
			session,
			params,
		})
		.post("/parties/:id/leave", ({ actor, params }) => parties.leave(actor.id, params.id), { session, params })
		.post(
			"/parties/:id/members/:userId/remove",
			({ actor, params }) => parties.remove(actor.id, params.id, params.userId),
			{ session, params: t.Object({ id: key, userId: key }) },
		)
		.post(
			"/parties/:id/members/:userId/mute",
			({ actor, params, body }) => parties.mute(actor.id, params.id, params.userId, body.muted),
			{ session, params: t.Object({ id: key, userId: key }), body: t.Object({ muted: t.Boolean() }, strict) },
		)
		.post(
			"/parties/:id/ice",
			async ({ actor, params }) => {
				const access = await parties.relayAccess(actor.id, params.id);
				await limit(`ice:${params.id}:${actor.id}`, 3600, 6);
				return ice.servers({ partyId: params.id, userId: actor.id, ...access });
			},
			{ session, params },
		)
		.post(
			"/parties/:id/invites",
			async ({ actor, params, body }) => {
				await limit(`party-invites:${actor.id}`, 3600, 20);
				return parties.invite(actor.id, params.id, body.userId);
			},
			{ session, params, body: t.Object({ userId: key }, strict) },
		);
}
