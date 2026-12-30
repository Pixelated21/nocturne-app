import { createFileRoute } from "@tanstack/react-router";

import { PartyRoomPage } from "@/features/parties/room-page";

export const Route = createFileRoute("/_auth/party/$id")({
	component: function Party() {
		const { id } = Route.useParams();
		return <PartyRoomPage key={id} id={id} />;
	},
});
