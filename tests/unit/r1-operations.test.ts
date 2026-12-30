/** R1 findings M2 and M3: what the deploy documents and ignore files must say. */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

describe("M2 one server at a time", () => {
	test.each(["docs/ARCHITECTURE.md", "docs/RUNBOOK.md"])("%s requires one replica, stop-first and the limit", (path) => {
		const text = read(path);
		expect(text).toMatch(/1 replica|one replica/i);
		expect(text).toMatch(/update and rollback order `stop-first`/i);
		expect(text).toContain("512 MB");
	});
});

describe("M3 database dumps stay out of git and images", () => {
	test("git ignores a dump and a partial dump", () => {
		for (const file of ["nocturne-2026-12-27.dump", "nocturne.dump.part", "backups/a.dump"]) {
			const { exitCode } = Bun.spawnSync(["git", "check-ignore", "-q", "--no-index", file], { cwd: root });
			expect([file, exitCode]).toEqual([file, 0]);
		}
	});

	test("the image build ignores them", () => {
		const lines = read(".dockerignore").split("\n");
		expect(lines).toContain("**/*.dump");
		expect(lines).toContain("**/*.dump.part");
	});

	test("the runbook writes them outside the repository", () => {
		const lines = read("docs/RUNBOOK.md").split("\n").filter((line) => /backup\.sh|restore\.sh .*\.dump/.test(line) && line.startsWith("sh "));
		expect(lines.length).toBeGreaterThan(0);
		for (const line of lines) expect(line).toContain('"$HOME/nocturne-backups/');
	});
});
