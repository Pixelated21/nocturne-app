import { buttonVariants } from "@nocturne/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@nocturne/ui/components/dropdown-menu";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { useSignOut } from "@/features/auth/use-sign-out";

/** Loaded on first use: the menu library is a sixth of the script budget. */
export default function AccountMenu() {
	const signOut = useSignOut();
	const item = "min-h-11 px-3 font-semibold";
	// Opened after mounting, so focus moves into the menu as it does on a click.
	const [open, setOpen] = useState(false);
	useEffect(() => setOpen(true), []);
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger aria-label="You: your account" className={buttonVariants({ variant: "secondary" })}>
				You
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				<DropdownMenuItem className={item} render={<Link to="/settings" />}>
					Profile
				</DropdownMenuItem>
				<DropdownMenuItem className={item} render={<Link to="/onboarding" />}>
					Edit your tastes
				</DropdownMenuItem>
				<DropdownMenuItem className={item} onClick={() => void signOut()}>
					Sign out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
