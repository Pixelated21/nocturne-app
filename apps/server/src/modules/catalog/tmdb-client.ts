/**
 * The only code that talks to TMDB (ARCHITECTURE.md section 6.3). The key never
 * leaves this file: errors and logs carry the endpoint path and a status, never a
 * URL, a header or an upstream body.
 */
import { ApiError } from "../../http/errors";

export type TmdbOptions = {
	apiKey: string;
	apiUrl: string;
	timeoutMs: number;
	now: () => number;
	log: (entry: Record<string, unknown>) => void;
};

const maxEntries = 500;
const maxConcurrent = 10;
const perSecond = 20;

export const unavailable = (retryAfter?: number) =>
	new ApiError("CATALOG_UNAVAILABLE", "The catalogue did not respond. Try again.", {
		...(retryAfter !== undefined && { retryAfter }),
	});

/** Holds calls to at most `maxConcurrent` at once and `perSecond` started each second. */
function createGate() {
	let active = 0;
	const starts: number[] = [];
	return async function gate<T>(work: () => Promise<T>): Promise<T> {
		for (;;) {
			const at = performance.now();
			while (starts.length && at - (starts[0] as number) >= 1000) starts.shift();
			if (active < maxConcurrent && starts.length < perSecond) break;
			await Bun.sleep(20);
		}
		active++;
		starts.push(performance.now());
		try {
			return await work();
		} finally {
			active--;
		}
	};
}

export function createTmdbClient({ apiKey, apiUrl, timeoutMs, now, log }: TmdbOptions) {
	// A v4 read token is a JWT and goes in a header; a v3 key only works as `api_key`.
	const bearer = apiKey.includes(".");
	const cache = new Map<string, { until: number; value: unknown }>();
	const inFlight = new Map<string, Promise<unknown>>();
	const gate = createGate();
	let pausedUntil = 0;

	async function request(path: string, params: Record<string, string>) {
		const url = new URL(`${apiUrl}${path}`);
		url.search = new URLSearchParams(params).toString();
		if (!bearer) url.searchParams.set("api_key", apiKey);

		const fail = (reason: string, status?: number) => {
			log({ level: "warn", source: "tmdb", path, reason, status });
		};
		for (let attempt = 1; ; attempt++) {
			const paused = pausedUntil - now();
			if (paused > 0) throw unavailable(Math.ceil(paused / 1000));
			let status: number | undefined;
			try {
				const response = await gate(() =>
					fetch(url, {
						headers: {
							accept: "application/json",
							...(bearer && { authorization: `Bearer ${apiKey}` }),
						},
						redirect: "error",
						signal: AbortSignal.timeout(timeoutMs),
					}),
				);
				status = response.status;
				if (status === 429) {
					const wait = Math.min(60, Math.max(1, Number(response.headers.get("retry-after")) || 1));
					pausedUntil = now() + wait * 1000;
					fail("rate limited", status);
					throw unavailable(wait);
				}
				if (response.ok) return (await response.json()) as unknown;
				await response.body?.cancel();
				fail("upstream status", status);
				if (status === 404) throw new ApiError("NOT_FOUND", "Not found.");
				if (status < 500) throw unavailable();
			} catch (error) {
				if (error instanceof ApiError) throw error;
				// The runtime's message can include the URL, so only its kind is logged.
				fail(error instanceof Error ? error.name : "network error", status);
				// A body that is not JSON will not improve on a second try.
				if (error instanceof SyntaxError) throw unavailable();
			}
			if (attempt === 2) throw unavailable();
		}
	}

	/** Cached for `ttlMs` (0 keeps nothing); identical calls already running are shared. Failures are not kept. */
	return function get<T>(
		path: string,
		params: Record<string, string>,
		ttlMs: number,
		read: (body: unknown) => T,
	): Promise<T> {
		const key = `${path}?${new URLSearchParams(params)}`;
		const hit = cache.get(key);
		if (hit && hit.until > now()) {
			// Re-inserted so the oldest entry is the least recently used.
			cache.delete(key);
			cache.set(key, hit);
			return Promise.resolve(hit.value as T);
		}
		const running = inFlight.get(key);
		if (running) return running as Promise<T>;

		const work = request(path, params)
			.then((body) => {
				let value: T;
				try {
					value = read(body);
				} catch {
					log({
						level: "warn",
						source: "tmdb",
						path,
						reason: "unexpected shape",
					});
					throw unavailable();
				}
				if (!ttlMs) return value;
				cache.delete(key);
				cache.set(key, { until: now() + ttlMs, value });
				if (cache.size > maxEntries) cache.delete(cache.keys().next().value as string);
				return value;
			})
			.finally(() => inFlight.delete(key));
		inFlight.set(key, work);
		return work;
	};
}
