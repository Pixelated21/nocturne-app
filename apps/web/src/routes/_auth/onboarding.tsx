import { Button } from "@nocturne/ui/components/button";
import { ChoiceChips } from "@nocturne/ui/components/choice-chips";
import { Field } from "@nocturne/ui/components/field";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { meQuery, saveProfileMutation } from "@/features/profile/queries";
import { ApiRequestError } from "@/lib/errors";
import { safeRedirect } from "@/lib/redirect";

export const Route = createFileRoute("/_auth/onboarding")({
	validateSearch: (search: Record<string, unknown>): { redirect?: string } =>
		safeRedirect(search.redirect) ? { redirect: safeRedirect(search.redirect) } : {},
	component: Onboarding,
});

const types = [
	{ value: "movie", label: "Films" },
	{ value: "tv", label: "Series" },
	{ value: "anime", label: "Anime" },
];
// TMDB genre ids.
const genres = [
	{ value: "18", label: "Drama" },
	{ value: "53", label: "Thriller" },
	{ value: "35", label: "Comedy" },
	{ value: "878", label: "Science fiction" },
	{ value: "10749", label: "Romance" },
	{ value: "27", label: "Horror" },
];

function Onboarding() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data } = useSuspenseQuery(meQuery());
	// The values the form started with: a refetch after saving must not change them.
	const [profile] = useState(data.profile);
	const save = useMutation(saveProfileMutation(queryClient));
	const fields = save.error instanceof ApiRequestError ? save.error.fields : undefined;
	const router = useRouter();
	const { redirect } = Route.useSearch();
	const done = () => (redirect ? router.history.push(redirect) : void navigate({ to: "/discover" }));

	return (
		<div className="w-full px-4 pt-6 pb-10 md:px-12 md:pt-10">
			<h1 className="mb-5 text-3xl md:text-5xl">Set up your profile</h1>
			<form
				className="max-w-xl space-y-6"
				onSubmit={(event) => {
					event.preventDefault();
					const form = new FormData(event.currentTarget);
					save.mutate(
						{
							handle: String(form.get("handle")),
							preferredTypes: form.getAll("types") as ("movie" | "tv" | "anime")[],
							preferredGenres: form.getAll("genres").map(Number),
							region: String(form.get("region")).toUpperCase(),
							onboarded: true,
						},
						{ onSuccess: done },
					);
				}}
			>
				<Field
					id="handle"
					name="handle"
					label="Handle"
					defaultValue={profile.handle}
					required
					pattern="[A-Za-z0-9_]{3,20}"
					hint="3 to 20 letters, numbers or underscores."
					error={fields?.handle}
				/>
				<ChoiceChips legend="What you watch" name="types" options={types} selected={profile.preferredTypes} />
				<ChoiceChips legend="Genres" name="genres" options={genres} selected={profile.preferredGenres.map(String)} />
				<Field
					id="region"
					name="region"
					label="Region for providers"
					defaultValue={profile.region}
					required
					pattern="[A-Za-z]{2}"
					maxLength={2}
					hint="Two-letter country code, for example US or JM."
					error={fields?.region}
				/>
				{save.error && !fields ? (
					<p role="alert" className="rounded-md border border-orange p-3 text-sm font-semibold">
						{save.error.message}
					</p>
				) : null}
				<div className="flex gap-2">
					<Button type="submit" disabled={save.isPending}>
						Save
					</Button>
					<Button
						type="button"
						variant="ghost"
						disabled={save.isPending}
						onClick={() => save.mutate({ onboarded: true }, { onSuccess: done })}
					>
						Skip
					</Button>
				</div>
			</form>
		</div>
	);
}
