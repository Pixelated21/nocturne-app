/**
 * A local stand-in for api.themoviedb.org with its response shapes. Nothing in the
 * tests reaches the real service. The search text picks the misbehaviour.
 */
export const fakeKeys = {
	v3: "0123456789abcdef0123456789abcdef",
	bearer: "eyJhbGciOiJIUzI1NiJ9.eyJmYWtlIjp0cnVlfQ.c2lnbmF0dXJl",
};

export type Seen = {
	path: string;
	params: URLSearchParams;
	authorization: string | null;
};

const movie = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
	id,
	title,
	original_title: title,
	original_language: "en",
	overview: `${title} overview.`,
	poster_path: null,
	release_date: "2024-05-01",
	genre_ids: [18],
	adult: false,
	...extra,
});
const tv = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
	id,
	name,
	original_name: name,
	original_language: "en",
	overview: `${name} overview.`,
	poster_path: null,
	first_air_date: "2023-02-01",
	genre_ids: [18],
	...extra,
});

export const data = {
	movie: [
		movie(1396, "The Mirror Film"),
		movie(2, "Western Cartoon Film", { genre_ids: [16] }),
		movie(3, "Tokyo Ink Film", { genre_ids: [16], original_language: "ja" }),
		movie(4, "Japanese Drama Film", { original_language: "ja" }),
		movie(5, "Adult Film", { adult: true }),
	],
	tv: [
		tv(1396, "The Chemistry Series"),
		tv(12, "Western Cartoon Series", { genre_ids: [16] }),
		tv(13, "Tokyo Ink Series", { genre_ids: [16], original_language: "ja" }),
	],
};

const episode = (episode_number: number, name: string, air_date: string) => ({
	episode_number,
	name,
	air_date,
	runtime: 45,
});
/** Season 1 has one episode still to air; season 2 is long enough for the number grid. */
const seasons: Record<number, ReturnType<typeof episode>[]> = {
	1: [
		episode(1, "Pilot", "2023-02-01"),
		episode(2, "Second", "2023-02-08"),
		episode(3, "Later", "2099-01-01"),
	],
	2: Array.from({ length: 30 }, (_, i) => episode(i + 1, `Part ${i + 1}`, "2024-01-01")),
};
const offer = (provider_id: number, provider_name: string) => ({
	provider_id,
	provider_name,
	logo_path: "/logo.png",
});

/** `/movie/:id`, `/tv/:id`, its seasons and watch providers. */
function detail(type: "movie" | "tv", id: number, path: string) {
	const missing = () => Response.json({ status_message: "Not found" }, { status: 404 });
	const row = data[type].find((item) => item.id === id);
	if (!row) return missing();
	const [, , , section, number] = path.split("/");
	if (section === "watch") {
		const kind = type === "tv" ? "Series" : "Film";
		return Response.json({
			id,
			results: {
				US: {
					link: `https://www.themoviedb.org/${type}/${id}/watch?locale=US`,
					flatrate: [offer(1, `${kind} Stream`)],
					ads: [offer(1, `${kind} Stream`)],
					rent: [offer(2, `${kind} Store`)],
				},
			},
		});
	}
	if (section === "season") {
		const episodes = type === "tv" ? seasons[Number(number)] : undefined;
		return episodes
			? Response.json({
					season_number: Number(number),
					name: `Season ${number}`,
					episodes,
				})
			: missing();
	}
	const image = (file_path: string, extra: Record<string, unknown> = {}) => ({
		file_path,
		iso_639_1: null,
		width: 1920,
		height: 1080,
		vote_average: 5,
		vote_count: 1,
		...extra,
	});
	return Response.json({
		...row,
		// The default backdrop may carry lettering, so only the images list is trusted.
		backdrop_path: "/lettered.jpg",
		images: {
			backdrops: [
				image("/second.jpg"),
				image("/best.jpg", { vote_average: 8 }),
				image("/english.jpg", { iso_639_1: "en", vote_average: 9 }),
				image("/small.jpg", { width: 780, height: 439, vote_average: 9 }),
				image("/square.jpg", { width: 1920, height: 1920, vote_average: 9 }),
			],
		},
		genres: (row.genre_ids as number[]).map((genre) => ({
			id: genre,
			name: "x",
		})),
		...(type === "movie"
			? { runtime: 101, status: "Released" }
			: {
					status: "Returning Series",
					number_of_seasons: 2,
					number_of_episodes: 33,
					seasons: [1, 2].map((n) => ({
						season_number: n,
						name: `Season ${n}`,
						episode_count: seasons[n]?.length,
						air_date: "2023-02-01",
					})),
				}),
	});
}

type Behaviour = (request: Request, seen: Seen) => Response | undefined;

export function startFakeTmdb({ port = 0, hangMs = 3000, slowMs = 100 } = {}) {
	const seen: Seen[] = [];
	const state: { behave?: Behaviour; delayMs: number } = { delayMs: 0 };

	const page = (results: unknown[], number: number, total = 1) =>
		Response.json({
			page: number,
			results,
			total_pages: total,
			total_results: results.length,
		});

	const server = Bun.serve({
		port,
		hostname: "127.0.0.1",
		async fetch(request) {
			const url = new URL(request.url);
			const entry = {
				path: url.pathname.replace(/^\/3/, ""),
				params: url.searchParams,
				authorization: request.headers.get("authorization"),
			};
			seen.push(entry);
			const scripted = state.behave?.(request, entry);
			if (scripted) return scripted;

			const key = url.searchParams.get("api_key");
			if (key !== fakeKeys.v3 && entry.authorization !== `Bearer ${fakeKeys.bearer}`) {
				return Response.json({ status_message: "Invalid API key" }, { status: 401 });
			}
			const q = url.searchParams.get("query") ?? "";
			if (q.includes("boom")) return new Response("upstream broke", { status: 500 });
			if (q.includes("ratelimit")) {
				return new Response("slow down", {
					status: 429,
					headers: { "retry-after": "1" },
				});
			}
			if (q.includes("hang")) await Bun.sleep(hangMs);
			if (q.includes("slowold")) await Bun.sleep(slowMs);
			if (state.delayMs) await Bun.sleep(state.delayMs);

			const number = Number(url.searchParams.get("page") ?? 1);
			const [, group, kind] = entry.path.split("/");
			if ((group === "movie" || group === "tv") && kind)
				return detail(group, Number(kind), entry.path);
			if (group === "search") {
				if (q.includes("nothing")) return page([], number, 0);
				// Every other search also finds one film named after the words, so a test can tell them apart.
				const named = movie(900, `Result for ${q}`);
				if (kind === "movie") return page([named, ...data.movie], number);
				if (kind === "tv") return page(data.tv, number);
				return page(
					[
						{ ...named, media_type: "movie" },
						...data.movie.map((m) => ({ ...m, media_type: "movie" })),
						...data.tv.map((s) => ({ ...s, media_type: "tv" })),
						{ id: 77, media_type: "person", name: "A Person" },
					],
					number,
				);
			}
			const type =
				(group === "trending" || group === "discover") && (kind === "movie" || kind === "tv")
					? kind
					: null;
			if (!type) return Response.json({ status_message: "Not found" }, { status: 404 });
			// Like any upstream, discover may return more than asked for: the client
			// must not trust the filters alone.
			const rows =
				number === 1
					? data[type]
					: [
							type === "movie"
								? movie(number * 100, `Film page ${number}`)
								: tv(number * 100, `Series page ${number}`),
						];
			return page(rows, number, 3);
		},
	});

	return {
		url: `http://127.0.0.1:${server.port}/3`,
		seen,
		state,
		stop: () => server.stop(true),
	};
}
