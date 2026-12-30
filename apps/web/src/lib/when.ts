const relative = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

/** "5 minutes ago", "yesterday", and a date after a week. */
export function when(iso: string, now = Date.now()) {
	const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
	if (minutes < 1) return "Just now";
	if (minutes < 60) return relative.format(-minutes, "minute");
	if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), "hour");
	if (minutes < 10_080) return relative.format(-Math.floor(minutes / 1440), "day");
	return date.format(new Date(iso));
}
