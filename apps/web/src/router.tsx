import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import Loader from "./components/loader";
import { ErrorPage, NotFoundPage } from "./components/pages";
import { getNonce } from "./lib/nonce";
import { leaveEndedSession } from "./lib/session-ended";
import { routeTree } from "./routeTree.gen";

/** Called once per server request: each visitor gets their own QueryClient. */
export const getRouter = () => {
	const onError = (error: unknown) => leaveEndedSession(queryClient, error);
	// "always": offline requests fail and offer a retry instead of pausing on a skeleton.
	const queryClient: QueryClient = new QueryClient({
		queryCache: new QueryCache({ onError }),
		mutationCache: new MutationCache({ onError }),
		defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } },
	});
	const router = createTanStackRouter({
		routeTree,
		scrollRestoration: true,
		defaultPreloadStaleTime: 0,
		context: { queryClient },
		defaultPendingComponent: () => <Loader />,
		defaultNotFoundComponent: NotFoundPage,
		defaultErrorComponent: ErrorPage,
		ssr: { nonce: getNonce() },
	});
	setupRouterSsrQueryIntegration({ router, queryClient });

	return router;
};

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
