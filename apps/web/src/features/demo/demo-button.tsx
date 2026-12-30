import { Button } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { meQuery } from "@/features/profile/queries";
import { authClient } from "@/lib/auth-client";

import { startDemoMutation } from "./queries";

/** "Try the demo": one click, no form. A signed-in real account is asked first. */
export function DemoButton() {
	const start = useMutation(startDemoMutation());
	const session = authClient.useSession();
	const { data: me } = useQuery({ ...meQuery(), enabled: !!session.data });
	const [confirming, setConfirming] = useState(false);
	// Disabled until hydrated, so an early click is not lost.
	const [ready, setReady] = useState(false);
	useEffect(() => setReady(true), []);
	const real = !!session.data && me?.profile.kind === "user";
	const busy = start.isPending || start.isSuccess;
	return (
		<>
			<Button
				variant="default"
				size="lg"
				disabled={!ready || busy || (!!session.data && !me)}
				onClick={() => (real ? setConfirming(true) : start.mutate({}))}
			>
				{busy ? "Starting the demo" : "Try the demo"}
			</Button>
			<ConfirmDialog
				open={confirming}
				onOpenChange={setConfirming}
				title="Switch to the demo?"
				confirmLabel="Switch to the demo"
				onConfirm={() => {
					setConfirming(false);
					start.mutate({ switch: true });
				}}
			>
				This signs you out of your account here. Nothing in it changes; sign in to come back.
			</ConfirmDialog>
			{start.error ? (
				<p role="alert" className="order-last w-full text-sm font-semibold">
					{start.error.message}
				</p>
			) : null}
		</>
	);
}
