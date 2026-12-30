import { cn } from "@nocturne/ui/lib/utils";
// Design preview screens: real shared components with sample data. Development builds only.
import { AppShell, type Section, type ShellProps } from "@nocturne/ui/components/app-shell";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { EpisodeGrid, EpisodeList, SeasonTabs } from "@nocturne/ui/components/episodes";
import { ListRows } from "@nocturne/ui/components/lists";
import { Field } from "@nocturne/ui/components/field";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { Band, FilmStrip, Stage } from "@nocturne/ui/components/stage";
import { JobProgress, MatchRow } from "@nocturne/ui/components/import-review";
import { ChatPanel, MemberList, PartyCard, PartyControls, PartyStage, type Room, roomStates } from "@nocturne/ui/components/party";
import { PosterGrid, SectionHeading } from "@nocturne/ui/components/poster";
import { ProviderPanel } from "@nocturne/ui/components/providers";
import { FeedRow, PersonRow, ReviewCard, ReviewForm } from "@nocturne/ui/components/social";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { Tag } from "@nocturne/ui/components/tag";
import { RatingControl, type Status, StatusControl } from "@nocturne/ui/components/tracking";
import { useState } from "react";

import * as f from "./fixtures";

const button = buttonVariants;

function Shell({ current, children, ...rest }: { current?: Section; children: React.ReactNode } & Partial<Omit<ShellProps, "children" | "current">>) {
	return (
		<AppShell hrefs={f.hrefs} current={current} unread={2} sampleCatalogue {...rest}>
			{children}
		</AppShell>
	);
}

// Pages share the header's left edge; long rows and forms limit their own width.
const Page = ({ children }: { children: React.ReactNode }) => <div className="w-full px-4 pt-6 md:px-12 md:pt-10">{children}</div>;
const Title = ({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) => (
	<div className="mb-5 flex flex-wrap items-center justify-between gap-3">
		<h1 className="text-3xl md:text-5xl">{children}</h1>
		{action}
	</div>
);

const frames = f.continuing.map((c) => ({
	id: c.title.id,
	name: c.title.name,
	detail: c.next.replace("Next: ", ""),
	backdrop: null,
	poster: c.title.poster,
	progress: { value: c.watched, total: c.total },
}));

function Discover({ demo }: { demo?: boolean }) {
	const [selected, setSelected] = useState(frames[0]?.id ?? "");
	const current = frames.find((c) => c.id === selected) ?? frames[0];
	return (
		<Shell current="discover" demo={demo}>
			<Stage name={current?.name ?? ""} backdrop="/art/fixtures/900000101-wide.svg" poster={current?.poster ?? null} kicker={`Next episode: ${current?.detail}`} summary="You have watched 12 of 19 episodes. About 50 minutes." strip={<FilmStrip label="Series in progress" frames={frames} selected={selected} onSelect={setSelected} />}>
				<Button size="lg">Mark episode watched</Button>
				<a href="/design/title" className={cn(button({ variant: "outline", size: "lg" }), "bg-void")}>
					Details
				</a>
			</Stage>
		</Shell>
	);
}

function Landing() {
	return (
		<Shell signedIn={false}>
			<Stage wide name={f.meridian.name} heading="Track the films, series and anime you watch" backdrop="/art/fixtures/900000102-wide.svg" poster={f.meridian.poster} summary="Mark episodes, rate titles, build lists and host watch parties with friends. Nocturne does not play or sell video.">
				<a href={f.hrefs.discover} className={button({ size: "lg" })}>
					Try the demo
				</a>
				<a href={f.hrefs.signup} className={cn(button({ variant: "outline", size: "lg" }), "bg-void")}>
					Sign up
				</a>
			</Stage>
		</Shell>
	);
}

function TitlePage() {
	const [status, setStatus] = useState<Status>("watching");
	const [rating, setRating] = useState(8);
	return (
		<Shell current="series">
			<Stage name="Glass Harbour" backdrop={null} poster={f.harbour.poster} kicker="Series, 2025, 3 seasons, drama" summary="Two sisters run a night ferry and the cargo nobody signs for." summaryFromTablet>
				<StatusControl status={status} variant="default" onChange={setStatus} />
				<Button variant="outline">Add to list</Button>
			</Stage>
			<div className="max-w-4xl space-y-6 px-4 pt-6 md:px-12">
				<ProviderPanel region="US" href="/design/title" providers={[{ kind: "Stream", name: "Sample Stream" }, { kind: "Rent", name: "Sample Store" }]} />
				<RatingControl value={rating} onChange={setRating} />
				<section aria-label="Reviews" className="space-y-3">
					<SectionHeading title="Reviews" />
					<ReviewCard who="mira_k" rating={9} when="3 days ago">
						The ferry scenes are quiet and tense. Season 2 is stronger than the first.
					</ReviewCard>
					<ReviewCard who="deon" rating={7} when="1 week ago" spoiler>
						Hidden until asked for.
					</ReviewCard>
					<ReviewForm />
				</section>
			</div>
		</Shell>
	);
}

function Season() {
	const [selected, setSelected] = useState(41);
	return (
		<Shell current="anime">
			<Band backdrop="/art/fixtures/900000105-wide.svg">
				<a href="/design/title" className={button({ variant: "secondary" })}>
					All seasons
				</a>
				<h1 className="text-3xl md:text-5xl">Orbit Nine</h1>
			</Band>
			<Page>
				<SeasonTabs current="Season 1" seasons={["Season 1", "Season 2"].map((label) => ({ label, href: "/design/season" }))} />
				<div className="my-4">
					<FilterTabs label="Episode view" current="grid" items={[{ key: "grid", label: "Numbers", href: "/design/season" }, { key: "list", label: "List", href: "/design/title" }]} />
				</div>
				<div className="max-w-4xl">
					<EpisodeGrid episodes={f.longSeason} selected={selected} onSelect={setSelected} />
				</div>
				<EpisodeList episodes={f.season} />
			</Page>
		</Shell>
	);
}

const statusTabs = [
	{ key: "watching", label: "Watching", count: 3 },
	{ key: "want", label: "Want to watch", count: 12 },
	{ key: "completed", label: "Completed", count: 0 },
	{ key: "on_hold", label: "On hold", count: 1 },
	{ key: "dropped", label: "Dropped", count: 2 },
].map((t) => ({ ...t, href: t.key === "completed" ? "/design/library-empty" : "/design/library" }));

function Library({ empty }: { empty?: boolean }) {
	return (
		<Shell current="library">
			<Page>
				<Title action={<a href="/design/lists" className={button({ variant: "secondary" })}>Your lists</a>}>Library</Title>
				<div className="mb-6">
					<FilterTabs label="Status" current={empty ? "completed" : "watching"} items={statusTabs} />
				</div>
				{empty ? (
					<StateBlock kind="empty" label="Empty" title="Nothing in Completed yet" actions={<><a href={f.hrefs.discover} className={button()}>Browse trending</a><a href="/design/import" className={button({ variant: "secondary" })}>Import a library</a></>}>
						Titles you finish show up here.
					</StateBlock>
				) : (
					<PosterGrid titles={[f.radio, f.harbour, f.orbit]} flag={(t) => <Tag>{t.id === "orbit" ? "40 of 64" : t.id === "harbour" ? "10 of 24" : "4 of 12"}</Tag>} />
				)}
			</Page>
		</Shell>
	);
}

function SearchScreen() {
	return (
		<Shell current="search">
			<Page>
				<Title>Search</Title>
				<form role="search" className="mb-4 max-w-xl" onSubmit={(e) => e.preventDefault()}>
					<Field id="q" type="search" label="Title" defaultValue="night" hint="Results update as you type." />
				</form>
				<div className="mb-6">
					<FilterTabs label="Type" current="all" items={["All", "Films", "Series", "Anime"].map((l) => ({ key: l.toLowerCase(), label: l, href: "/design/search" }))} />
				</div>
				<PosterGrid titles={[f.freight, f.ninth, f.signal]} />
				<div className="mt-8 grid gap-4 md:grid-cols-2">
					<StateBlock kind="empty" label="No results" title="Nothing matches that title" actions={<Button variant="secondary">Clear search</Button>}>
						Check the spelling or try fewer words.
					</StateBlock>
					<StateBlock kind="error" label="Unavailable" title="The catalogue did not respond" actions={<Button>Try again</Button>}>
						Your library is safe. Search and new titles are unavailable right now.
					</StateBlock>
				</div>
			</Page>
		</Shell>
	);
}

function Lists({ confirm }: { confirm?: boolean }) {
	const [open, setOpen] = useState(!!confirm);
	return (
		<Shell current="library">
			<Page>
				<Title action={<div className="flex gap-2"><Button>New list</Button></div>}>Lists</Title>
				<div className="mb-6">
					<FilterTabs label="Your lists" current="ferry" items={[{ key: "ferry", label: "Night shifts", href: "/design/lists", count: 3 }, { key: "anime", label: "Start here: anime", href: "/design/lists", count: 8 }]} />
				</div>
				<div className="mb-4 flex max-w-4xl flex-wrap items-center gap-2">
					<h2 className="mr-auto text-xl">Night shifts</h2>
					<Button variant="secondary" aria-pressed={true}>Sharing on</Button>
					<Button variant="secondary">Copy link</Button>
					<Button variant="ghost">Rename</Button>
					<Button variant="destructive" onClick={() => setOpen(true)}>Delete</Button>
				</div>
				<ListRows rows={[f.freight, f.harbour, f.ninth].map((t) => ({ ...t, href: t.href ?? "/design/title" }))} />
				<ConfirmDialog open={open} onOpenChange={setOpen} title="Delete Night shifts?" confirmLabel="Delete list" onConfirm={() => setOpen(false)}>
					The list and its shared link stop working. The 3 titles stay in your library.
				</ConfirmDialog>
			</Page>
		</Shell>
	);
}

function Friends() {
	return (
		<Shell current="profile">
			<Page>
				<Title>Friends</Title>
				<form className="mb-8 flex max-w-xl items-end gap-2" onSubmit={(e) => e.preventDefault()}>
					<div className="flex-1">
						<Field id="handle" label="Find by handle" placeholder="handle" />
					</div>
					<Button type="submit" variant="secondary">Search</Button>
				</form>
				<div className="grid gap-8 lg:grid-cols-2">
					<div className="space-y-8">
						<section aria-label="Requests">
							<h2 className="text-xl">Requests</h2>
							<ul>
								<PersonRow name="jonah" href="/design/friends" detail="Wants to be friends" actions={<><Button>Accept</Button><Button variant="ghost">Decline</Button></>} />
								<PersonRow name="tess_r" href="/design/friends" detail="You sent a request" actions={<Button variant="ghost">Cancel</Button>} />
							</ul>
						</section>
						<section aria-label="Your friends">
							<h2 className="text-xl">Your friends</h2>
							<ul>
								<PersonRow name="mira_k" href="/design/friends" detail="Watching Glass Harbour" actions={<><Button variant="ghost">Unfriend</Button><Button variant="ghost">Block</Button></>} />
								<PersonRow name="deon" href="/design/friends" detail="Rated Salt Water 7/10" actions={<><Button variant="ghost">Unfriend</Button><Button variant="ghost">Block</Button></>} />
							</ul>
						</section>
					</div>
					<section aria-label="Activity">
						<h2 className="mb-2 text-xl">Activity</h2>
						<FilterTabs label="Activity" current="friends" items={[{ key: "friends", label: "Friends", href: "/design/friends" }, { key: "me", label: "Me", href: "/design/friends" }]} />
						<ul className="mt-2">
							<FeedRow who="mira_k" text="watched Glass Harbour, season 2, episode 4" when="2 hours ago" href="/design/title" />
							<FeedRow who="deon" text="rated Salt Water 7/10" when="Yesterday" href="/design/title" />
							<FeedRow who="mira_k" text="made the list Ferry films" when="Monday" href="/design/lists" />
						</ul>
					</section>
				</div>
			</Page>
		</Shell>
	);
}

function Notifications() {
	return (
		<Shell current="notifications">
			<Page>
				<Title action={<Button variant="secondary">Mark all read</Button>}>Notifications</Title>
				<ul className="max-w-3xl">
					<FeedRow unread who="jonah" text="sent you a friend request" when="5 minutes ago" href="/design/friends" />
					<FeedRow unread who="mira_k" text="invited you to the party Ferry night" when="1 hour ago" href="/design/party" />
					<FeedRow who="deon" text="accepted your friend request" when="Sunday" href="/design/friends" />
				</ul>
			</Page>
		</Shell>
	);
}

function Signup() {
	return (
		<Shell signedIn={false} current="profile">
			<Page>
				<div className="grid gap-8 md:grid-cols-2">
					<section>
						<Title>Sign up</Title>
						<p className="mb-5 rounded-md border border-yellow p-3 text-sm">There is no password recovery yet. Keep your password somewhere safe.</p>
						<form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
							<Field id="name" label="Name" autoComplete="name" />
							<Field id="email" label="Email" type="email" autoComplete="email" />
							<Field id="password" label="Password" type="password" autoComplete="new-password" hint="At least 10 characters." />
							<Button type="submit" className="w-full">Create account</Button>
						</form>
					</section>
					<section className="space-y-4">
						<h2 className="text-3xl md:text-5xl">Sign in</h2>
						<form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
							<Field id="si-email" label="Email" type="email" defaultValue="sam@example.com" />
							<Field id="si-password" label="Password" type="password" defaultValue="wrongpassword" error="That email and password do not match." />
							<Button type="submit" variant="secondary" className="w-full">Sign in</Button>
						</form>
						<div role="alert" className="rounded-md border border-orange p-4 text-sm">
							<strong>Too many attempts.</strong> Try again in 1 minute.
						</div>
						<Button className="w-full" disabled>Sign in (1 minute)</Button>
					</section>
				</div>
			</Page>
		</Shell>
	);
}

function Onboarding() {
	const chip = "flex min-h-11 cursor-pointer items-center gap-2 rounded-md bg-secondary px-4 text-sm font-bold has-checked:bg-cream has-checked:text-void";
	return (
		<Shell current="profile">
			<Page>
				<Title>Set up your profile</Title>
				<form className="max-w-xl space-y-6" onSubmit={(e) => e.preventDefault()}>
					<Field id="h" label="Handle" defaultValue="sam_w" hint="3 to 20 letters, numbers or underscores." />
					{[["What you watch", ["Films", "Series", "Anime"]], ["Genres", ["Drama", "Thriller", "Comedy", "Science fiction", "Romance", "Horror"]]].map(([legend, options]) => (
						<fieldset key={legend as string}>
							<legend className="mb-2 text-sm font-bold">{legend}</legend>
							<div className="flex flex-wrap gap-2">
								{(options as string[]).map((o, i) => (
									<label key={o} className={chip}>
										<input type="checkbox" defaultChecked={i < 2} className="size-6 accent-pink" />
										{o}
									</label>
								))}
							</div>
						</fieldset>
					))}
					<Field id="region" label="Region for providers" defaultValue="US" />
					<div className="flex gap-2">
						<Button type="submit">Save</Button>
						<Button variant="ghost">Skip</Button>
					</div>
				</form>
			</Page>
		</Shell>
	);
}

function Settings() {
	const [open, setOpen] = useState(false);
	return (
		<Shell current="profile" demo>
			<Page>
				<Title>Settings</Title>
				<div className="max-w-2xl space-y-6">
					<p className="rounded-md border border-yellow p-4 text-sm">Settings are read only in the demo, so the sample account stays usable.</p>
					<nav aria-label="Account" className="flex flex-wrap gap-2">
						<a href="/design/friends" className={button({ variant: "secondary" })}>Friends</a>
						<a href="/design/onboarding" className={button({ variant: "secondary" })}>Tastes</a>
						<a href="/design/import" className={button({ variant: "secondary" })}>Import</a>
						<Button variant="secondary">Sign out</Button>
					</nav>
					<Field id="s-handle" label="Handle" defaultValue="demo_viewer" readOnly />
					<Field id="s-pass" label="New password" type="password" readOnly hint="Demo accounts cannot change credentials." />
					<section aria-label="Sessions">
						<h2 className="mb-2 text-xl">Sessions</h2>
						<p className="text-sm text-muted-foreground">This browser, signed in today.</p>
					</section>
					<section aria-label="Delete account" className="rounded-md border border-orange p-5">
						<h2 className="text-xl">Delete account</h2>
						<p className="my-3 text-sm">Removes your library, ratings, reviews, lists and friendships, and ends parties you host.</p>
						<Button variant="destructive" disabled onClick={() => setOpen(true)}>Delete account</Button>
					</section>
				</div>
				<ConfirmDialog open={open} onOpenChange={setOpen} title="Delete your account?" confirmLabel="Delete account">
					This cannot be undone.
				</ConfirmDialog>
			</Page>
		</Shell>
	);
}

function Import() {
	const choice = (t: (typeof f.films)[number], label: string) => ({ id: t.id + label, label, poster: t.poster });
	return (
		<Shell current="profile">
			<Page>
				<Title>Import</Title>
				<div className="max-w-3xl space-y-6">
					<div className="rounded-md border border-dashed border-input p-5">
						<label htmlFor="file" className="mb-2 block text-sm font-bold">Letterboxd ZIP or AniList JSON</label>
						<input id="file" type="file" className="block min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-secondary file:px-4 file:font-bold file:text-foreground" />
					</div>
					<JobProgress label="Titles matched" done={148} total={212} />
					<section aria-label="Review matches">
						<h2 className="text-xl">Review matches</h2>
						<ul>
							<MatchRow match={{ id: "m1", source: "Salt Water (2026)", state: "matched", choices: [choice(f.salt, "Salt Water, 2026")] }} />
							<MatchRow match={{ id: "m2", source: "Signal (2026)", state: "ambiguous", choices: [choice(f.signal, "Signal Hill, 2026"), choice(f.radio, "Paper Moon Radio, 2024")] }} />
							<MatchRow match={{ id: "m3", source: "AniList entry (AniList 10233)", state: "unmatched", choices: [] }} details={<p className="text-xs text-muted-foreground">Watching, rated 8 of 10, 4 watched</p>} />
						</ul>
					</section>
					<div className="flex flex-wrap items-center gap-3">
						<Button>Apply 2 titles</Button>
						<Button variant="ghost">Cancel import</Button>
						<p className="text-xs text-muted-foreground">Nothing changes until you apply.</p>
					</div>
				</div>
			</Page>
		</Shell>
	);
}

function Parties() {
	return (
		<Shell current="parties">
			<Page>
				<Title>Watch parties</Title>
				<div className="grid gap-8 lg:grid-cols-3">
					<section aria-label="Public parties" className="lg:col-span-2">
						<h2 className="mb-3 text-xl">Public now</h2>
						<ul className="space-y-3">
							<PartyCard name="Ferry night" detail="Glass Harbour, host @mira_k, 3 of 6" href="/design/party" />
							<PartyCard name="Orbit marathon" detail="Orbit Nine, host @deon, 6 of 6" href="/design/party" full />
						</ul>
					</section>
					<div className="space-y-6">
						<form className="space-y-3 rounded-md bg-card p-5" onSubmit={(e) => e.preventDefault()}>
							<h2 className="text-xl">Join with a code</h2>
							<Field id="code" label="Join code" autoCapitalize="characters" />
							<Button type="submit" variant="secondary">Join</Button>
						</form>
						<form className="space-y-3 rounded-md bg-card p-5" onSubmit={(e) => e.preventDefault()}>
							<h2 className="text-xl">Start a party</h2>
							<Field id="pname" label="Name" />
							<label className="flex min-h-11 items-center gap-3 text-sm">
								<input type="checkbox" className="size-6 accent-pink" />
								Private, join by code
							</label>
							<Button type="submit">Create party</Button>
						</form>
					</div>
				</div>
			</Page>
		</Shell>
	);
}

function Party() {
	return (
		<Shell current="parties">
			<Page>
				<Title>Ferry night</Title>
				<div className="grid gap-6 lg:grid-cols-3">
					<div className="min-w-0 space-y-4 lg:col-span-2">
						<PartyStage room="live" />
						<PartyControls host sharing voice={false} />
						<p className="text-xs text-muted-foreground">Sharing shows your screen to guests. People in a party can see each other's IP address.</p>
						<MemberList host members={[{ name: "sam_w", role: "Host", voice: false }, { name: "mira_k", role: "Guest", voice: true }]} />
					</div>
					<ChatPanel messages={[{ from: "mira_k", text: "Starting episode 3?", time: "20:01" }, { from: "sam_w", text: "Yes, sharing now.", time: "20:02" }, { from: "mira_k", text: "I can see it.", time: "20:02" }]} />
				</div>
			</Page>
		</Shell>
	);
}

function States() {
	return (
		<Shell current="library">
			<Page>
				<Title>States</Title>
				<div className="space-y-8">
					<RailSkeleton />
					<div className="grid gap-4 md:grid-cols-2">
						<StateBlock kind="locked" label="Signed out" title="Sign in to see your library" actions={<a href="/design/signup" className={button()}>Sign in</a>}>
							Your tracked titles, ratings and lists are tied to your account.
						</StateBlock>
						<StateBlock kind="info" label="404" title="This page does not exist" actions={<a href={f.hrefs.discover} className={button({ variant: "secondary" })}>Go to Discover</a>}>
							The link may be old, or the list is no longer shared.
						</StateBlock>
						<StateBlock kind="error" label="Error" title="Something went wrong" actions={<Button>Try again</Button>}>
							Your changes before this are saved. Reference: req_8f21.
						</StateBlock>
						<StateBlock kind="info" label="Removed" title="Details unavailable">
							The source no longer provides this title. Your status and rating are kept.
						</StateBlock>
					</div>
					<section aria-label="Party room states">
						<h2 className="mb-3 text-xl">Party room</h2>
						<div className="grid gap-4 md:grid-cols-2">
							{(Object.keys(roomStates) as Room[]).map((room) => (
								<PartyStage key={room} room={room} />
							))}
						</div>
					</section>
					<section aria-label="Controls">
						<h2 className="mb-3 text-xl">Controls</h2>
						<div className="flex flex-wrap gap-2">
							<Button>Primary</Button>
							<Button variant="secondary">Secondary</Button>
							<Button variant="outline">Outline</Button>
							<Button variant="ghost">Ghost</Button>
							<Button variant="destructive">Destructive</Button>
							<Button variant="lime">Lime</Button>
							<Button variant="cream">Cream</Button>
							<Button disabled>Disabled</Button>
						</div>
					</section>
				</div>
			</Page>
		</Shell>
	);
}

export const screens: Record<string, () => React.ReactNode> = {
	landing: () => <Landing />,
	discover: () => <Discover />,
	"discover-demo": () => <Discover demo />,
	title: () => <TitlePage />,
	season: () => <Season />,
	search: () => <SearchScreen />,
	library: () => <Library />,
	"library-empty": () => <Library empty />,
	lists: () => <Lists />,
	"list-delete": () => <Lists confirm />,
	friends: () => <Friends />,
	notifications: () => <Notifications />,
	signup: () => <Signup />,
	onboarding: () => <Onboarding />,
	settings: () => <Settings />,
	import: () => <Import />,
	parties: () => <Parties />,
	party: () => <Party />,
	states: () => <States />,
};

export default function Preview({ screen }: { screen: string }) {
	const render = screens[screen];
	return render ? (
		render()
	) : (
		<Shell>
			<Page>
				<StateBlock heading="h1" kind="info" label="404" title="No such preview screen">
					Known screens: {Object.keys(screens).join(", ")}.
				</StateBlock>
			</Page>
		</Shell>
	);
}
