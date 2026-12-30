import { RailSkeleton } from "@nocturne/ui/components/states";

import { Page } from "./pages";

export default function Loader() {
	return (
		<Page>
			<RailSkeleton page label="Loading page" />
		</Page>
	);
}
