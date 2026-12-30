import { cn } from "@nocturne/ui/lib/utils";
import { buttonVariants } from "@nocturne/ui/components/button";
import { FilmStrip, Stage } from "@nocturne/ui/components/stage";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { HrefLink } from "@/components/href-link";
import { trendingQuery } from "@/features/catalog/queries";
import { toSummary } from "@/features/catalog/results";
import { DemoButton } from "@/features/demo/demo-button";
import { titleQuery } from "@/features/titles/queries";

export function Landing() {
	// A failure here only drops the artwork and strip: signing up still works.
	const { data } = useQuery(trendingQuery("movie"));
	const trending = data?.items.slice(0, 5) ?? [];
	// A full stage needs textless art, which only the title itself carries.
	const details = useQueries({
		queries: trending.map((t) => titleQuery(t.mediaType, t.id)),
	});
	const items = trending.map((item, i) => ({ item, backdrop: details[i]?.data?.backdrop ?? null }));
	// Titles with good art go first, once all of them have answered.
	if (details.every((d) => !d.isPending)) items.sort((a, b) => Number(!a.backdrop) - Number(!b.backdrop));
	const [chosen, setChosen] = useState<string>();
	const key = (i: (typeof items)[number]) => `${i.item.mediaType}-${i.item.id}`;
	const current = items.find((i) => key(i) === chosen) ?? items[0];
	const shown = current && toSummary(current.item);
	return (
		<>
			<Stage
				wide
				name={current?.item.name ?? "Nocturne"}
				heading="Track the films, series and anime you watch"
				backdrop={current?.backdrop ?? null}
				poster={current?.item.poster ?? null}
				summary="Mark episodes, rate titles, build lists and host watch parties with friends. Nocturne does not play or sell video."
				strip={
					current ? (
						<FilmStrip
							label="Trending this week"
							selected={key(current)}
							onSelect={setChosen}
							frames={items.map((i) => ({
								id: key(i),
								name: i.item.name,
								detail: toSummary(i.item).meta,
								backdrop: i.item.backdrop,
								poster: i.item.poster,
							}))}
						/>
					) : null
				}
			>
				<DemoButton />
				<Link to="/signup" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "bg-void")}>
					Sign up
				</Link>
				<p className="w-full text-xs font-semibold">No form. A private sample account, deleted after a day.</p>
				{current && shown?.href ? (
					<HrefLink href={shown.href} className="flex min-h-11 items-center text-sm underline underline-offset-4">
						{current.item.name}
						{current.item.releaseDate ? `, ${current.item.releaseDate.slice(0, 4)}` : ""}
					</HrefLink>
				) : null}
			</Stage>
		</>
	);
}
