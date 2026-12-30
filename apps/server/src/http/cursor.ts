import { and, eq, lt, or, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { ApiError } from "./errors";

/** The last moment of year 9999. */
const latest = 253_402_300_799_999;

/** `<milliseconds>_<uuid>`: where a newest-first page ended. */
export const cursorPattern = "^[0-9]{1,15}_[0-9a-f-]{36}$";

/**
 * Rows older than the cursor. Keyed on the row, not on a count, so rows that
 * arrive while somebody is reading never shift the next page.
 */
export function olderThan(cursor: string | undefined, at: AnyPgColumn, id: AnyPgColumn): SQL | undefined {
	if (!cursor) return undefined;
	const [ms, last = ""] = cursor.split("_");
	if (Number(ms) > latest) throw new ApiError("VALIDATION", "That page does not exist.");
	const when = new Date(Number(ms));
	return or(lt(at, when), and(eq(at, when), lt(id, last)));
}

export function pageOf<T extends { id: string; createdAt: Date }>(rows: T[], limit: number) {
	const last = rows.length > limit ? rows[limit - 1] : undefined;
	return {
		rows: rows.slice(0, limit),
		nextCursor: last ? `${last.createdAt.getTime()}_${last.id}` : null,
	};
}
