import type { ActivityItem, Scope } from "@nocturne/server/activity";

const statuses = {
	want: (name: string) => `wants to watch ${name}`,
	watching: (name: string) => `is watching ${name}`,
	completed: (name: string) => `finished ${name}`,
	on_hold: (name: string) => `put ${name} on hold`,
	dropped: (name: string) => `dropped ${name}`,
};

export function sentence(item: ActivityItem) {
	if (item.type === "list") return `made the list ${item.list?.name ?? ""}`;
	const name = item.title?.name ?? "a title that is no longer available";
	if (item.type === "review") return `reviewed ${name}`;
	if (item.action === "rating") return `rated ${name} ${item.rating}/10`;
	if (item.action === "episodes") {
		const at = `${item.season === 0 ? "specials" : `season ${item.season}`}, episode ${item.episode}`;
		return item.count === 1
			? `watched ${name}, ${at}`
			: `watched ${item.count} episodes of ${name}, up to ${at}`;
	}
	return statuses[item.status ?? "want"](name);
}

/** The title if there is one; otherwise the person, or the reader's own lists. */
export function target(item: ActivityItem, scope: Scope) {
	if (item.title) return `/title/${item.title.mediaType}/${item.title.tmdbId}`;
	if (scope === "me" && item.type === "list") return "/lists";
	return `/u/${item.handle}`;
}
