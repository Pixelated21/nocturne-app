import { seasonLabel } from "../../lib/seasons";
import type { TitleView } from "@nocturne/server/titles";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";

/** A social card needs a full image address, also for art served by this site. */
const siteOrigin = createIsomorphicFn()
	.server(() => process.env.PUBLIC_ORIGIN ?? getRequestUrl().origin)
	.client(() => window.location.origin);

/** Page title, description and social card for a title or one of its seasons. */
export function titleHead(title: TitleView | null | undefined, season?: number) {
	const year = title?.releaseDate?.slice(0, 4);
	const name = !title
		? "Title"
		: title.unavailable
			? "Details unavailable"
			: season !== undefined
				? `${title.name}, ${seasonLabel(season)}`
				: `${title.name}${year ? ` (${year})` : ""}`;
	const description =
		title?.overview.slice(0, 200) || "Track, rate and list this title on Nocturne.";
	const image = new URL(title?.poster ?? "/og.jpg", siteOrigin()).href;
	const full = `${name} · Nocturne`;
	return {
		meta: [
			{ title: full },
			{ name: "description", content: description },
			{ property: "og:title", content: full },
			{ property: "og:description", content: description },
			{ property: "og:image", content: image },
		],
	};
}
