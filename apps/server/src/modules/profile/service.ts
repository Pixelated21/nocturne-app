import { randomBytes } from "node:crypto";

import type { Db } from "@nocturne/db";
import { notifications } from "@nocturne/db/schema/activity";
import { and, eq, isNull } from "drizzle-orm";

import type { SessionUser } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import { createProfileRepo } from "./repo";

const reserved = new Set(
	(
		"about admin administrator anonymous api cast credits deleted demo discover friends help " +
		"library lists login logout me mod moderator nocturne notifications null official " +
		"onboarding parties party privacy root search security settings signin signup staff " +
		"support system undefined www activity " +
		// The demo cast.
		"mara_ellis theo_banks priya_nair jonah_reid lena_ortiz sam_okafor"
	).split(" "),
);

const handleFormat = /^[a-z0-9_]{3,20}$/;

export type ProfileInput = {
	handle?: string;
	preferredTypes?: ("movie" | "tv" | "anime")[];
	preferredGenres?: number[];
	region?: string;
	activityVisibility?: "friends" | "private";
	onboarded?: true;
};

const isUniqueViolation = (error: unknown) =>
	(error as { cause?: { code?: string } })?.cause?.code === "23505";

const takenError = () =>
	new ApiError("CONFLICT", "That handle is taken.", { fields: { handle: "That handle is taken." } });

export function createProfileService(db: Db) {
	const repo = createProfileRepo(db);

	/** Creates the profile at sign-up, and repairs a missing one later. */
	async function ensure(userId: string) {
		const existing = await repo.find(userId);
		if (existing) return existing;
		await repo.insert(userId, `user_${randomBytes(6).toString("hex")}`);
		const created = await repo.find(userId);
		if (!created) throw new Error("profile was not created");
		return created;
	}

	async function me(user: SessionUser) {
		const profile = await ensure(user.id);
		return {
			user,
			profile: {
				kind: profile.kind,
				handle: profile.handle,
				onboardedAt: profile.onboardedAt?.toISOString() ?? null,
				preferredTypes: profile.preferredTypes,
				preferredGenres: profile.preferredGenres,
				region: profile.region,
				activityVisibility: profile.activityVisibility,
			},
			unread: await db.$count(
				notifications,
				and(eq(notifications.userId, user.id), isNull(notifications.readAt)),
			),
		};
	}

	return {
		ensure,
		me,
		async update(user: SessionUser, { handle, onboarded, ...rest }: ProfileInput) {
			const profile = await ensure(user.id);
			const next = handle?.toLowerCase();
			if (next !== undefined && next !== profile.handle) {
				if (profile.kind !== "user") {
					throw new ApiError("DEMO_RESTRICTED", "The demo handle cannot be changed.");
				}
				if (!handleFormat.test(next) || reserved.has(next)) {
					throw new ApiError("VALIDATION", "Check the highlighted fields.", {
						fields: { handle: "That handle is not available." },
					});
				}
			}
			const changes = {
				...rest,
				...(next !== undefined && { handle: next }),
				...(onboarded && !profile.onboardedAt && { onboardedAt: new Date() }),
			};
			if (Object.keys(changes).length > 0) {
				// The unique index on lower(handle) settles races.
				await repo.update(user.id, changes).catch((error) => {
					throw isUniqueViolation(error) ? takenError() : error;
				});
			}
			return me(user);
		},
		async isHandleAvailable(userId: string, handle: string) {
			// A demo cannot change its handle and must not learn who is real.
			if ((await ensure(userId)).kind !== "user") {
				throw new ApiError("DEMO_RESTRICTED", "The demo handle cannot be changed.");
			}
			const wanted = handle.toLowerCase();
			if (!handleFormat.test(wanted) || reserved.has(wanted)) return false;
			return !(await repo.handleTaken(wanted, userId));
		},
	};
}

export type ProfileService = ReturnType<typeof createProfileService>;
