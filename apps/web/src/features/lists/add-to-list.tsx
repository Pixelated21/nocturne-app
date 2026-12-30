import { Button } from "@nocturne/ui/components/button";
import { Plus } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { authClient } from "@/lib/auth-client";
import { useSignIn } from "@/lib/use-sign-in";

// Loaded on first use: the menu library is a sixth of the script budget.
const Menu = lazy(() => import("./add-to-list-menu"));

/** The title header's "Add to list". A visitor is asked to sign in. */
export function AddToList({ titleId }: { titleId: string }) {
	const session = authClient.useSession();
	const signIn = useSignIn();
	const [wanted, setWanted] = useState(false);
	const button = (
		<Button
			variant="outline"
			aria-haspopup="menu"
			aria-expanded={false}
			disabled={session.isPending}
			onClick={() => (session.data ? setWanted(true) : signIn())}
		>
			<Plus /> Add to list
		</Button>
	);
	return wanted ? (
		<Suspense fallback={button}>
			<Menu titleId={titleId} />
		</Suspense>
	) : (
		button
	);
}
