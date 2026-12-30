import type { PartySummary } from "@nocturne/server/parties";
import { Button } from "@nocturne/ui/components/button";
import { PartyCard } from "@nocturne/ui/components/party";
import { StateBlock } from "@nocturne/ui/components/states";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Page } from "@/components/pages";
import { RowList } from "@/features/activity/rows";
import { meQuery } from "@/features/profile/queries";

import { CreateForm, JoinForm, Refusal, useOpenParty } from "./forms";
import { JoinButton } from "./network-notice";
import { joinPartyMutation, partiesQuery } from "./queries";

export const partyDetail = (party: Pick<PartySummary, "title" | "host" | "members" | "maxSize" | "locked">) =>
	[
		party.title,
		`host @${party.host}`,
		`${party.members} of ${party.maxSize}`,
		party.locked ? "locked" : null,
	]
		.filter(Boolean)
		.join(", ");

function Card({ party }: { party: PartySummary }) {
	const join = useMutation(joinPartyMutation(useQueryClient()));
	const open = useOpenParty();
	const full = !party.joined && party.members >= party.maxSize;
	return (
		<PartyCard
			name={party.name}
			detail={partyDetail(party)}
			href={`/party/${party.id}`}
			full={full}
			action={
				party.joined ? (
					<Button variant="secondary" render={<Link to="/party/$id" params={{ id: party.id }} />} nativeButton={false}>
						Open
					</Button>
				) : full || party.locked ? undefined : (
					<div className="space-y-1">
						<JoinButton
							label="Join"
							variant="secondary"
							name={party.name}
							disabled={join.isPending}
							onJoin={() => join.mutate({ partyId: party.id }, { onSuccess: open })}
						/>
						<Refusal error={join.error} />
					</div>
				)
			}
		/>
	);
}

export function PartiesPage() {
	const demo = useQuery(meQuery()).data?.profile.kind === "demo";
	const list = useInfiniteQuery(partiesQuery());
	const mine = list.data?.pages[0]?.mine ?? [];
	const items = list.data?.pages.flatMap((page) => page.items) ?? [];
	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">Watch parties</h1>
			<div className="grid gap-8 lg:grid-cols-3">
				<div className="space-y-8 lg:col-span-2">
					{mine.length ? (
						<section aria-label="Your parties">
							<h2 className="mb-3 text-xl">Yours</h2>
							<ul className="space-y-3">
								{mine.map((party) => (
									<Card key={party.id} party={party} />
								))}
							</ul>
						</section>
					) : null}
					<section aria-label="Public parties">
						<h2 className="mb-3 text-xl">Public now</h2>
						<div className="[&_ul]:space-y-3">
							<RowList
								query={list}
								count={items.length}
								empty={
									<StateBlock kind="empty" label="Empty" title="No public parties">
										{demo
											? "The demo does not list other visitors' parties. Start one and share its code, or join with a code."
											: "Start one, or join a private party with its code."}
									</StateBlock>
								}
							>
								{items.map((party) => (
									<Card key={party.id} party={party} />
								))}
							</RowList>
						</div>
					</section>
				</div>
				<div className="space-y-6">
					<JoinForm />
					<CreateForm />
				</div>
			</div>
		</Page>
	);
}

/** `/parties/new` and `/parties/join`: one form, on its own screen. */
export function PartyFormPage({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">{title}</h1>
			<div className="max-w-md space-y-4">
				{children}
				<Link to="/parties" className="inline-flex min-h-11 items-center text-sm font-bold underline">
					All watch parties
				</Link>
			</div>
		</Page>
	);
}
