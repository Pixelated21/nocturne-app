import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";

export function useSignOut() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	return async () => {
		const { error } = await authClient.signOut();
		if (error) {
			toast.error("You are still signed in. Try signing out again.");
			return;
		}
		await navigate({ to: "/login" });
		queryClient.clear();
	};
}
