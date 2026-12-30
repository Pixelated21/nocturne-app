/** Reviews (ARCHITECTURE.md sections 4 and 7). One per person per title. */
import type { Db } from "@nocturne/db";
import { userProfile } from "@nocturne/db/schema/app";
import { reviews, titles, userTitles } from "@nocturne/db/schema/catalog";
import { and, desc, eq, lt, ne, or, type SQL } from "drizzle-orm";

import { ApiError } from "../../http/errors";
import { forget, record } from "../activity/record";
import { createProfileService } from "../profile/service";
import type { Review, ReviewPage } from "./types";

type Dependencies = { db: Db; now?: () => number };

export type ReviewInput = { body: string; containsSpoilers: boolean };

const notFound = () => new ApiError("NOT_FOUND", "Not found.");

export function createReviews({ db, now = Date.now }: Dependencies) {
	const profiles = createProfileService(db);

	async function requireTitle(titleId: string) {
		const [title] = await db.select({ id: titles.id }).from(titles).where(eq(titles.id, titleId));
		if (!title) throw notFound();
	}

	/** The rating is joined from tracking, so it can never disagree with the library. */
	const select = (where: SQL | undefined, limit: number) =>
		db
			.select({ review: reviews, handle: userProfile.handle, rating: userTitles.rating })
			.from(reviews)
			.innerJoin(userProfile, eq(userProfile.userId, reviews.userId))
			.leftJoin(
				userTitles,
				and(eq(userTitles.userId, reviews.userId), eq(userTitles.titleId, reviews.titleId)),
			)
			.where(where)
			.orderBy(desc(reviews.createdAt), desc(reviews.id))
			.limit(limit);

	const toReview = ({ review, handle, rating }: Awaited<ReturnType<typeof select>>[number]): Review => ({
		id: review.id,
		handle,
		rating,
		body: review.body,
		containsSpoilers: review.containsSpoilers,
		createdAt: review.createdAt.toISOString(),
		updatedAt: review.updatedAt.toISOString(),
	});

	const own = (userId: string, titleId: string) =>
		and(eq(reviews.userId, userId), eq(reviews.titleId, titleId));

	const findOwn = async (userId: string, titleId: string) => {
		const [row] = await select(own(userId, titleId), 1);
		return row ? toReview(row) : null;
	};

	/** Real readers see real users. A demo sandbox sees the cast, and itself as `mine`. */
	async function authorsFor(viewerId: string | null) {
		if (!viewerId) return "user" as const;
		const [viewer] = await db
			.select({ kind: userProfile.kind })
			.from(userProfile)
			.where(eq(userProfile.userId, viewerId));
		return viewer?.kind === "demo" ? ("cast" as const) : ("user" as const);
	}

	return {
		async list(
			viewerId: string | null,
			titleId: string,
			{ cursor, limit = 24 }: { cursor?: string; limit?: number },
		): Promise<ReviewPage> {
			await requireTitle(titleId);
			const [at, id] = cursor?.split("_") ?? [];
			const after = at && id ? new Date(Number(at)) : null;
			const rows = await select(
				and(
					eq(reviews.titleId, titleId),
					eq(userProfile.kind, await authorsFor(viewerId)),
					viewerId ? ne(reviews.userId, viewerId) : undefined,
					after && id
						? or(lt(reviews.createdAt, after), and(eq(reviews.createdAt, after), lt(reviews.id, id)))
						: undefined,
				),
				limit + 1,
			);
			const last = rows.length > limit ? rows[limit - 1]?.review : undefined;
			return {
				mine: viewerId ? await findOwn(viewerId, titleId) : null,
				items: rows.slice(0, limit).map(toReview),
				nextCursor: last ? `${last.createdAt.getTime()}_${last.id}` : null,
			};
		},

		/** Creates or replaces the caller's review; the unique key settles races. */
		async save(userId: string, titleId: string, input: ReviewInput): Promise<Review> {
			// Postgres text cannot hold NUL.
			const body = input.body.replaceAll("\u0000", "").replaceAll("\r\n", "\n").trim();
			if (!body) {
				throw new ApiError("VALIDATION", "Check the highlighted fields.", {
					fields: { body: "Write something before posting." },
				});
			}
			await requireTitle(titleId);
			await profiles.ensure(userId);
			const changes = {
				body,
				containsSpoilers: input.containsSpoilers,
				updatedAt: new Date(now()),
			};
			const id = Bun.randomUUIDv7();
			await db.transaction(async (tx) => {
				const [row] = await tx
					.insert(reviews)
					.values({ ...changes, id, userId, titleId, createdAt: changes.updatedAt })
					.onConflictDoUpdate({ target: [reviews.userId, reviews.titleId], set: changes })
					.returning({ id: reviews.id });
				// The new id comes back only for a new review; an edit is not news.
				if (row?.id === id) await record(tx, { userId, type: "review", titleId }, now());
			});
			const saved = await findOwn(userId, titleId);
			if (!saved) throw new ApiError("CONFLICT", "This review was just deleted. Try again.");
			return saved;
		},

		/** Only ever the caller's own: there is no way to name somebody else's. */
		async remove(userId: string, titleId: string) {
			await db.transaction(async (tx) => {
				const deleted = await tx
					.delete(reviews)
					.where(own(userId, titleId))
					.returning({ id: reviews.id });
				if (!deleted.length) throw notFound();
				await forget(tx, userId, titleId, "review");
			});
			return { deleted: true };
		},
	};
}

export type ReviewsService = ReturnType<typeof createReviews>;
