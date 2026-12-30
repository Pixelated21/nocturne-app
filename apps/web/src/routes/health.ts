import { parseWebEnv } from "@nocturne/env/server";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/health")({
	server: {
		handlers: {
			GET: () => {
				try {
					parseWebEnv(process.env);
				} catch (error) {
					console.error((error as Error).message);
					return Response.json({ ok: false }, { status: 503 });
				}
				return Response.json({ ok: true });
			},
		},
	},
});
