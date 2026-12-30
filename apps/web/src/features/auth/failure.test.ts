import { expect, test } from "bun:test";

import { describeAuthFailure } from "./failure";

test("a 429 carries the countdown and a 401 does not say which part was wrong", () => {
	expect(describeAuthFailure({ status: 429, error: { retryAfter: 42 } })).toEqual({
		message: "Too many attempts.",
		retryAfter: 42,
	});
	expect(describeAuthFailure({ status: 401, message: "Invalid email" }).message).toBe(
		"That email and password do not match.",
	);
	expect(describeAuthFailure({ status: 500, message: "select *" }).message).toBe(
		"Something went wrong. Try again.",
	);
});
