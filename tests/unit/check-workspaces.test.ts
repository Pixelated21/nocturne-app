import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { findWorkspaceProblems } from "../../scripts/check-workspaces";

const temporary: string[] = [];

async function fixture(packages: Record<string, object>) {
	const root = await mkdtemp(join(tmpdir(), "workspaces-"));
	temporary.push(root);
	await writeFile(
		join(root, "package.json"),
		JSON.stringify({ workspaces: { packages: ["apps/*"] } }),
	);
	for (const [name, manifest] of Object.entries(packages)) {
		await mkdir(join(root, "apps", name), { recursive: true });
		await writeFile(join(root, "apps", name, "package.json"), JSON.stringify(manifest));
	}
	return root;
}

afterEach(async () => {
	for (const root of temporary.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("check-workspaces", () => {
	test("a workspace without check-types is reported", async () => {
		const root = await fixture({
			good: { name: "good", scripts: { "check-types": "tsc --noEmit" } },
			bad: { name: "bad", scripts: { build: "true" } },
		});
		expect(await findWorkspaceProblems(root)).toEqual(["bad has no check-types script"]);
	});

	test("a check-types script that does not run tsc is reported", async () => {
		const root = await fixture({ fake: { name: "fake", scripts: { "check-types": "true" } } });
		expect(await findWorkspaceProblems(root)).toEqual(["fake check-types does not run tsc"]);
	});

	test("a repository with no workspaces is a problem, not a pass", async () => {
		const root = await fixture({});
		expect(await findWorkspaceProblems(root)).toEqual(["no workspaces found"]);
	});

	test("every workspace in this repository has check-types", async () => {
		expect(await findWorkspaceProblems(resolve(import.meta.dir, "../.."))).toEqual([]);
	});
});
