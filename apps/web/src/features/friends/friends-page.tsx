import type { Person, Relation } from "@nocturne/server/friends";
import { Button } from "@nocturne/ui/components/button";
import { Field } from "@nocturne/ui/components/field";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { PersonRow } from "@nocturne/ui/components/social";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { HrefLink, withSearch } from "@/components/href-link";
import { Page } from "@/components/pages";
import { RecentActivity } from "@/features/activity/recent";

import { PersonActions } from "./actions";
import { friendsQuery, requestsQuery, searchPeopleQuery } from "./queries";

const about: Record<Relation, string> = {
	self: "This is you",
	none: "Not a friend yet",
	outgoing: "You sent a request",
	incoming: "Wants to be friends",
	friends: "Friend",
	blocked: "Blocked",
};

function People({
	label,
	people,
	block,
}: {
	label: string;
	people: (Person & { relation: Relation })[];
	block?: boolean;
}) {
	return (
		<section aria-label={label}>
			<h2 className="text-xl">{label}</h2>
			<ul>
				{people.map((person) => (
					<PersonRow
						key={person.id}
						linkAs={HrefLink}
						name={person.handle}
						href={`/u/${person.handle}`}
						detail={about[person.relation]}
						actions={<PersonActions person={person} relation={person.relation} block={block} />}
					/>
				))}
			</ul>
		</section>
	);
}

const as = (relation: Relation, people: Person[]) => people.map((person) => ({ ...person, relation }));

function Loading({ failed, retry }: { failed: boolean; retry: () => void }) {
	return failed ? (
		<StateBlock
			kind="error"
			label="Error"
			title="This did not load"
			actions={<Button onClick={retry}>Try again</Button>}
		>
			Nothing you saved is lost.
		</StateBlock>
	) : (
		<RailSkeleton label="Loading people" />
	);
}

/** `/friends` and `/friends/requests` share the heading and the tabs. */
function Frame({ current, children }: { current: "friends" | "requests"; children: React.ReactNode }) {
	const friends = useQuery(friendsQuery());
	const requests = useQuery(requestsQuery());
	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">Friends</h1>
			<div className="mb-6">
				<FilterTabs
					linkAs={HrefLink}
					label="Friends"
					current={current}
					items={[
						{ key: "friends", label: "Friends", href: "/friends", count: friends.data?.items.length },
						{
							key: "requests",
							label: "Requests",
							href: "/friends/requests",
							count: requests.data?.incoming.length,
						},
					]}
				/>
			</div>
			<div className="grid gap-12 lg:grid-cols-2">
				<div className="min-w-0 space-y-8">{children}</div>
				<RecentActivity />
			</div>
		</Page>
	);
}

/** The search text is in the URL; only handles of 3 characters or more are asked for. */
function Search({ q }: { q: string }) {
	const navigate = useNavigate();
	const [text, setText] = useState(q);
	const [short, setShort] = useState(false);
	const wanted = q.replace(/^@/, "").length >= 3 && q.length <= 21;
	const results = useQuery({ ...searchPeopleQuery(q), enabled: wanted });

	return (
		<div className="space-y-4">
			<form
				className="flex max-w-xl items-start gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					const next = text.trim();
					const tooShort = next !== "" && next.replace(/^@/, "").length < 3;
					setShort(tooShort);
					if (tooShort) return;
					if (next === q && wanted) void results.refetch();
					else void navigate({ href: withSearch("/friends", { q: next }) });
				}}
			>
				<div className="flex-1">
					<Field
						id="handle"
						label="Find by handle"
						placeholder="handle"
						autoComplete="off"
						maxLength={21}
						value={text}
						onChange={(event) => setText(event.target.value)}
						error={short ? "Type at least 3 characters." : undefined}
					/>
				</div>
				{/* The margin is the label's height, so the button lines up with the input. */}
				<Button type="submit" variant="secondary" className="mt-7">
					Search
				</Button>
			</form>
			{!wanted ? null : results.data ? (
				results.data.items.length ? (
					<People label="Search results" people={results.data.items} block={false} />
				) : (
					<section aria-label="Search results">
						<p role="status" className="text-sm text-muted-foreground">
							No handle starts with “{q}”.
						</p>
					</section>
				)
			) : results.isError && !results.isFetching ? (
				<p role="alert" className="text-sm font-semibold text-destructive">
					{results.error.message}
				</p>
			) : (
				<RailSkeleton label="Searching" />
			)}
		</div>
	);
}

export function FriendsPage({ q }: { q: string }) {
	const friends = useQuery(friendsQuery());
	const data = friends.data;
	return (
		<Frame current="friends">
			<Search key={q} q={q} />
			{!data ? (
				<Loading failed={friends.isError && !friends.isFetching} retry={() => void friends.refetch()} />
			) : (
				<>
					{data.items.length ? (
						<People label="Your friends" people={as("friends", data.items)} />
					) : (
						<StateBlock kind="empty" label="Empty" title="No friends yet">
							Search for a handle and send a request. Your own handle is on your profile.
						</StateBlock>
					)}
					{data.blocked.length ? (
						<People label="Blocked" people={as("blocked", data.blocked)} />
					) : null}
				</>
			)}
		</Frame>
	);
}

export function RequestsPage() {
	const requests = useQuery(requestsQuery());
	const data = requests.data;
	return (
		<Frame current="requests">
			{!data ? (
				<Loading failed={requests.isError && !requests.isFetching} retry={() => void requests.refetch()} />
			) : data.incoming.length + data.outgoing.length === 0 ? (
				<StateBlock kind="empty" label="Empty" title="No requests">
					Requests you send and receive appear here.
				</StateBlock>
			) : (
				<>
					{data.incoming.length ? (
						<People label="Requests to you" people={as("incoming", data.incoming)} />
					) : null}
					{data.outgoing.length ? (
						<People label="Sent by you" people={as("outgoing", data.outgoing)} block={false} />
					) : null}
				</>
			)}
		</Frame>
	);
}
