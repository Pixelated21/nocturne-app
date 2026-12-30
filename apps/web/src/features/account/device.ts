// Edge and Chrome both claim to be Safari, and Android claims to be Linux: order matters.
const browsers: [RegExp, string][] = [
	[/Edg(e|A|iOS)?\//, "Edge"],
	[/Firefox\/|FxiOS\//, "Firefox"],
	[/Chrome\/|CriOS\//, "Chrome"],
	[/Safari\//, "Safari"],
];
const systems: [RegExp, string][] = [
	[/iPhone|iPad|iPod/, "iOS"],
	[/Android/, "Android"],
	[/Windows/, "Windows"],
	[/Macintosh|Mac OS X/, "macOS"],
	[/Linux/, "Linux"],
];

/** "Chrome on macOS". Only a label to tell one's own sessions apart. */
export function deviceName(userAgent: string | null) {
	const match = (list: [RegExp, string][]) => list.find(([pattern]) => pattern.test(userAgent ?? ""))?.[1];
	const browser = match(browsers);
	const system = match(systems);
	if (!browser) return "Unknown browser";
	return system ? `${browser} on ${system}` : browser;
}
