import { createFileRoute, notFound } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Development only. The import is removed from production builds, where this route is a 404.
const Preview = import.meta.env.DEV ? lazy(() => import("@/preview/screens")) : null;

export const Route = createFileRoute("/design/$screen")({
	beforeLoad: () => {
		if (!import.meta.env.DEV) throw notFound();
	},
	component: DesignPreview,
});

function DesignPreview() {
	const { screen } = Route.useParams();
	return Preview ? (
		<Suspense fallback={null}>
			<Preview screen={screen} />
		</Suspense>
	) : null;
}
