/** One real call of each kind, for an operator. Tests never run this. */
import { createCatalog } from "../apps/server/src/modules/catalog/catalog";

const apiKey = process.env.TMDB_API_KEY?.trim();
if (!apiKey) {
	console.warn("SKIPPED: smoke:tmdb needs TMDB_API_KEY. Live catalogue mode is NOT verified.");
	process.exit(0);
}
const catalog = createCatalog({ mode: "live", apiKey, log: (entry) => console.error(JSON.stringify(entry)) });
function need(name: string, count: number) {
	if (!count) throw new Error(`smoke:tmdb ${name} returned nothing`);
	console.log(`smoke:tmdb ${name}: ${count}`);
}

need("trending", (await catalog.trending("movie")).items.length);
need("anime", (await catalog.browse({ type: "anime", sort: "popular", page: 1 })).items.length);
need("search", (await catalog.search({ q: "matrix", type: "all", page: 1 })).items.length);
need("film", (await catalog.details.title("movie", 603)).name.length);
need("series", (await catalog.details.title("tv", 1396)).seasons.length);
need("season", (await catalog.details.season(1396, 1)).length);
for (const region of ["US", "GB"]) {
	need(`providers ${region}`, (await catalog.details.providers("movie", 603, region)).providers.length);
}
