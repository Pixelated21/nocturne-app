import type { ListDetail, ListItem } from "@nocturne/server/lists";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { Field } from "@nocturne/ui/components/field";
import { ListRows } from "@nocturne/ui/components/lists";
import { Poster } from "@nocturne/ui/components/poster";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { Tag } from "@nocturne/ui/components/tag";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { HrefLink } from "@/components/href-link";
import { Page } from "@/components/pages";
import { ApiRequestError } from "@/lib/errors";

import { createListMutation, deleteListMutation, listMutation, listQuery, listsQuery } from "./queries";

export const listRow = (item: ListItem) => ({
	id: item.titleId,
	name: item.unavailable ? "Details unavailable" : item.name,
	meta: [item.releaseDate?.slice(0, 4), item.mediaType === "tv" ? "Series" : "Film"]
		.filter(Boolean)
		.join(", "),
	poster: item.poster,
	href: `/title/${item.mediaType}/${item.tmdbId}`,
});

/** Name and description, for a new list or an existing one. What was typed stays on failure. */
function ListForm({
	initial,
	submit,
	pending,
	error,
	onSubmit,
	onCancel,
}: {
	initial?: { name: string; description: string };
	submit: string;
	pending: boolean;
	error: Error | null;
	onSubmit: (list: { name: string; description: string }) => void;
	onCancel: () => void;
}) {
	const [name, setName] = useState(initial?.name ?? "");
	const [description, setDescription] = useState(initial?.description ?? "");
	const fields = error instanceof ApiRequestError ? error.fields : undefined;
	return (
		<form
			className="mb-6 max-w-xl space-y-3 rounded-md bg-card p-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (!pending && name.trim()) onSubmit({ name, description });
			}}
		>
			<Field
				id="list-name"
				label="Name"
				autoFocus
				required
				maxLength={80}
				value={name}
				onChange={(event) => setName(event.target.value)}
				error={fields?.name}
			/>
			<Field
				id="list-description"
				label="Description"
				hint="Optional. Shown to anyone you share the list with."
				maxLength={500}
				value={description}
				onChange={(event) => setDescription(event.target.value)}
				error={fields?.description}
			/>
			{error && !fields ? (
				<p role="alert" className="text-sm font-semibold text-destructive">
					{error.message}
				</p>
			) : null}
			<div className="flex flex-wrap gap-2">
				<Button type="submit" disabled={pending || !name.trim()}>
					{pending ? "Saving" : submit}
				</Button>
				<Button type="button" variant="ghost" onClick={onCancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}

/** `/lists` and `/lists/$id`. `add` is a title waiting for the list about to be made. */
export function ListsPage({ id, add }: { id?: string; add?: string }) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const lists = useQuery(listsQuery());
	const create = useMutation(createListMutation(queryClient));
	const [creating, setCreating] = useState(!!add);
	const items = lists.data?.items;

	const startCreating = () => {
		create.reset();
		setCreating(true);
	};

	return (
		<Page>
			<div className="mb-5 flex flex-wrap items-end justify-between gap-3">
				<h1 className="text-3xl md:text-5xl">Lists</h1>
				{items?.length ? <Button onClick={startCreating}>New list</Button> : null}
			</div>
			{creating ? (
				<ListForm
					submit="Create list"
					pending={create.isPending}
					error={create.error}
					onCancel={() => setCreating(false)}
					onSubmit={(input) =>
						create.mutate(
							{ ...input, addTitle: add },
							{
								onSuccess: (list) => {
									setCreating(false);
									void navigate({ to: "/lists/$id", params: { id: list.id } });
								},
							},
						)
					}
				/>
			) : null}
			{!items ? (
				lists.isError && !lists.isFetching ? (
					<StateBlock
						kind="error"
						label="Error"
						title="Your lists did not load"
						actions={<Button onClick={() => void lists.refetch()}>Try again</Button>}
					>
						Nothing you saved is lost.
					</StateBlock>
				) : (
					<RailSkeleton label="Loading your lists" />
				)
			) : (
				<>
					{id ? (
						<>
							<HrefLink href="/lists" className="mb-3 inline-flex min-h-11 items-center text-sm underline underline-offset-4">
								All lists
							</HrefLink>
							<OneList key={id} id={id} />
						</>
					) : items.length ? (
						<ul aria-label="Your lists" className="max-w-4xl">
							{items.map((list) => (
								<li key={list.id} className="border-b border-line">
									<HrefLink href={`/lists/${list.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
										<span aria-hidden="true" className="flex w-54 shrink-0 gap-2">
											{list.posters.map((poster, index) => (
												<Poster key={index} src={poster} name="" className="w-12" />
											))}
										</span>
										<span className="min-w-0">
											<span className="block text-base font-bold wrap-anywhere">{list.name}</span>
											<span className="block text-xs text-muted-foreground">
												{list.count === 1 ? "1 title" : `${list.count} titles`}
											</span>
										</span>
										{list.shared ? <Tag>Shared</Tag> : null}
									</HrefLink>
								</li>
							))}
						</ul>
					) : creating ? null : (
						<StateBlock
							kind="empty"
							label="Empty"
							title="No lists yet"
							actions={<Button onClick={startCreating}>New list</Button>}
						>
							Make a list, add titles from their pages and share it with a link.
						</StateBlock>
					)}
				</>
			)}
		</Page>
	);
}

function OneList({ id }: { id: string }) {
	const query = useQuery(listQuery(id));
	if (query.error instanceof ApiRequestError && query.error.code === "NOT_FOUND") {
		return (
			<StateBlock
				kind="info"
				label="404"
				title="This list does not exist"
				actions={
					<HrefLink href="/lists" className={buttonVariants({ variant: "secondary" })}>
						All your lists
					</HrefLink>
				}
			>
				It may have been deleted.
			</StateBlock>
		);
	}
	if (query.data) return <ListView list={query.data} />;
	if (query.isError && !query.isFetching) {
		return (
			<StateBlock
				kind="error"
				label="Error"
				title="This list did not load"
				actions={<Button onClick={() => void query.refetch()}>Try again</Button>}
			>
				Nothing you saved is lost.
			</StateBlock>
		);
	}
	return <RailSkeleton label="Loading the list" />;
}

function ListView({ list }: { list: ListDetail }) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const change = useMutation(listMutation(queryClient, list.id));
	const rename = useMutation(listMutation(queryClient, list.id));
	const remove = useMutation(deleteListMutation(queryClient, list.id));
	const [editing, setEditing] = useState(false);
	const [confirming, setConfirming] = useState<"delete" | "unshare" | null>(null);
	const link = list.shareToken ? `/l/${list.shareToken}` : null;

	const copy = () =>
		navigator.clipboard.writeText(new URL(link as string, window.location.origin).href).then(
			() => toast.success("Link copied"),
			() => toast.error("Not copied", { description: "Copy the address shown under the list name." }),
		);

	return (
		<>
			<div className="mb-4 flex max-w-4xl flex-wrap items-center gap-2">
				<h2 className="mr-auto min-w-0 text-xl wrap-anywhere">{list.name}</h2>
				<Button
					variant="secondary"
					aria-pressed={!!link}
					disabled={change.isPending}
					onClick={() => (link ? setConfirming("unshare") : change.mutate({ share: true }))}
				>
					{link ? "Sharing on" : "Share"}
				</Button>
				{link ? (
					<Button variant="secondary" onClick={() => void copy()}>
						Copy link
					</Button>
				) : null}
				<Button
					variant="ghost"
					onClick={() => {
						rename.reset();
						setEditing(true);
					}}
				>
					Rename
				</Button>
				<Button variant="destructive" onClick={() => setConfirming("delete")}>
					Delete
				</Button>
			</div>
			{editing ? (
				<ListForm
					initial={list}
					submit="Save list"
					pending={rename.isPending}
					error={rename.error}
					onCancel={() => setEditing(false)}
					onSubmit={(update) => rename.mutate({ update }, { onSuccess: () => setEditing(false) })}
				/>
			) : list.description ? (
				<p className="mb-3 max-w-xl text-sm wrap-anywhere">{list.description}</p>
			) : null}
			{link ? (
				<p className="mb-3 text-xs text-muted-foreground">
					Anyone with this link can read the list:{" "}
					<HrefLink href={link} className="inline-flex min-h-11 items-center break-all underline underline-offset-4">
						{link}
					</HrefLink>
				</p>
			) : null}
			{list.items.length ? (
				<ListRows
					linkAs={HrefLink}
					rows={list.items.map(listRow)}
					onReorder={(order) => change.mutate({ order })}
					onRemove={(removeItem) => change.mutate({ removeItem })}
				/>
			) : (
				<StateBlock
					kind="empty"
					label="Empty"
					title="Nothing on this list"
					actions={
						<HrefLink href="/discover" className={buttonVariants()}>
							Browse trending
						</HrefLink>
					}
				>
					Use “Add to list” on a title’s page.
				</StateBlock>
			)}
			<ConfirmDialog
				open={confirming === "delete"}
				onOpenChange={(open) => setConfirming(open ? "delete" : null)}
				title={`Delete ${list.name}?`}
				confirmLabel="Delete list"
				onConfirm={() => {
					setConfirming(null);
					remove.mutate(undefined, { onSuccess: () => void navigate({ to: "/lists" }) });
				}}
			>
				The list and its shared link stop working. Your library and tracking stay.
			</ConfirmDialog>
			<ConfirmDialog
				open={confirming === "unshare"}
				onOpenChange={(open) => setConfirming(open ? "unshare" : null)}
				title="Turn off the shared link?"
				confirmLabel="Turn off link"
				onConfirm={() => {
					setConfirming(null);
					change.mutate({ share: false });
				}}
			>
				Anyone who has the link can no longer open it. Sharing again makes a new one.
			</ConfirmDialog>
		</>
	);
}
