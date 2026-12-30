import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { healthQuery } from "@/features/health/queries";
import { Landing } from "@/features/landing/landing";

export const Route = createFileRoute("/")({
	// The landing page must render even when the API is down, so this never throws.
	loader: ({ context }) => context.queryClient.prefetchQuery(healthQuery()),
	component: Home,
});

function Home() {
	const { data } = useQuery(healthQuery());
	return (
		<div data-api-version={data?.version}>
			<Landing />
		</div>
	);
}
