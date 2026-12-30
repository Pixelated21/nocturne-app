import type { ImportItem, ImportJob, MatchState, OnConflict } from "@nocturne/server/imports";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { JobProgress, MatchRow } from "@nocturne/ui/components/import-review";
import { Input } from "@nocturne/ui/components/input";
import { minutes } from "@nocturne/ui/lib/wait";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { HrefLink } from "@/components/href-link";
import { Page } from "@/components/pages";
import { searchQuery } from "@/features/catalog/queries";
import { meQuery } from "@/features/profile/queries";
import { ApiRequestError } from "@/lib/errors";
import { useWait } from "@/lib/use-wait";

import { choiceLabels, titled } from "./labels";
import {
	applyMutation,
	cancelMutation,
	chooseMutation,
	importItemsQuery,
	importQuery,
	isWorking,
	latestImportQuery,
	sampleImportMutation,
	uploadMutation,
} from "./queries";

const open = ["uploaded", "matching", "review", "applying"];

const Frame = ({ children }: { children: React.ReactNode }) => (
	<Page>
		<h1 className="mb-5 text-3xl md:text-5xl">Import</h1>
		<div className="max-w-6xl space-y-6">{children}</div>
	</Page>
);

const Failed = ({ retry }: { retry: () => void }) => (
	<StateBlock kind="error" label="Error" title="Your import did not load" actions={<Button onClick={retry}>Try again</Button>}>
		The import is kept on the server.
	</StateBlock>
);

/** `/settings/import`: goes to the open job if there is one, otherwise the upload form. */
export function ImportPage() {
	const latest = useQuery(latestImportQuery());
	// Already loaded by the signed-in layout.
	const demo = useQuery(meQuery()).data?.profile.kind === "demo";
	// A cached answer may predate an apply or a cancel: only a fresh one may send you on.
	if (!latest.data || !latest.isFetchedAfterMount) {
		return (
			<Frame>
				{latest.isError && !latest.isFetching ? (
					<Failed retry={() => void latest.refetch()} />
				) : (
					<RailSkeleton label="Loading your import" />
				)}
			</Frame>
		);
	}
	const { job } = latest.data;
	if (job && open.includes(job.status)) {
		return <Navigate to="/settings/import/$jobId" params={{ jobId: job.id }} replace />;
	}
	return (
		<Frame>
			{demo ? <SampleForm /> : <UploadForm />}
			{job ? (
				<p className="text-sm">
					<HrefLink href={`/settings/import/${job.id}`} className="inline-flex min-h-11 items-center underline underline-offset-4">
						See your last import
					</HrefLink>
				</p>
			) : null}
		</Frame>
	);
}

function SampleForm() {
	const navigate = useNavigate();
	const sample = useMutation(sampleImportMutation(useQueryClient()));
	const wait = useWait(sample.error);
	return (
		<div className="space-y-3 rounded-md border border-dashed border-input p-5">
			<p className="text-sm">
				The demo cannot upload files. Try an import with a small Letterboxd file of four films; you review every match
				before anything is added.
			</p>
			{sample.error ? (
				<p role="alert" className="text-sm font-semibold text-destructive">
					{sample.error.message}
					{wait > 0 ? ` Try again in ${minutes(wait)}.` : ""}
				</p>
			) : null}
			<Button
				disabled={sample.isPending || wait > 0}
				onClick={() =>
					sample.mutate(undefined, {
						onSuccess: (job) => void navigate({ to: "/settings/import/$jobId", params: { jobId: job.id } }),
					})
				}
			>
				{sample.isPending ? "Starting" : wait > 0 ? `Import the sample file (${minutes(wait)})` : "Import the sample file"}
			</Button>
		</div>
	);
}

function UploadForm() {
	const navigate = useNavigate();
	const upload = useMutation(uploadMutation(useQueryClient()));
	const [file, setFile] = useState<File | null>(null);
	const wait = useWait(upload.error);
	return (
		<form
			className="grid gap-6 rounded-md border border-dashed border-input p-5 lg:grid-cols-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (!file || upload.isPending || wait > 0) return;
				upload.mutate(file, {
					onSuccess: (job) => void navigate({ to: "/settings/import/$jobId", params: { jobId: job.id } }),
				});
			}}
		>
			<div className="min-w-0 space-y-3">
			<label htmlFor="file" className="block text-sm font-bold">
				Letterboxd ZIP or AniList JSON
			</label>
			<p id="file-hint" className="text-xs text-muted-foreground">
				Up to 5 MB. A Letterboxd CSV works too. You review every match before anything is added.
			</p>
			<input
				id="file"
				type="file"
				accept=".zip,.csv,.json"
				aria-describedby="file-hint"
				onChange={(event) => setFile(event.target.files?.[0] ?? null)}
				className="block min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-secondary file:px-4 file:font-bold file:text-foreground"
			/>
			{upload.error ? (
				<p role="alert" className="text-sm font-semibold text-destructive">
					{upload.error.message}
					{wait > 0 ? ` Try again in ${minutes(wait)}.` : ""}
				</p>
			) : null}
			<Button type="submit" disabled={!file || upload.isPending || wait > 0}>
				{upload.isPending ? "Uploading" : wait > 0 ? `Upload (${minutes(wait)})` : "Upload"}
			</Button>
			</div>
			<div className="space-y-2">
				<h2 className="text-sm font-bold">Where to get your file</h2>
			<ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
				<li>Letterboxd: open Settings, Data, then Export your data.</li>
				<li>AniList: open Settings, Account, then GDPR Data Download. Anime is imported; manga is not.</li>
			</ul>
			</div>
		</form>
	);
}

/** `/settings/import/$jobId`. */
export function ImportJobPage({ id, state }: { id: string; state?: MatchState }) {
	const query = useQuery(importQuery(id));
	const job = query.data;
	if (query.error instanceof ApiRequestError && query.error.code === "NOT_FOUND") {
		return (
			<Frame>
				<StateBlock kind="info" label="404" title="This import does not exist" actions={<StartAgain />}>
					Check the address, or start a new import.
				</StateBlock>
			</Frame>
		);
	}
	return (
		<Frame>
			{!job ? (
				query.isError && !query.isFetching ? (
					<Failed retry={() => void query.refetch()} />
				) : (
					<RailSkeleton label="Loading your import" />
				)
			) : (
				<Job job={job} state={state} />
			)}
		</Frame>
	);
}

const StartAgain = () => (
	<HrefLink href="/settings/import" className={buttonVariants({ variant: "secondary" })}>
		Import a file
	</HrefLink>
);

function Job({ job, state }: { job: ImportJob; state?: MatchState }) {
	const queryClient = useQueryClient();
	const apply = useMutation(applyMutation(queryClient, job.id));
	const cancel = useMutation(cancelMutation(queryClient, job.id));
	const [onConflict, setOnConflict] = useState<OnConflict>("keep");
	const [confirming, setConfirming] = useState(false);
	const { counts } = job;

	const cancelButton = (
		<>
			<Button variant="ghost" disabled={cancel.isPending || apply.isPending} onClick={() => setConfirming(true)}>
				Cancel import
			</Button>
			<ConfirmDialog
				open={confirming}
				onOpenChange={setConfirming}
				title="Cancel this import?"
				confirmLabel="Cancel the import"
				onConfirm={() => {
					setConfirming(false);
					cancel.mutate();
				}}
			>
				Your choices for this file are dropped. Your library is not changed.
			</ConfirmDialog>
		</>
	);

	if (isWorking(job.status)) {
		return (
			<>
				<JobProgress label="Titles matched" done={counts.total - counts.pending} total={counts.total} />
				<p className="text-sm text-muted-foreground">You can leave this page. Matching carries on.</p>
				{cancelButton}
			</>
		);
	}
	if (job.status === "done") {
		return (
			<StateBlock
				kind="info"
				label="Done"
				title="Import finished"
				actions={
					<>
						<HrefLink href="/library?status=completed" className={buttonVariants()}>
							Open your library
						</HrefLink>
						<StartAgain />
					</>
				}
			>
				{counts.added} added, {counts.updated} updated, {counts.unchanged} left as they were.{" "}
				{counts.skipped + counts.unmatched + counts.ambiguous} not imported, of {counts.total} in your file.
				{counts.merged ? ` ${counts.merged} joined with another season of the same series.` : null}
				{counts.manga ? ` ${counts.manga} manga skipped.` : null}
			</StateBlock>
		);
	}
	if (job.status === "failed" || job.status === "cancelled") {
		return (
			<StateBlock
				kind={job.status === "failed" ? "error" : "info"}
				label={job.status === "failed" ? "Error" : "Cancelled"}
				title={job.status === "failed" ? "Matching did not finish" : "This import was cancelled"}
				actions={<StartAgain />}
			>
				{job.status === "failed"
					? "The catalogue kept failing. Your library was not changed. Upload the file again."
					: "Nothing more will be added from this file."}
			</StateBlock>
		);
	}
	if (job.status === "applying") {
		return (
			<StateBlock
				kind="info"
				label="Applying"
				title="Adding titles to your library"
				actions={
					<>
						<Button disabled={apply.isPending} onClick={() => apply.mutate(onConflict)}>
							{apply.isPending ? "Applying" : "Finish applying"}
						</Button>
						{cancelButton}
					</>
				}
			>
				If this stopped part way, finish it here. Titles are never added twice.
			</StateBlock>
		);
	}

	const tab = (key: string, label: string, count: number) => ({
		key,
		label,
		count,
		href: `/settings/import/${job.id}${key === "all" ? "" : `?state=${key}`}`,
	});
	return (
		<div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
			<div className="min-w-0 space-y-6">
			<FilterTabs
				linkAs={HrefLink}
				label="Matches"
				current={state ?? "all"}
				items={[
					tab("all", "All", counts.total),
					tab("ambiguous", "Choose one", counts.ambiguous),
					tab("unmatched", "Not found", counts.unmatched),
					tab("matched", "Matched", counts.matched),
					tab("skipped", "Skipped", counts.skipped),
				]}
			/>
			{counts.manga ? (
				<p className="text-xs text-muted-foreground">{counts.manga} manga skipped. Only anime is imported.</p>
			) : null}
			{counts.ignoredRows ? (
				<p className="text-xs text-muted-foreground">{counts.ignoredRows} rows without a title were left out.</p>
			) : null}
			<Rows id={job.id} state={state} />
			</div>
			<div className="space-y-6 lg:sticky lg:top-4">
			<fieldset className="space-y-1 rounded-md bg-card p-4">
				<legend className="sr-only">Titles already in your library</legend>
				<p aria-hidden="true" className="text-sm font-bold">
					Titles already in your library
				</p>
				{(
					[
						["keep", "Keep what I have"],
						["replace", "Replace with the file"],
					] as const
				).map(([value, label]) => (
					<label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
						<input
							type="radio"
							name="onConflict"
							className="size-6 accent-pink"
							checked={onConflict === value}
							onChange={() => setOnConflict(value)}
						/>
						{label}
					</label>
				))}
			</fieldset>
			<div className="flex flex-wrap items-center gap-3">
				<Button disabled={!counts.matched || apply.isPending} onClick={() => apply.mutate(onConflict)}>
					{apply.isPending ? "Applying" : `Apply ${counts.matched} ${counts.matched === 1 ? "title" : "titles"}`}
				</Button>
				{cancelButton}
				<p className="text-xs text-muted-foreground">Nothing changes until you apply.</p>
			</div>
			</div>
		</div>
	);
}

function Rows({ id, state }: { id: string; state?: MatchState }) {
	const query = useInfiniteQuery(importItemsQuery(id, state));
	const items = query.data?.pages.flatMap((page) => page.items);
	if (!items) {
		return query.isError && !query.isFetching ? (
			<Failed retry={() => void query.refetch()} />
		) : (
			<RailSkeleton label="Loading matches" />
		);
	}
	return (
		<section aria-label="Review matches">
			<h2 className="text-xl">Review matches</h2>
			{items.length ? (
				<ul>
					{items.map((item) => (
						<Row key={item.rowNo} id={id} item={item} />
					))}
				</ul>
			) : (
				<p className="py-4 text-sm text-muted-foreground">No rows here.</p>
			)}
			{query.hasNextPage ? (
				<Button
					variant="secondary"
					className="mt-3"
					disabled={query.isFetchingNextPage}
					onClick={() => void query.fetchNextPage()}
				>
					{query.isFetchingNextPage ? "Loading" : "Load more"}
				</Button>
			) : null}
		</section>
	);
}

function Row({ id, item }: { id: string; item: ImportItem }) {
	const choose = useMutation(chooseMutation(useQueryClient(), id));
	const [searching, setSearching] = useState(false);
	const { anime } = item.row;
	// An AniList file has no titles: the name is the match's, or the entry number.
	const chosen = item.candidates.find((c) => c.titleId === item.titleId) ?? item.candidates[0];
	const source = anime
		? `${chosen ? titled(chosen.name, chosen.year) : "AniList entry"} (AniList ${anime.id})`
		: titled(item.row.name, item.row.year).replace(/, (\d{4})$/, " ($1)");
	const state = item.matchState === "pending" ? "unmatched" : item.matchState;
	const labels = choiceLabels(item.candidates);
	return (
		<MatchRow
			match={{
				id: `row-${item.rowNo}`,
				source,
				state,
				choices: item.candidates.map((c, i) => ({ id: c.titleId, label: labels[i] as string, poster: c.posterUrl })),
			}}
			value={item.titleId}
			disabled={choose.isPending}
			onChoose={(titleId) => choose.mutate({ rowNo: item.rowNo, choice: { titleId } })}
			onSkip={() => choose.mutate({ rowNo: item.rowNo, choice: { skip: true } })}
			details={anime ? <AnimeDetails item={item} /> : null}
			search={
				state === "unmatched" || searching ? (
					<FindFilm
						rowNo={item.rowNo}
						source={source}
						name={anime ? "" : item.row.name}
						type={anime ? "all" : "movie"}
						onPick={(tmdbId, type) =>
							choose.mutate(
								{ rowNo: item.rowNo, choice: { tmdbId, type } },
								{ onSuccess: () => setSearching(false) },
							)
						}
					/>
				) : (
					<Button variant="ghost" className="mt-1" aria-label={`Search instead for ${source}`} onClick={() => setSearching(true)}>
						Search instead
					</Button>
				)
			}
		/>
	);
}

const statusLabels = {
	want: "Want to watch",
	watching: "Watching",
	completed: "Completed",
	on_hold: "On hold",
	dropped: "Dropped",
};

const range = ([season, from, to]: [number, number, number]) =>
	`${season ? `season ${season}` : "specials"}, ${from === to ? `episode ${from}` : `episodes ${from} to ${to}`}`;

/** What the AniList entry says, and where its progress will go. */
function AnimeDetails({ item }: { item: ImportItem }) {
	const { anime, status, rating } = item.row;
	const place = item.matchState === "matched" ? anime?.place : null;
	return (
		<div className="text-xs text-muted-foreground">
			<p>
				{statusLabels[status]}
				{rating ? `, rated ${rating} of 10` : ""}
				{anime?.progress ? `, ${anime.progress} watched` : ""}
			</p>
			{place?.marks.length ? <p>Marks {place.marks.map(range).join("; ")}.</p> : null}
			{place?.unknownSeason ? <p>Episodes are not marked: the season of this entry is unknown.</p> : null}
			{anime ? (
				<a
					href={`https://anilist.co/anime/${anime.id}`}
					target="_blank"
					rel="noreferrer"
					className="inline-flex min-h-11 items-center underline"
				>
					Open AniList entry {anime.id}
				</a>
			) : null}
		</div>
	);
}

function FindFilm({
	rowNo,
	source,
	name,
	type,
	onPick,
}: {
	rowNo: number;
	source: string;
	name: string;
	type: "movie" | "all";
	onPick: (tmdbId: number, type: "movie" | "tv") => void;
}) {
	const [text, setText] = useState(name.slice(0, 100));
	const [q, setQ] = useState("");
	const results = useQuery({ ...searchQuery({ q, type }), enabled: !!q });
	const found = results.data?.items.slice(0, 5);
	return (
		<div className="mt-2 max-w-md">
			<form
				role="search"
				aria-label={`Search for ${source}`}
				className="flex items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					setQ(text.trim());
				}}
			>
				<div className="min-w-0 flex-1">
					<label htmlFor={`search-${rowNo}`} className="mb-1 block text-xs text-muted-foreground">
						Search for it
					</label>
					<Input id={`search-${rowNo}`} type="search" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
				</div>
				<Button type="submit" variant="secondary" disabled={!text.trim()}>
					Search
				</Button>
			</form>
			{!q ? null : results.isError ? (
				<p role="alert" className="mt-2 text-sm font-semibold text-destructive">
					{results.error.message}
				</p>
			) : !found ? (
				<p role="status" className="mt-2 text-sm">
					Searching
				</p>
			) : found.length ? (
				<ul className="mt-2 space-y-1">
					{found.map((film) => {
						const year = film.releaseDate ? Number(film.releaseDate.slice(0, 4)) : null;
						// A film and a series can share a name and a year.
						const kind = type === "all" ? (film.mediaType === "tv" ? ", series" : ", film") : "";
						const label = `${titled(film.name, year)}${kind}`;
						return (
							<li key={`${film.mediaType}-${film.id}`} className="flex items-center gap-3 rounded-md bg-card p-2">
								<span className="min-w-0 flex-1 text-sm wrap-anywhere">{label}</span>
								<Button variant="secondary" aria-label={`Use ${label}`} onClick={() => onPick(film.id, film.mediaType)}>
									Use
								</Button>
							</li>
						);
					})}
				</ul>
			) : (
				<p role="status" className="mt-2 text-sm">
					Nothing found. Try another spelling.
				</p>
			)}
		</div>
	);
}
