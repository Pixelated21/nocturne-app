/**
 * Derives packages/db/seed/anime-map.json from Fribb/anime-lists (ODbL 1.0):
 * AniList id → TMDB id, with the season and episode offset where known.
 * Run: `bun scripts/build-anime-map.ts [commit]`. No AniList host is contacted.
 */
import type { AnimeTarget } from "../apps/server/src/modules/imports/types";

type Entry = {
	anilist_id?: number;
	themoviedb_id?: { tv?: number; movie?: number[] | number };
	season?: { tmdb?: number; tvdb?: number };
	episode_offset?: { tmdb?: number };
};

export function buildMap(list: Entry[]) {
	const map: Record<string, AnimeTarget> = {};
	for (const { anilist_id: id, themoviedb_id: tmdb, season, episode_offset: offset } of list) {
		// The first entry with a TMDB id wins: the list is in AniDB order, main works first.
		if (!id || !tmdb || map[id]) continue;
		const movies = [tmdb.movie ?? []].flat();
		if (tmdb.tv) {
			map[id] = {
				tv: tmdb.tv,
				...(season?.tmdb !== undefined && { s: season.tmdb }),
				...(offset?.tmdb !== undefined && { o: offset.tmdb }),
			};
		} else if (movies.length) map[id] = { movie: movies };
	}
	return map;
}

if (import.meta.main) {
	const repo = "Fribb/anime-lists";
	const get = async (url: string) => {
		const response = await fetch(url, { headers: { "user-agent": "nocturne-build" } });
		if (!response.ok) throw new Error(`${url} answered ${response.status}`);
		return response.json();
	};
	const commit: string =
		process.argv[2] ?? ((await get(`https://api.github.com/repos/${repo}/commits/master`)) as { sha: string }).sha;
	const list = (await get(`https://raw.githubusercontent.com/${repo}/${commit}/anime-list-full.json`)) as Entry[];
	const entries = buildMap(list);
	const out = {
		name: "Nocturne anime map",
		license: "ODbL-1.0",
		notice:
			"This database is derived from Fribb/anime-lists and is made available under the Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/",
		source: `https://github.com/${repo}`,
		commit,
		entries,
	};
	await Bun.write(new URL("../packages/db/seed/anime-map.json", import.meta.url), `${JSON.stringify(out)}\n`);
	console.log(`${Object.keys(entries).length} of ${list.length} entries written from ${commit}`);
}
