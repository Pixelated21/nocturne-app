import { createFileRoute } from "@tanstack/react-router";

import { Page } from "@/components/pages";

export const Route = createFileRoute("/credits")({ component: Credits });

const link = "inline-flex min-h-11 items-center underline";

function Credits() {
	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">Credits</h1>
			<div className="max-w-2xl space-y-8 text-sm">
				<section aria-label="TMDB">
					<h2 className="mb-2 text-xl">TMDB</h2>
					<img src="/brand/tmdb.svg" alt="TMDB logo" className="mb-3 h-4 w-auto" />
					<p>This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
					<a href="https://www.themoviedb.org/" rel="noreferrer" className={link}>
						The Movie Database website
					</a>
				</section>
				<section aria-label="JustWatch">
					<h2 className="mb-2 text-xl">JustWatch</h2>
					<p>Streaming data by JustWatch.</p>
				</section>
				<section aria-label="Anime mapping">
					<h2 className="mb-2 text-xl">Anime mapping</h2>
					<p>Matching anime between catalogues uses data from Fribb/anime-lists, under the Open Database License 1.0.</p>
					<a href="https://github.com/Fribb/anime-lists" rel="noreferrer" className={link}>
						Fribb/anime-lists on GitHub
					</a>
				</section>
			</div>
		</Page>
	);
}
