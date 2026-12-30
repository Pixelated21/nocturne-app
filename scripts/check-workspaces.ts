import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Glob } from "bun";

/** Lists workspaces that `vp run -r check-types` would silently skip. */
export async function findWorkspaceProblems(root: string): Promise<string[]> {
	const readJson = async (path: string) => JSON.parse(await readFile(path, "utf8"));
	const { workspaces } = await readJson(join(root, "package.json"));
	const patterns: string[] = Array.isArray(workspaces) ? workspaces : workspaces.packages;

	const manifests: string[] = [];
	for (const pattern of patterns) {
		const glob = new Glob(`${pattern}/package.json`);
		for await (const path of glob.scan({ cwd: root })) manifests.push(path);
	}
	if (manifests.length === 0) return ["no workspaces found"];

	const problems: string[] = [];
	for (const path of manifests.sort()) {
		const { name, scripts } = await readJson(join(root, path));
		const script: string | undefined = scripts?.["check-types"];
		if (!script) problems.push(`${name} has no check-types script`);
		else if (!/(^|\s)tsc\s/.test(script)) problems.push(`${name} check-types does not run tsc`);
	}
	return problems;
}
