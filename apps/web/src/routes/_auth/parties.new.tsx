import { createFileRoute } from "@tanstack/react-router";

import { CreateForm } from "@/features/parties/forms";
import { PartyFormPage } from "@/features/parties/parties-page";

export const Route = createFileRoute("/_auth/parties/new")({
	component: () => (
		<PartyFormPage title="Start a party">
			<CreateForm />
		</PartyFormPage>
	),
});
