import type { ImportCandidate } from "@nocturne/server/imports";

export const titled = (name: string, year: number | null) => (year ? `${name}, ${year}` : name);

/** Two choices never read the same: the release date and length, then a number. */
export function choiceLabels(candidates: ImportCandidate[]) {
	const count = (labels: string[], label: string) => labels.filter((other) => other === label).length;
	const plain = candidates.map((c) => titled(c.name, c.year));
	const detailed = candidates.map((c, i) => {
		const base = plain[i] as string;
		if (count(plain, base) < 2) return base;
		const detail = [c.releaseDate && `released ${c.releaseDate}`, c.runtime && `${c.runtime} min`];
		return [base, ...detail].filter(Boolean).join(", ");
	});
	return detailed.map((label, i) =>
		count(detailed, label) < 2 ? label : `${label} (${detailed.slice(0, i + 1).filter((l) => l === label).length})`,
	);
}
