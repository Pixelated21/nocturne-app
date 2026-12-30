/** For the rollback rehearsal only: lists one more migration in Drizzle's journal. */
export {};

const [path, tag] = process.argv.slice(2);
if (!path || !tag) throw new Error("usage: add-journal-entry.ts <journal> <tag>");
const journal = (await Bun.file(path).json()) as {
	entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
};
const last = journal.entries.at(-1);
if (!last) throw new Error("empty journal");
journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag });
await Bun.write(path, JSON.stringify(journal, null, 2));
