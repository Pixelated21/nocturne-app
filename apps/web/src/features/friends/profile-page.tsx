import type { PersonCard } from "@nocturne/server/friends";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { Avatar } from "@nocturne/ui/components/social";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { useQuery } from "@tanstack/react-query";

import { HrefLink } from "@/components/href-link";
import { Page } from "@/components/pages";
import { ApiRequestError } from "@/lib/errors";

import { PersonActions } from "./actions";
import { personQuery } from "./queries";

const counts = [
	["all", "Titles"],
	["completed", "Completed"],
	["watching", "Watching"],
	["want", "Want to watch"],
	["on_hold", "On hold"],
	["dropped", "Dropped"],
] as const;

const status: Record<PersonCard["relation"], string> = {
	self: "This is you. Friends see your library summary unless your activity is private.",
	none: "You are not friends.",
	outgoing: "You sent a request.",
	incoming: "Wants to be friends.",
	friends: "You are friends.",
	blocked: "You blocked this person. They are not told.",
};

const back = (
	<HrefLink href="/friends" className={buttonVariants({ variant: "secondary" })}>
		Go to friends
	</HrefLink>
);

export function ProfilePage({ handle }: { handle: string }) {
	const query = useQuery(personQuery(handle));
	const person = query.data;

	if (!person) {
		const gone = query.error instanceof ApiRequestError && query.error.status !== 429 &&
			(query.error.status === 404 || query.error.status === 422);
		return (
			<Page>
				{gone ? (
					<StateBlock heading="h1" kind="info" label="404" title="No one by that handle" actions={back}>
						Check the spelling, or search for them from your friends page.
					</StateBlock>
				) : query.isError && !query.isFetching ? (
					<StateBlock
						heading="h1"
						kind="error"
						label="Error"
						title="This profile did not load"
						actions={<Button onClick={() => void query.refetch()}>Try again</Button>}
					>
						Nothing you saved is lost.
					</StateBlock>
				) : (
					<RailSkeleton page label="Loading the profile" />
				)}
			</Page>
		);
	}

	return (
		<Page>
			<div className="max-w-3xl space-y-6">
				<header className="flex items-center gap-3">
					<Avatar name={person.handle} />
					<h1 className="min-w-0 text-2xl wrap-anywhere md:text-5xl">@{person.handle}</h1>
				</header>
				<p className="text-sm">{status[person.relation]}</p>
				<div className="flex flex-wrap gap-2">
					<PersonActions key={person.id} person={person} relation={person.relation} />
				</div>
				{person.library ? (
					<section aria-label="Library">
						<h2 className="mb-2 text-xl">Library</h2>
						<dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
							{counts.map(([key, label]) => (
								<div key={key} className="rounded-md bg-card p-4">
									<dt className="text-xs text-muted-foreground">{label}</dt>
									<dd className="text-2xl font-extrabold">{person.library?.[key]}</dd>
								</div>
							))}
						</dl>
					</section>
				) : person.relation === "friends" ? (
					<p className="text-sm text-muted-foreground">Their library is private.</p>
				) : person.relation === "none" || person.relation === "incoming" || person.relation === "outgoing" ? (
					<p className="text-sm text-muted-foreground">Friends can see a library summary.</p>
				) : null}
			</div>
		</Page>
	);
}
