/**
 * ICE servers for a party (ARCHITECTURE.md section 10). STUN only unless a relay
 * is handed in, and then behind the brakes of section 10.3: nothing is issued
 * until the month's usage has been read, and at the budget, or after two failed
 * reads, issuing stops and live credentials are revoked. No relay client ships
 * yet, so TURN_ENABLED stays false.
 */
export type IceServer = { urls: string; username?: string; credential?: string };

export type Relay = {
	issue(ttlSeconds: number): Promise<{ id: string; iceServers: IceServer[] }>;
	revoke(id: string): Promise<void>;
	/** Bytes relayed this month, on the whole account. */
	usedBytes(): Promise<number>;
};

export type IceAnswer = { iceServers: IceServer[]; iceTransportPolicy: "all" | "relay"; relay: boolean };

export const stunServers: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];
export const monthlyBudgetBytes = 500e9;
export const maxLiveCredentials = 20;
const ttlSeconds = 3600;
const pollEveryMs = 5 * 60_000;

type Issued = { expires: number; made: ReturnType<Relay["issue"]> };

export function createIce({
	relay,
	log,
	now = Date.now,
}: {
	relay?: Relay;
	log: (error: unknown) => void;
	now?: () => number;
}) {
	/** One per member of a party; a pending one already counts against the cap. */
	const live = new Map<string, Issued>();
	const unrevoked = new Set<string>();
	let issuing = false;
	let failures = 0;
	let timer: ReturnType<typeof setInterval> | null = null;

	const stunOnly = (): IceAnswer => ({ iceServers: stunServers, iceTransportPolicy: "all", relay: false });

	async function revoke(id: string) {
		unrevoked.add(id);
		try {
			await relay?.revoke(id);
			unrevoked.delete(id);
		} catch (error) {
			// Tried again at the next poll.
			log(error);
		}
	}

	async function halt() {
		issuing = false;
		const held = [...live.values()];
		live.clear();
		const made = await Promise.allSettled(held.map((each) => each.made));
		const ids = made.flatMap((each) => (each.status === "fulfilled" ? [each.value.id] : []));
		await Promise.all([...new Set([...unrevoked, ...ids])].map(revoke));
	}

	async function poll() {
		if (!relay) return;
		try {
			const used = await relay.usedBytes();
			failures = 0;
			if (used >= monthlyBudgetBytes) await halt();
			else issuing = true;
		} catch (error) {
			log(error);
			if (++failures >= 2) await halt();
		}
	}

	return {
		poll,

		start() {
			if (!relay || timer) return;
			void poll();
			timer = setInterval(() => void poll(), pollEveryMs);
			timer.unref?.();
		},

		stop() {
			if (timer) clearInterval(timer);
			timer = null;
		},

		/** The caller has already checked that this is a member of an open party. */
		async servers(who: { partyId: string; userId: string; live: boolean; forceRelay: boolean }): Promise<IceAnswer> {
			if (!relay || !issuing || !who.live) return stunOnly();
			const at = now();
			for (const [key, each] of live) if (each.expires <= at) live.delete(key);
			const key = `${who.partyId}:${who.userId}`;
			let held = live.get(key);
			// Handed out again while it has a while to run.
			if (!held || held.expires - at < pollEveryMs) {
				if (!held && live.size >= maxLiveCredentials) return stunOnly();
				if (held) void held.made.then(({ id }) => revoke(id)).catch(() => null);
				held = { expires: at + ttlSeconds * 1000, made: relay.issue(ttlSeconds) };
				live.set(key, held);
			}
			try {
				const { iceServers } = await held.made;
				// Halted while it was being made: `halt` revokes it.
				if (!issuing) return stunOnly();
				return {
					iceServers: [...stunServers, ...iceServers],
					iceTransportPolicy: who.forceRelay ? "relay" : "all",
					relay: true,
				};
			} catch (error) {
				log(error);
				if (live.get(key) === held) live.delete(key);
				return stunOnly();
			}
		},
	};
}

export type Ice = ReturnType<typeof createIce>;
