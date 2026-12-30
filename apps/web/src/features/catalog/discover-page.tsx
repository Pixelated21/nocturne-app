import { cn } from "@nocturne/ui/lib/utils";
import type { ContinueItem } from "@nocturne/server/tracking";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { SectionHeading } from "@nocturne/ui/components/poster";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { FilmStrip, Stage, StageSkeleton, Still } from "@nocturne/ui/components/stage";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { HrefLink } from "@/components/href-link";
import { titleQuery } from "@/features/titles/queries";
import { CompletionOffer } from "@/features/tracking/controls";
import { continueQuery, libraryQuery, trackingMutation } from "@/features/tracking/queries";

import { type CatalogType, trendingQuery } from "./queries";
import { CatalogError, toSummary } from "./results";

type Wide = { id: string; name: string; meta: string; href?: string; poster: string | null; backdrop: string | null };

function Stills({ titles }: { titles: Wide[] }) {
	return (
		<ul className="grid gap-5 md:grid-cols-3">
			{titles.map((t) => (
				<li key={t.id} className="min-w-0">
					<HrefLink href={t.href ?? "#"} className="block rounded-md">
						<Still image={t.backdrop} poster={t.poster} name={t.name} />
						<span className="mt-2 block truncate text-sm font-bold">{t.name}</span>
						<span className="block text-xs text-muted-foreground">{t.meta}</span>
					</HrefLink>
				</li>
			))}
		</ul>
	);
}

const StillsSkeleton = ({ label }: { label: string }) => <RailSkeleton label={label} />;

function Rail({ type, title, href }: { type: CatalogType; title: string; href: string }) {
	const { data, error, isError, isFetching, refetch } = useQuery(trendingQuery(type));
	return (
		<section aria-label={title}>
			<SectionHeading title={title} linkAs={HrefLink} action={{ label: "See all", href }} />
			{isError && !isFetching ? (
				<CatalogError error={error} retry={() => void refetch()} />
			) : !data ? (
				<StillsSkeleton label={`Loading ${title.toLowerCase()}`} />
			) : data.items.length ? (
				<Stills titles={data.items.slice(0, 6).map((t) => ({ ...toSummary(t), backdrop: t.backdrop }))} />
			) : (
				<p className="text-sm text-muted-foreground">Nothing found this week.</p>
			)}
		</section>
	);
}

function WantToWatch() {
	const { data, isError, refetch } = useInfiniteQuery(libraryQuery({ status: "want", sort: "updated" }));
	const items = data?.pages[0]?.items.slice(0, 6);
	return (
		<section aria-label="Want to watch">
			<SectionHeading title="Want to watch" linkAs={HrefLink} action={{ label: "Library", href: "/library?status=want" }} />
			{isError ? (
				<StateBlock kind="error" label="Error" title="This did not load" actions={<Button onClick={() => void refetch()}>Try again</Button>}>
					Your list is unchanged.
				</StateBlock>
			) : !items ? (
				<StillsSkeleton label="Loading Want to watch" />
			) : items.length ? (
				<Stills
					titles={items.map((t) => ({
						id: t.titleId,
						name: t.unavailable ? "Details unavailable" : t.name,
						meta: t.releaseDate?.slice(0, 4) ?? "",
						href: `/title/${t.mediaType}/${t.tmdbId}`,
						poster: t.poster,
						backdrop: t.backdrop,
					}))}
				/>
			) : (
				<div className="flex flex-wrap items-center gap-3">
					<p className="text-sm text-muted-foreground">Titles marked "Want to watch" show up here.</p>
					<HrefLink href="/movies" className={buttonVariants({ variant: "secondary" })}>
						Browse films
					</HrefLink>
				</div>
			)}
		</section>
	);
}

const episodeOf = (item: ContinueItem) => `season ${item.next.season}, episode ${item.next.episode}`;

/** The next episode of each series in progress, one on the stage at a time. */
function InProgress({ items }: { items: ContinueItem[] }) {
	const [chosen, setChosen] = useState<string>();
	const [marked, setMarked] = useState<string>();
	const item = items.find((i) => i.titleId === chosen) ?? (items[0] as ContinueItem);
	const { data: title } = useQuery(titleQuery("tv", item.tmdbId));
	const queryClient = useQueryClient();
	const mark = useMutation(trackingMutation(queryClient, item.titleId));
	const total = item.total ?? item.watched + 1;
	return (
		<>
			<Stage
				name={item.name}
				backdrop={title?.backdrop ?? null}
				poster={item.poster}
				kicker={`Next episode: ${episodeOf(item)}`}
				summary={`You have watched ${item.watched} of ${total} episodes.${item.next.runtime ? ` About ${item.next.runtime} minutes.` : ""}`}
				strip={
					<FilmStrip
						label="Series in progress"
						selected={item.titleId}
						onSelect={setChosen}
						more={
							<HrefLink href="/library" className="flex min-h-11 items-center px-3 underline underline-offset-4">
								All in progress
							</HrefLink>
						}
						frames={items.map((i) => ({
							id: i.titleId,
							name: i.name,
							detail: `Season ${i.next.season}, episode ${i.next.episode}`,
							backdrop: i.backdrop,
							poster: i.poster,
							progress: { value: i.watched, total: i.total ?? i.watched + 1 },
						}))}
					/>
				}
			>
				<Button
					size="lg"
					disabled={mark.isPending}
					onClick={(event) => {
						// The second half of a double click must not mark a second episode.
						if (event.detail > 1) return;
						// Stay on this series: the stage moves to its following episode.
						setChosen(item.titleId);
						setMarked(item.titleId);
						mark.mutate({ season: item.next.season, episodes: [item.next.episode], watched: true });
					}}
				>
					{/* Both labels hold their place, so "Details" never moves under the pointer. */}
					<span className="grid">
						<span className={cn("col-start-1 row-start-1", mark.isPending && "invisible")}>Mark episode watched</span>
						<span className={cn("col-start-1 row-start-1", !mark.isPending && "invisible")}>Saving</span>
					</span>
				</Button>
				<HrefLink href={`/title/tv/${item.tmdbId}`} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "bg-void")}>
					Details
				</HrefLink>
			</Stage>
			<p role="status" className="sr-only">
				{marked === item.titleId && !mark.isPending ? `${item.name}: next is ${episodeOf(item)}` : ""}
			</p>
			{marked ? (
				<div className="px-4 pt-4 md:px-12">
					<CompletionOffer titleId={marked} />
				</div>
			) : null}
		</>
	);
}

/** Nothing in progress: the week's top title. */
function TrendingStage() {
	const { data, error, isError, isFetching, refetch } = useQuery(trendingQuery("movie"));
	const lead = data?.items[0];
	const { data: title } = useQuery({
		...titleQuery(lead?.mediaType ?? "movie", lead?.id ?? 0),
		enabled: !!lead,
	});
	if (isError && !isFetching && !data) {
		return (
			<div className="px-4 pt-6 md:px-12">
				<h1 className="mb-4 text-3xl md:text-5xl">Home</h1>
				<CatalogError error={error} retry={() => void refetch()} />
			</div>
		);
	}
	if (!data) return <StageSkeleton label="Loading Home" />;
	if (!lead) return <h1 className="px-4 pt-6 text-3xl md:px-12 md:text-5xl">Home</h1>;
	return (
		<Stage name={lead.name} backdrop={title?.backdrop ?? null} poster={lead.poster} kicker="Trending this week" summary={lead.overview}>
			<HrefLink href={toSummary(lead).href ?? "/movies"} className={buttonVariants({ size: "lg" })}>
				Details
			</HrefLink>
		</Stage>
	);
}

/** The person's own progress comes before discovery. */
function Lead() {
	const { data, isError, refetch } = useQuery(continueQuery());
	if (isError) {
		return (
			<div className="px-4 pt-6 md:px-12">
				<StateBlock heading="h1" kind="error" label="Error" title="Home did not load" actions={<Button onClick={() => void refetch()}>Try again</Button>}>
					Nothing you tracked is lost.
				</StateBlock>
			</div>
		);
	}
	if (!data) return <StageSkeleton label="Loading Home" />;
	if (!data.items.length) return <TrendingStage />;
	return (
		<section aria-label="Continue watching">
			<h2 className="sr-only">Continue watching</h2>
			<InProgress items={data.items} />
		</section>
	);
}

export function DiscoverPage() {
	return (
		<>
			<Lead />
			<div className="space-y-10 px-4 pt-6 md:px-12 md:pt-9">
				<HrefLink href="/movies" className={buttonVariants({ variant: "secondary", className: "lg:hidden" })}>
					Browse
				</HrefLink>
				<WantToWatch />
				<Rail type="movie" title="Trending films" href="/movies" />
				<Rail type="tv" title="Trending series" href="/series" />
				<Rail type="anime" title="Trending anime" href="/anime" />
			</div>
		</>
	);
}
