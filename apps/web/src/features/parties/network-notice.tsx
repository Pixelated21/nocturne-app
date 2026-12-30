import { Button } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { useState } from "react";

/** ARCHITECTURE.md section 11: said before joining, because it cannot be undone after. */
export const networkNotice =
	"Browsers in a party connect directly, so other members can learn your IP address. There is no relay server, so some networks cannot see the shared screen or hear voice.";

export function NetworkNotice() {
	return <p className="max-w-xl text-xs text-muted-foreground">{networkNotice}</p>;
}

/** Joining a public party asks first: anyone at all may be in it. */
export function JoinButton({
	label,
	name,
	confirm = true,
	variant = "default",
	disabled,
	onJoin,
}: {
	label: string;
	name: string;
	/** Off for someone who was invited: they know whose party it is. */
	confirm?: boolean;
	variant?: "default" | "secondary";
	disabled?: boolean;
	onJoin: () => void;
}) {
	const [asking, setAsking] = useState(false);
	return (
		<>
			<Button
				variant={variant}
				disabled={disabled}
				aria-label={label === "Join" ? `Join ${name}` : undefined}
				onClick={() => (confirm ? setAsking(true) : onJoin())}
			>
				{label}
			</Button>
			<ConfirmDialog
				open={asking}
				onOpenChange={setAsking}
				title={`Join ${name}?`}
				confirmLabel="Join"
				confirmVariant="default"
				onConfirm={() => {
					setAsking(false);
					onJoin();
				}}
			>
				{networkNotice}
			</ConfirmDialog>
		</>
	);
}
