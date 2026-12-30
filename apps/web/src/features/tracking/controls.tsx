import type { TitleView } from "@nocturne/server/titles";
import { Button } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { StateBlock } from "@nocturne/ui/components/states";
import { RatingControl, StatusControl } from "@nocturne/ui/components/tracking";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { authClient } from "@/lib/auth-client";
import { useSignIn } from "@/lib/use-sign-in";

import { type TrackingChange, trackingMutation, trackingQuery } from "./queries";

/**
 * One title's tracking for whoever is looking. A visitor sees the same controls,
 * and using one asks them to sign in. `ready` is false until we know which.
 */
export function useTracking(titleId: string) {
	const session = authClient.useSession();
	const signIn = useSignIn();
	const signedIn = !!session.data;
	const query = useQuery({ ...trackingQuery(titleId), enabled: signedIn });
	const mutation = useMutation(trackingMutation(useQueryClient(), titleId));
	return {
		signedIn,
		ready: !session.isPending && (!signedIn || !query.isPending),
		failed: signedIn && query.isError,
		retry: () => void query.refetch(),
		view: signedIn ? query.data : undefined,
		save: (change: TrackingChange) => {
			if (!signedIn) return signIn();
			mutation.mutate(change);
		},
	};
}

export function TitleStatus({ titleId, variant }: { titleId: string; variant?: "default" }) {
	const { ready, failed, view, save } = useTracking(titleId);
	if (!ready || failed) return null;
	return (
		<StatusControl
			variant={variant}
			status={view?.tracking?.status ?? null}
			onChange={(status) => save({ set: view?.tracking ? { status } : { status, ifNew: true } })}
		/>
	);
}

export function CompletionOffer({ titleId }: { titleId: string }) {
	const { view, save } = useTracking(titleId);
	if (!view?.offerCompletion) return null;
	return (
		<StateBlock
			kind="info"
			label="Finished"
			title="You have watched every episode"
			actions={<Button onClick={() => save({ set: { status: "completed" } })}>Mark completed</Button>}
		>
			This series has ended. Its status stays as it is unless you change it.
		</StateBlock>
	);
}

/** Rating and removal, under the title's seasons or details. */
export function YourTracking({ title }: { title: TitleView }) {
	const { ready, failed, retry, view, save } = useTracking(title.id);
	const [confirming, setConfirming] = useState(false);
	if (failed) {
		return (
			<StateBlock
				kind="error"
				label="Error"
				title="Your tracking did not load"
				actions={<Button onClick={retry}>Try again</Button>}
			>
				Nothing has changed.
			</StateBlock>
		);
	}
	if (!ready) return null;
	const watched = Object.values(view?.watched ?? {}).flat().length;
	return (
		<section id="your-tracking" aria-label="Your tracking" className="space-y-4">
			<CompletionOffer titleId={title.id} />
			<RatingControl
				value={view?.tracking?.rating ?? null}
				onChange={(rating) => save({ set: { rating } })}
			/>
			{view?.tracking ? (
				<>
					<Button variant="ghost" onClick={() => setConfirming(true)}>
						Remove from library
					</Button>
					<ConfirmDialog
						open={confirming}
						onOpenChange={setConfirming}
						title={`Remove ${title.name}?`}
						confirmLabel="Remove"
						onConfirm={() => {
							setConfirming(false);
							save({ remove: true });
						}}
					>
						Your status, rating, notes and {watched} watched{" "}
						{watched === 1 ? "episode" : "episodes"} for this title are deleted.
					</ConfirmDialog>
				</>
			) : null}
		</section>
	);
}
