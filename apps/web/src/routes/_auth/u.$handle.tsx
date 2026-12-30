import { createFileRoute } from "@tanstack/react-router";

import { ProfilePage } from "@/features/friends/profile-page";

export const Route = createFileRoute("/_auth/u/$handle")({
	component: function Profile() {
		const { handle } = Route.useParams();
		return <ProfilePage handle={handle} />;
	},
});
