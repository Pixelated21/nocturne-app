import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { ChoiceChips } from "@nocturne/ui/components/choice-chips";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { Field } from "@nocturne/ui/components/field";
import { PersonRow } from "@nocturne/ui/components/social";
import { RailSkeleton } from "@nocturne/ui/components/states";
import { Tag } from "@nocturne/ui/components/tag";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { HrefLink } from "@/components/href-link";
import { Page } from "@/components/pages";
import { useSignOut } from "@/features/auth/use-sign-out";
import { PersonActions } from "@/features/friends/actions";
import { friendsQuery } from "@/features/friends/queries";
import { meQuery, saveProfileMutation } from "@/features/profile/queries";
import { ApiRequestError } from "@/lib/errors";
import { when } from "@/lib/when";

import { deviceName } from "./device";
import {
	changePasswordMutation,
	deleteAccountMutation,
	endSessionsMutation,
	PasswordError,
	sessionsQuery,
} from "./queries";

/** A titled part of the page. In the demo its controls are off and `why` says so. */
function Section({ title, why, children }: { title: string; why?: string; children: React.ReactNode }) {
	const note = `why-${title.toLowerCase().replaceAll(" ", "-")}`;
	return (
		<section aria-label={title}>
			<h2 className="mb-2 text-xl">{title}</h2>
			{why ? (
				<p id={note} className="mb-3 text-sm text-muted-foreground">
					{why}
				</p>
			) : null}
			<fieldset disabled={!!why} aria-describedby={why ? note : undefined} className="space-y-3">
				{children}
			</fieldset>
		</section>
	);
}

const Failed = ({ children, retry }: { children: React.ReactNode; retry: () => void }) => (
	<div role="alert" className="flex flex-wrap items-center gap-3 text-sm font-semibold text-destructive">
		{children}
		<Button variant="secondary" onClick={retry}>
			Try again
		</Button>
	</div>
);

function Privacy({ demo }: { demo: boolean }) {
	const { data } = useSuspenseQuery(meQuery());
	const save = useMutation(saveProfileMutation(useQueryClient()));
	// Held here so the radio moves with the click, and goes back if saving fails.
	const [chosen, setChosen] = useState<"friends" | "private">();
	const shown = chosen ?? data.profile.activityVisibility;
	return (
		<Section title="Privacy" why={demo ? "Privacy cannot be changed in the demo." : undefined}>
			<ChoiceChips
				type="radio"
				legend="Who sees your activity"
				name="activityVisibility"
				options={[
					{ value: "friends", label: "Friends" },
					{ value: "private", label: "Only me" },
				]}
				selected={[shown]}
				onChange={(value) => {
					const activityVisibility = value as "friends" | "private";
					setChosen(activityVisibility);
					save.mutate({ activityVisibility }, { onError: () => setChosen(undefined) });
				}}
			/>
			<p role="status" className="text-sm text-muted-foreground">
				{shown === "private"
					? "Your activity and library summary are hidden from everyone."
					: "Friends see what you track, review and list."}
			</p>
			{save.error ? (
				<p role="alert" className="text-sm font-semibold text-destructive">
					Not saved. {save.error.message}
				</p>
			) : null}
		</Section>
	);
}

function Password({ demo }: { demo: boolean }) {
	const change = useMutation(changePasswordMutation(useQueryClient()));
	const error = change.error instanceof PasswordError ? change.error : null;
	return (
		<Section title="Password" why={demo ? "A demo account has no password to change." : undefined}>
			<form
				// Until hydration a native submit would put the passwords in the URL.
				method="post"
				className="space-y-3"
				onSubmit={(event) => {
					event.preventDefault();
					const form = event.currentTarget;
					const values = new FormData(form);
					change.mutate(
						{
							currentPassword: String(values.get("currentPassword")),
							newPassword: String(values.get("newPassword")),
						},
						{ onSuccess: () => form.reset() },
					);
				}}
			>
				<Field
					id="current-password"
					name="currentPassword"
					type="password"
					label="Current password"
					autoComplete="current-password"
					required
					maxLength={128}
					error={error?.field === "current" ? error.message : undefined}
				/>
				<Field
					id="new-password"
					name="newPassword"
					type="password"
					label="New password"
					autoComplete="new-password"
					required
					minLength={10}
					maxLength={128}
					hint="At least 10 characters. Your other devices are signed out."
					error={error?.field === "new" ? error.message : undefined}
				/>
				{change.error && (!error || error.field === "form") ? (
					<p role="alert" className="text-sm font-semibold text-destructive">
						{change.error.message}
					</p>
				) : null}
				{change.isSuccess ? (
					<p role="status" className="text-sm font-semibold">
						Password changed. Other devices are signed out.
					</p>
				) : null}
				<Button type="submit" variant="secondary" disabled={change.isPending}>
					Change password
				</Button>
			</form>
		</Section>
	);
}

function Sessions({ demo }: { demo: boolean }) {
	const sessions = useQuery({ ...sessionsQuery(), enabled: !demo });
	const end = useMutation(endSessionsMutation(useQueryClient()));
	const items = sessions.data?.items;
	return (
		<Section title="Sessions" why={demo ? "A demo lives in this browser only." : undefined}>
			{demo ? null : !items ? (
				sessions.isError && !sessions.isFetching ? (
					<Failed retry={() => void sessions.refetch()}>Your sessions did not load.</Failed>
				) : (
					<RailSkeleton label="Loading sessions" />
				)
			) : (
				<ul>
					{items.map((item) => (
						<li key={item.id} className="flex flex-wrap items-center gap-3 border-b border-line py-3">
							<div className="min-w-32 flex-1">
								<p className="text-sm font-bold">{deviceName(item.userAgent)}</p>
								<p className="text-xs text-muted-foreground">Signed in: {when(item.createdAt)}</p>
							</div>
							{item.current ? (
								<Tag ink="lime">This browser</Tag>
							) : (
								<Button
									variant="ghost"
									disabled={end.isPending}
									aria-label={`Sign out ${deviceName(item.userAgent)}, signed in ${when(item.createdAt)}`}
									onClick={() => end.mutate(item.id)}
								>
									Sign out
								</Button>
							)}
						</li>
					))}
				</ul>
			)}
			<Button
				variant="secondary"
				disabled={demo || end.isPending || !items || items.length < 2}
				onClick={() => end.mutate(null)}
			>
				Sign out other devices
			</Button>
		</Section>
	);
}

function Blocked({ demo }: { demo: boolean }) {
	const friends = useQuery(friendsQuery());
	const blocked = friends.data?.blocked;
	return (
		<Section title="Blocked people" why={demo ? "Blocks cannot be changed from the demo’s settings." : undefined}>
			{!blocked ? (
				friends.isError && !friends.isFetching ? (
					<Failed retry={() => void friends.refetch()}>Your blocked list did not load.</Failed>
				) : (
					<RailSkeleton label="Loading blocked people" />
				)
			) : blocked.length ? (
				<ul>
					{blocked.map((person) => (
						<PersonRow
							key={person.id}
							linkAs={HrefLink}
							name={person.handle}
							href={`/u/${person.handle}`}
							detail="Blocked"
							actions={<PersonActions person={person} relation="blocked" />}
						/>
					))}
				</ul>
			) : (
				<p className="text-sm text-muted-foreground">You have not blocked anyone.</p>
			)}
		</Section>
	);
}

function DeleteAccount({ demo }: { demo: boolean }) {
	const remove = useMutation(deleteAccountMutation());
	const [password, setPassword] = useState("");
	const [confirming, setConfirming] = useState(false);
	const field = remove.error instanceof ApiRequestError ? remove.error.fields?.password : undefined;
	// Stays busy after success, until the home page replaces this one.
	const busy = remove.isPending || remove.isSuccess;
	return (
		<div className="rounded-md border border-orange p-5">
			<Section title="Delete account" why={demo ? "A demo is deleted by itself after a day." : undefined}>
				<p className="text-sm">
					Removes your library, ratings, reviews, lists and friendships, and ends parties you host. Chat messages you
					sent in other people’s parties stay, without your name, until the party is deleted.
				</p>
				<form
					className="space-y-3"
					onSubmit={(event) => {
						event.preventDefault();
						setConfirming(true);
					}}
				>
					<Field
						id="delete-password"
						type="password"
						label="Password, to confirm it is you"
						autoComplete="current-password"
						required
						maxLength={128}
						value={password}
						onChange={(event) => setPassword(event.target.value)}
						error={field}
					/>
					{remove.error && !field ? (
						<p role="alert" className="text-sm font-semibold text-destructive">
							{remove.error.message}
						</p>
					) : null}
					<Button type="submit" variant="destructive" disabled={demo || busy}>
						Delete account
					</Button>
				</form>
			</Section>
			<ConfirmDialog
				open={confirming}
				onOpenChange={setConfirming}
				title="Delete your account?"
				confirmLabel="Delete for good"
				onConfirm={() => {
					setConfirming(false);
					remove.mutate(password);
				}}
			>
				Everything listed above is removed now. This cannot be undone.
			</ConfirmDialog>
		</div>
	);
}

export function SettingsPage() {
	const signOut = useSignOut();
	const { data } = useSuspenseQuery(meQuery());
	const demo = data.profile.kind === "demo";
	return (
		<Page>
			<h1 className="mb-2 text-3xl md:text-5xl">Profile</h1>
			<p className="mb-5 text-sm font-bold">@{data.profile.handle}</p>
			<div className="max-w-2xl space-y-8 pb-10">
				{demo ? (
					<p className="rounded-md border border-yellow p-4 text-sm">
						This demo is yours alone and is deleted after a day. Settings are read only here, and it cannot upload files
						or meet real accounts. Sign up to keep a library.
					</p>
				) : null}
				<nav aria-label="Account" className="flex flex-wrap gap-2">
					<Link to="/friends" className={buttonVariants({ variant: "secondary" })}>
						Friends
					</Link>
					<Link to="/activity" className={buttonVariants({ variant: "secondary" })}>
						Activity
					</Link>
					<Link to="/settings/import" className={buttonVariants({ variant: "secondary" })}>
						Import
					</Link>
					<Button variant="secondary" onClick={() => void signOut()}>
						Sign out
					</Button>
				</nav>
				<Section title="Tastes" why={demo ? "Tastes are fixed in the demo." : undefined}>
					{demo ? (
						<Button variant="secondary" disabled>
							Edit your tastes
						</Button>
					) : (
						<Link to="/onboarding" className={buttonVariants({ variant: "secondary" })}>
							Edit your tastes
						</Link>
					)}
				</Section>
				<Privacy demo={demo} />
				<Password demo={demo} />
				<Sessions demo={demo} />
				<Blocked demo={demo} />
				<DeleteAccount demo={demo} />
			</div>
		</Page>
	);
}
