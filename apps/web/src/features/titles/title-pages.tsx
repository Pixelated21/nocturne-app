import { cn } from "@nocturne/ui/lib/utils";
import type { SeasonView, TitleView } from "@nocturne/server/titles";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { EpisodeGrid, EpisodeList, SeasonTabs } from "@nocturne/ui/components/episodes";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { SectionHeading } from "@nocturne/ui/components/poster";
import { ProviderPanel } from "@nocturne/ui/components/providers";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { Band, Stage, StageSkeleton } from "@nocturne/ui/components/stage";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";

import { HrefLink } from "@/components/href-link";
import { NotFoundPage } from "@/components/pages";
import { AddToList } from "@/features/lists/add-to-list";
import { CatalogError } from "@/features/catalog/results";
import { Reviews } from "@/features/reviews/reviews";
import { CompletionOffer, TitleStatus, useTracking, YourTracking } from "@/features/tracking/controls";
import { ApiRequestError } from "@/lib/errors";
import { seasonLabel } from "@/lib/seasons";

import { type MediaType, providersQuery, seasonQuery, titleQuery } from "./queries";

const genreNames: Record<number, string> = {
	12: "Adventure",
	14: "Fantasy",
	16: "Animation",
	18: "Drama",
	27: "Horror",
	28: "Action",
	35: "Comedy",
	36: "History",
	37: "Western",
	53: "Thriller",
	80: "Crime",
	99: "Documentary",
	878: "Science fiction",
	9648: "Mystery",
	10402: "Music",
	10749: "Romance",
	10751: "Family",
	10752: "War",
	10759: "Action and adventure",
	10762: "Kids",
	10765: "Science fiction and fantasy",
};

const titlePath = (type: MediaType, id: number) => `/title/${type}/${id}`;
const seasonPath = (id: number, season: number) => `/title/tv/${id}/season/${season}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const kind = (title: TitleView) =>
	title.isAnime ? "Anime" : title.mediaType === "movie" ? "Film" : "Series";

function meta(title: TitleView) {
	return [
		kind(title),
		title.releaseDate?.slice(0, 4),
		title.mediaType === "movie"
			? title.runtime && `${title.runtime} min`
			: title.seasonCount && plural(title.seasonCount, "season"),
		title.genres
			.flatMap((id) => genreNames[id] ?? [])
			.join(", ")
			.toLowerCase(),
	]
		.filter(Boolean)
		.join(", ");
}

/** The header block shared by a title and its seasons. Children are the page under it. */
export function TitleLayout({
	type,
	id,
	children,
}: {
	type: MediaType;
	id: number;
	children: React.ReactNode;
}) {
	const { data: title, error, isError, isFetching, refetch } = useQuery(titleQuery(type, id));
	// Set on a season page, which has a short band instead of the stage.
	const { n } = useParams({ strict: false });
	// An address that names no season is one 404 page, not one inside the series.
	if (n !== undefined && (type !== "tv" || !/^\d{1,4}$/.test(n))) return <NotFoundPage />;
	if (error instanceof ApiRequestError && error.code === "NOT_FOUND") return <NotFoundPage />;
	const retry = <Button onClick={() => void refetch()}>Try again</Button>;
	if (!title) {
		if (!isError || isFetching) return <StageSkeleton label="Loading the title" />;
		return (
			<div className="px-4 pt-6 md:px-12">
				<CatalogError heading="h1" error={error} retry={() => void refetch()} />
			</div>
		);
	}
	if (title.unavailable) {
		return (
			<>
				<Stage name="Details unavailable" backdrop={null} poster={null} kicker="Removed" summary="The details for this title expired and could not be fetched again. Anything you tracked is kept.">
					{retry}
				</Stage>
			</>
		);
	}
	if (n !== undefined) {
		return (
			<>
				<Band backdrop={title.backdrop}>
					<HrefLink href={titlePath("tv", id)} className={buttonVariants({ variant: "secondary" })}>
						All seasons
					</HrefLink>
					<h1 className="text-3xl md:text-5xl">{title.name}</h1>
				</Band>
				<div className="space-y-4 px-4 pt-4 md:px-12">
					<div className="flex flex-wrap gap-2">
						<TitleStatus titleId={title.id} />
						<AddToList titleId={title.id} />
					</div>
					{children}
				</div>
			</>
		);
	}
	return (
		<>
			<Stage name={title.name} backdrop={title.backdrop} poster={title.poster} kicker={meta(title)} summary={title.overview} summaryFromTablet>
				<TitleStatus titleId={title.id} variant="default" />
				<a href="#your-tracking" className={cn(buttonVariants({ variant: "outline" }), "bg-void")}>
					Rate
				</a>
				<AddToList titleId={title.id} />
			</Stage>
			{children}
		</>
	);
}

function Providers({ type, id }: { type: MediaType; id: number }) {
	const { data, error, isError, isFetching, refetch } = useQuery(providersQuery(type, id));
	if (isError && !isFetching) return <CatalogError error={error} retry={() => void refetch()} />;
	if (!data) return <RailSkeleton label="Loading where to watch" />;
	const kinds = { stream: "Stream", rent: "Rent", buy: "Buy" } as const;
	return (
		<ProviderPanel
			region={data.region}
			href={data.link}
			providers={data.providers.map((p) => ({
				kind: kinds[p.offer],
				name: p.name,
			}))}
		/>
	);
}

/** `/title/$type/$tmdbId`: seasons or facts, and where to watch. */
export function TitleOverview({ type, id }: { type: MediaType; id: number }) {
	const { data: title } = useQuery(titleQuery(type, id));
	if (!title) return null;
	return <Overview title={title} type={type} id={id} />;
}

function Overview({ title, type, id }: { title: TitleView; type: MediaType; id: number }) {
	const { view } = useTracking(title.id);
	const progress = (season: number, total: number) =>
		view?.tracking
			? `${view.watched[season]?.length ?? 0} of ${plural(total, "episode")} watched`
			: plural(total, "episode");
	const film = title.mediaType === "movie";
	const about = (
		<section aria-label="About" className="space-y-3">
			<SectionHeading title={film ? "About the film" : "About the series"} />
			{title.overview ? <p className="text-sm md:hidden">{title.overview}</p> : null}
			<dl className="space-y-2 text-sm">
				{(
					[
						["Original title", title.originalName],
						["Released", title.releaseDate],
						["Running time", title.runtime && `${title.runtime} min`],
						["Status", title.status],
					] as const
				).map(([label, value]) =>
					value ? (
						<div key={label} className="flex justify-between gap-4 border-b border-line pb-2">
							<dt className="text-muted-foreground">{label}</dt>
							<dd className="font-bold">{value}</dd>
						</div>
					) : null,
				)}
			</dl>
		</section>
	);
	return (
		<>
			<div className="grid items-center md:grid-cols-2">
				{title.still ? (
					<img src={title.still} alt="" loading="lazy" className="aspect-video w-full object-cover" />
				) : null}
				<div className={title.still ? "space-y-6 px-4 pt-6 md:px-12" : "contents"}>
					<div className={title.still ? undefined : "self-start px-4 pt-6 md:px-12"}>{about}</div>
					<div className={title.still ? undefined : "self-start px-4 pt-6 md:px-12"}>
						<Providers type={type} id={id} />
					</div>
				</div>
			</div>
			<div className="max-w-4xl space-y-8 px-4 pt-8 md:px-12">
				{film ? null : (
					<section aria-label="Seasons">
						<SectionHeading title="Seasons" />
						{title.seasons.length ? (
							<ul>
								{title.seasons.map((season) => (
									<li key={season.number} className="border-b border-line">
										<HrefLink href={seasonPath(id, season.number)} className="flex min-h-11 items-center justify-between gap-3 py-3">
											<span className="text-sm font-bold underline underline-offset-4">{season.name}</span>
											<span className="text-xs text-muted-foreground">{progress(season.number, season.episodeCount)}</span>
										</HrefLink>
									</li>
								))}
							</ul>
						) : (
							<p className="text-sm text-muted-foreground">No seasons are listed yet.</p>
						)}
					</section>
				)}
				<YourTracking title={title} />
				<Reviews key={title.id} titleId={title.id} />
			</div>
		</>
	);
}

/** Up to here a row list; longer seasons get the number grid (DESIGN.md). */
const longSeason = 26;

function Episodes({
	titleId,
	season,
	view,
}: {
	titleId: string;
	season: SeasonView;
	view: "grid" | "list";
}) {
	const [selected, setSelected] = useState(1);
	const tracking = useTracking(titleId);
	const seen = new Set(tracking.view?.watched[season.number]);
	const episodes = season.episodes.map((episode) => ({
		number: episode.number,
		name: episode.name,
		meta: [episode.airDate ?? "No air date", episode.runtime && `${episode.runtime} min`]
			.filter(Boolean)
			.join(", "),
		watched: seen.has(episode.number),
		aired: episode.aired,
	}));
	if (!tracking.ready) return <RailSkeleton label="Loading your progress" />;
	const onMark = (number: number) =>
		tracking.save({ season: season.number, episodes: [number], watched: !seen.has(number) });
	const onUpTo = (episode: number) =>
		tracking.save({ upTo: { season: season.number, episode } });
	return view === "grid" ? (
		<EpisodeGrid
			episodes={episodes}
			selected={selected}
			onSelect={setSelected}
			onMark={onMark}
			onUpTo={onUpTo}
		/>
	) : (
		<EpisodeList episodes={episodes} onMark={onMark} onUpTo={onUpTo} />
	);
}

/** `/title/tv/$tmdbId/season/$n`. */
export function SeasonPage({ id, number, list }: { id: number; number: number; list: boolean }) {
	const { data: title } = useQuery(titleQuery("tv", id));
	const { data, error, isError, isFetching, refetch } = useQuery(seasonQuery(id, number));
	const long = (data?.episodes.length ?? 0) > longSeason;
	const view = long && !list ? "grid" : "list";
	const path = seasonPath(id, number);
	const missing = error instanceof ApiRequestError && error.code === "NOT_FOUND";

	return (
		<div className="max-w-4xl space-y-4">
			{title && title.seasons.length > 1 ? (
				<SeasonTabs
					linkAs={HrefLink}
					current={seasonLabel(number)}
					seasons={title.seasons.map((s) => ({
						label: seasonLabel(s.number),
						href: seasonPath(id, s.number),
					}))}
				/>
			) : null}
			<section aria-label={`${seasonLabel(number)} episodes`}>
				<SectionHeading title={seasonLabel(number)} />
				{missing ? (
					<StateBlock kind="info" label="404" title="This season is not listed">
						Choose another season of this series.
					</StateBlock>
				) : isError && !isFetching ? (
					<CatalogError heading="h1" error={error} retry={() => void refetch()} />
				) : !data ? (
					<RailSkeleton page label="Loading episodes" />
				) : data.episodes.length ? (
					<>
						{long ? (
							<div className="mb-4">
								<FilterTabs
									label="Episode view"
									linkAs={HrefLink}
									current={view}
									items={[
										{ key: "grid", label: "Numbers", href: path },
										{ key: "list", label: "List", href: `${path}?view=list` },
									]}
								/>
							</div>
						) : null}
						{title ? <Episodes key={number} titleId={title.id} season={data} view={view} /> : null}
					</>
				) : (
					<p className="text-sm text-muted-foreground">No episodes are listed yet.</p>
				)}
			</section>
			{title ? <CompletionOffer titleId={title.id} /> : null}
		</div>
	);
}
