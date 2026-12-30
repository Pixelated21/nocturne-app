import type { Person, Relation } from "@nocturne/server/friends";
import { Button } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { actionsFor, type FriendAction, friendMutation } from "./queries";

const labels: Record<FriendAction, string> = {
	add: "Add",
	accept: "Accept",
	dismiss: "Decline",
	unfriend: "Unfriend",
	block: "Block",
	unblock: "Unblock",
};

/** The buttons one relation allows. `block` is left off where strangers are listed. */
export function PersonActions({
	person,
	relation,
	block = true,
}: {
	person: Person;
	relation: Relation;
	block?: boolean;
}) {
	const mutation = useMutation(friendMutation(useQueryClient()));
	const [confirming, setConfirming] = useState<"unfriend" | "block" | null>(null);
	const label = (action: FriendAction) =>
		action === "dismiss" && relation === "outgoing" ? "Cancel request" : labels[action];
	const run = (action: FriendAction) => mutation.mutate({ action, person });
	const shown = actionsFor[relation].filter((action) => block || action !== "block");

	return (
		<>
			{shown.map((action, index) => (
				<Button
					key={action}
					variant={
						index === 0 && (action === "add" || action === "accept") ? "default" : "ghost"
					}
					aria-label={`${label(action)} @${person.handle}`}
					disabled={mutation.isPending}
					onClick={() =>
						action === "unfriend" || action === "block" ? setConfirming(action) : run(action)
					}
				>
					{label(action)}
				</Button>
			))}
			<ConfirmDialog
				open={confirming !== null}
				onOpenChange={(open) => (open ? null : setConfirming(null))}
				title={`${confirming === "block" ? "Block" : "Unfriend"} @${person.handle}?`}
				confirmLabel={confirming === "block" ? "Block" : "Unfriend"}
				onConfirm={() => {
					if (confirming) run(confirming);
					setConfirming(null);
				}}
			>
				{confirming === "block"
					? "Any friendship or request between you ends, and you stop appearing in each other’s search. They are not told."
					: "You stop seeing each other’s library summary. To be friends again, one of you has to ask."}
			</ConfirmDialog>
		</>
	);
}
