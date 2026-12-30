import { describe, expect, test } from "bun:test";

import { signClientAddress } from "../../packages/env/src/client-address";
import { proxySecret, startStack } from "../support/server";

const password = "correct-horse-battery";
type Stack = Awaited<ReturnType<typeof startStack>>;

/** Exhausts the sign-in limit, sending a different forged header each time. */
async function statusesWith(
	stack: Stack,
	fixed: Record<string, string>,
	forged: (i: number) => Record<string, string>,
) {
	const statuses: number[] = [];
	for (let i = 0; i < 11; i++) {
		const response = await stack.call("/api/auth/sign-in/email", {
			body: { email: `f-${i}-${Math.random()}@example.test`, password },
			headers: { ...fixed, ...forged(i) },
		});
		statuses.push(response.status);
	}
	return statuses;
}

const limitedAtEleven = [...Array<number>(10).fill(401), 429];

async function withStack(env: Record<string, string>, run: (stack: Stack) => Promise<void>) {
	const stack = await startStack(env);
	try {
		await run(stack);
	} finally {
		await stack.stop();
	}
}

const forged = (trusted: string) => (i: number) => {
	const ip = `192.0.2.${i + 1}`;
	return Object.fromEntries(
		Object.entries({
			"x-forwarded-for": ip,
			"x-real-ip": ip,
			"cf-connecting-ip": ip,
			forwarded: `for=${ip}`,
			"x-nocturne-ip": ip,
			"x-nocturne-client": `${ip}|${"0".repeat(64)}`,
		}).filter(([name]) => name !== trusted),
	);
};

describe("S02.3 a client-sent forwarding header does not change the counted address", () => {
	for (const header of ["x-real-ip", "cf-connecting-ip"]) {
		test(`TRUSTED_IP_HEADER=${header}`, async () => {
			await withStack({ TRUSTED_IP_HEADER: header }, async (stack) => {
				const fixed = { [header]: "203.0.113.5" };
				expect(await statusesWith(stack, fixed, forged(header))).toEqual(limitedAtEleven);
			});
		}, 60_000);
	}

	test("TRUSTED_IP_HEADER unset (development) counts the socket address", async () => {
		await withStack({ NODE_ENV: "development", TRUSTED_IP_HEADER: "" }, async (stack) => {
			expect(await statusesWith(stack, {}, forged(""))).toEqual(limitedAtEleven);
		});
	}, 60_000);

	test("an address signed by the web server is counted instead of the web container's", async () => {
		await withStack({}, async (stack) => {
			const web = { "x-real-ip": "203.0.113.6" };
			const signed = () => ({
				"x-nocturne-client": signClientAddress("203.0.113.7", proxySecret),
			});
			expect(await statusesWith(stack, web, signed)).toEqual(limitedAtEleven);
			// The web container's own address still has its full allowance.
			expect((await statusesWith(stack, web, () => ({})))[0]).toBe(401);
		});
	}, 60_000);
});
