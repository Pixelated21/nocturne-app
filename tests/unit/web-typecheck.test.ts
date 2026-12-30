import { expect, test } from "bun:test";
import { unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");

// An earlier scaffold skipped web entirely, so type errors there passed.
test("a type error in web fails the workspace typecheck", async () => {
	const probe = resolve(root, "apps/web/src/__type_error_probe.ts");
	await writeFile(probe, 'export const probe: number = "not a number";\n');
	try {
		const run = Bun.spawn(["bun", "run", "check-types"], {
			cwd: root,
			stdout: "pipe",
			stderr: "pipe",
		});
		const [out, err, code] = await Promise.all([
			new Response(run.stdout).text(),
			new Response(run.stderr).text(),
			run.exited,
		]);
		expect(code).not.toBe(0);
		expect(out + err).toContain("__type_error_probe.ts");
	} finally {
		await unlink(probe);
	}
}, 120_000);
