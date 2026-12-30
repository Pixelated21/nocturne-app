import { Button } from "@nocturne/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@nocturne/ui/components/dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { listMutation, listsQuery } from "./queries";

const itemClass = "min-h-11 rounded-sm pl-3 text-sm";

/** One list in the menu; ticking it adds the title, unticking takes it off. */
function Choice({ id, name, titleId, checked }: { id: string; name: string; titleId: string; checked: boolean }) {
	const change = useMutation(listMutation(useQueryClient(), id));
	const asked = change.variables;
	return (
		<DropdownMenuCheckboxItem
			className={itemClass}
			checked={change.isPending && asked ? "add" in asked : checked}
			disabled={change.isPending}
			onCheckedChange={(on) => change.mutate(on ? { add: titleId } : { removeItem: titleId })}
		>
			<span className="min-w-0 wrap-anywhere">{name}</span>
		</DropdownMenuCheckboxItem>
	);
}

export default function AddToListMenu({ titleId }: { titleId: string }) {
	// Opened after mounting, so focus moves into the menu as it does on a click.
	const [open, setOpen] = useState(false);
	useEffect(() => setOpen(true), []);
	const lists = useQuery({ ...listsQuery(titleId), enabled: open });
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger render={<Button variant="outline" />}>
				<Plus /> Add to list
			</DropdownMenuTrigger>
			<DropdownMenuContent className="min-w-56 rounded-md">
				{lists.data ? (
					lists.data.items.map((list) => (
						<Choice key={list.id} id={list.id} name={list.name} titleId={titleId} checked={list.hasTitle} />
					))
				) : lists.isError ? (
					<DropdownMenuItem className={itemClass} closeOnClick={false} onClick={() => void lists.refetch()}>
						Lists did not load. Try again
					</DropdownMenuItem>
				) : (
					<p role="status" className="p-3 text-sm text-muted-foreground">
						Loading your lists
					</p>
				)}
				<DropdownMenuItem className={itemClass} render={<Link to="/lists" search={{ add: titleId }} />}>
					New list
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
