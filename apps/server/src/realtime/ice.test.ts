import { describe, expect, test } from "bun:test";

import { createIce, maxLiveCredentials, monthlyBudgetBytes, stunServers } from "./ice";

function setup() {
	let used = 0;
	let broken = false;
	let at = 0;
	let serial = 0;
	const revoked: string[] = [];
	const ice = createIce({
		now: () => at,
		log: () => {},
		relay: {
			async issue() {
				const id = `c${++serial}`;
				return { id, iceServers: [{ urls: "turn:relay.test", username: id, credential: "x" }] };
			},
			async revoke(id) {
				revoked.push(id);
			},
			async usedBytes() {
				if (broken) throw new Error("no answer");
				return used;
			},
		},
	});
	const ask = async (userId: string, live = true) =>
		(await ice.servers({ partyId: "p", userId, live, forceRelay: false })).relay;
	return {
		ice,
		ask,
		revoked,
		issued: () => serial,
		use: (bytes: number) => {
			used = bytes;
		},
		break: (value: boolean) => {
			broken = value;
		},
		later: (ms: number) => {
			at += ms;
		},
	};
}

describe("relay brakes (S18.6, ARCHITECTURE 10.3)", () => {
	test("nothing is issued before usage has been read once", async () => {
		const it = setup();
		expect(await it.ask("a")).toBe(false);
		await it.ice.poll();
		expect(await it.ask("a")).toBe(true);
		expect(await it.ask("b", false)).toBe(false);
	});

	test("one credential per member, at most 20 valid at once, freed when they expire", async () => {
		const it = setup();
		await it.ice.poll();
		await Promise.all([it.ask("a"), it.ask("a")]);
		expect(it.issued()).toBe(1);
		const answers = await Promise.all(Array.from({ length: maxLiveCredentials + 5 }, (_, i) => it.ask(`u${i}`)));
		expect(answers.filter(Boolean)).toHaveLength(maxLiveCredentials - 1);
		it.later(3_600_000);
		expect(await it.ask("late")).toBe(true);
	});

	test("at 500 GB in the month it stops issuing and revokes what is live", async () => {
		const it = setup();
		await it.ice.poll();
		await it.ask("a");
		await it.ask("b");
		it.use(monthlyBudgetBytes);
		await it.ice.poll();
		expect(it.revoked.sort()).toEqual(["c1", "c2"]);
		expect(await it.ask("a")).toBe(false);
		expect((await it.ice.servers({ partyId: "p", userId: "a", live: true, forceRelay: true })).iceServers).toEqual(stunServers);
		expect(it.issued()).toBe(2);
	});

	test("one failed poll is tolerated; two in a row stop and revoke", async () => {
		const it = setup();
		await it.ice.poll();
		await it.ask("a");
		it.break(true);
		await it.ice.poll();
		expect([await it.ask("a"), it.revoked]).toEqual([true, []]);
		await it.ice.poll();
		expect([await it.ask("a"), it.revoked]).toEqual([false, ["c1"]]);
		it.break(false);
		await it.ice.poll();
		expect(await it.ask("a")).toBe(true);
	});
});
