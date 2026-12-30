/** S06.1: every status transition of ARCHITECTURE.md section 4. */
import { describe, expect, test } from "bun:test";

import { applyTracking, offersCompletion, type Status, statuses, type Tracking } from "./rules";

const today = "2026-12-26";
const row = (status: Status, more: Partial<Tracking> = {}): Tracking => ({
	status,
	rating: null,
	notes: null,
	startedOn: null,
	completedOn: null,
	...more,
});

describe("S06.1 applyTracking", () => {
	test("an untracked title without a status starts as want", () => {
		expect(applyTracking(null, { rating: 8 }, today).next).toEqual(row("want", { rating: 8 }));
	});

	for (const from of [null, ...statuses]) {
		for (const to of statuses) {
			test(`${from ?? "untracked"} to ${to}`, () => {
				const before = from
					? row(from, {
							startedOn: "2026-01-02",
							completedOn: from === "completed" ? "2026-02-03" : null,
						})
					: null;
				const { next, fillAired } = applyTracking(before, { status: to }, today);
				expect(next.status).toBe(to);
				// Only entering completed fills the aired episodes.
				expect(fillAired).toBe(to === "completed" && from !== "completed");
				expect(next.completedOn).toBe(
					to !== "completed" ? null : from === "completed" ? "2026-02-03" : today,
				);
				const started = from ? "2026-01-02" : to === "watching" ? today : null;
				expect(next.startedOn).toBe(started);
			});
		}
	}

	test("completing an already tracked title sets the completion date (D9)", () => {
		expect(applyTracking(row("want"), { status: "completed" }, today).next.completedOn).toBe(today);
	});

	test("completed twice keeps the first date and fills nothing again", () => {
		const first = applyTracking(null, { status: "completed" }, "2026-03-04").next;
		const second = applyTracking(first, { status: "completed" }, today);
		expect(second.next.completedOn).toBe("2026-03-04");
		expect(second.fillAired).toBe(false);
	});

	test("going back from completed clears the date, and completing again sets a new one", () => {
		const done = row("completed", { completedOn: "2026-02-03" });
		const back = applyTracking(done, { status: "watching" }, today).next;
		expect(back).toMatchObject({ status: "watching", completedOn: null, startedOn: today });
		expect(applyTracking(back, { status: "completed" }, "2027-01-01").next.completedOn).toBe(
			"2027-01-01",
		);
	});

	test("fields that were not sent stay; null clears rating and notes", () => {
		const before = row("on_hold", { rating: 6, notes: "n" });
		expect(applyTracking(before, { rating: 9 }, today).next).toEqual({ ...before, rating: 9 });
		expect(applyTracking(before, { rating: null, notes: null }, today).next).toEqual(
			row("on_hold"),
		);
	});

	test("the first watched episode moves want, or nothing, to watching", () => {
		for (const before of [null, row("want")]) {
			expect(applyTracking(before, { watched: true }, today).next).toMatchObject({
				status: "watching",
				startedOn: today,
			});
		}
	});

	test("watching an episode never changes another status", () => {
		for (const status of ["watching", "completed", "on_hold", "dropped"] as const) {
			expect(applyTracking(row(status), { watched: true }, today).next.status).toBe(status);
		}
	});

	test("completion is offered, never applied, when an ended show is fully watched", () => {
		const show = { upstreamStatus: "Ended", episodeCount: 10, watched: 10 };
		expect(offersCompletion("watching", show)).toBe(true);
		expect(offersCompletion("watching", { ...show, upstreamStatus: "Canceled" })).toBe(true);
		expect(offersCompletion("completed", show)).toBe(false);
		expect(offersCompletion("watching", { ...show, watched: 9 })).toBe(false);
		expect(offersCompletion("watching", { ...show, upstreamStatus: "Returning Series" })).toBe(
			false,
		);
		expect(offersCompletion("watching", { ...show, episodeCount: null })).toBe(false);
	});
});
