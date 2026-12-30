/**
 * Writes feed events. Always inside the transaction of the change they describe,
 * so neither can exist without the other.
 */
import type { Db } from "@nocturne/db";
import { activityEvents } from "@nocturne/db/schema/activity";
import { and, desc, eq, gt } from "drizzle-orm";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Data = (typeof activityEvents.$inferSelect)["data"];

export const collapseMs = 10 * 60_000;

/**
 * Changes to one title within ten minutes of the first are one event. The event
 * keeps its time, so pages already read stay where they were. The caller holds
 * the tracking row's lock, which makes the look-then-write safe.
 */
export async function recordTracking(tx: Tx, userId: string, titleId: string, data: Data, now: number) {
	const [recent] = await tx
		.select({ id: activityEvents.id })
		.from(activityEvents)
		.where(
			and(
				eq(activityEvents.userId, userId),
				eq(activityEvents.titleId, titleId),
				eq(activityEvents.type, "tracked"),
				gt(activityEvents.createdAt, new Date(now - collapseMs)),
			),
		)
		.orderBy(desc(activityEvents.createdAt))
		.limit(1);
	if (recent) {
		await tx.update(activityEvents).set({ data }).where(eq(activityEvents.id, recent.id));
		return;
	}
	await tx.insert(activityEvents).values({
		id: Bun.randomUUIDv7(),
		userId,
		titleId,
		type: "tracked",
		data,
		createdAt: new Date(now),
	});
}

export const record = (
	tx: Tx,
	event: { userId: string; type: "review"; titleId: string } | { userId: string; type: "list"; listId: string },
	now: number,
) => tx.insert(activityEvents).values({ id: Bun.randomUUIDv7(), ...event, createdAt: new Date(now) });

/** Takes back what a removed review or tracked title had announced. */
export const forget = (tx: Tx, userId: string, titleId: string, type: "tracked" | "review") =>
	tx
		.delete(activityEvents)
		.where(
			and(
				eq(activityEvents.userId, userId),
				eq(activityEvents.titleId, titleId),
				eq(activityEvents.type, type),
			),
		);
