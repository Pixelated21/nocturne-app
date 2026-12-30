import { createFileRoute } from "@tanstack/react-router";

import { JoinForm } from "@/features/parties/forms";
import { PartyFormPage } from "@/features/parties/parties-page";

export const Route = createFileRoute("/_auth/parties/join")({
	component: () => (
		<PartyFormPage title="Join a party">
			<JoinForm />
		</PartyFormPage>
	),
});
