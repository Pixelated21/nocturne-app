import { Button } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { SectionHeading } from "@nocturne/ui/components/poster";
import { ReviewCard, ReviewForm } from "@nocturne/ui/components/social";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { useSignIn } from "@/lib/use-sign-in";
import { ApiRequestError } from "@/lib/errors";

import { deleteReviewMutation, reviewsQuery, saveReviewMutation } from "./queries";

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });
const when = (review: { createdAt: string; updatedAt: string }) =>
	`${date.format(new Date(review.createdAt))}${review.updatedAt === review.createdAt ? "" : ", edited"}`;

/** The reviews of one title, with the caller's own first. */
export function Reviews({ titleId }: { titleId: string }) {
	const session = authClient.useSession();
	const signIn = useSignIn();
	const queryClient = useQueryClient();
	const query = useInfiniteQuery(reviewsQuery(titleId));
	const save = useMutation(saveReviewMutation(queryClient, titleId));
	const remove = useMutation({
		...deleteReviewMutation(queryClient, titleId),
		onError: (error) => toast.error("Not deleted", { description: error.message }),
	});
	const [editing, setEditing] = useState(false);
	const [confirming, setConfirming] = useState(false);

	const mine = query.data?.pages[0]?.mine ?? null;
	const others = query.data?.pages.flatMap((page) => page.items) ?? [];

	const write = () => {
		if (!session.data) return signIn();
		save.reset();
		setEditing(true);
	};

	const failure = save.error instanceof ApiRequestError ? save.error : null;

	return (
		<section aria-label="Reviews" className="space-y-3">
			<SectionHeading title="Reviews" />
			{!query.data ? (
				query.isError && !query.isFetching ? (
					<StateBlock
						kind="error"
						label="Error"
						title="Reviews did not load"
						actions={<Button onClick={() => void query.refetch()}>Try again</Button>}
					>
						{query.error.message}
					</StateBlock>
				) : (
					<RailSkeleton label="Loading reviews" />
				)
			) : (
				<>
					{editing ? (
						<ReviewForm
							initial={mine}
							pending={save.isPending}
							error={failure?.fields?.body ?? save.error?.message}
							invalid={!!failure?.fields?.body}
							onCancel={() => setEditing(false)}
							onSubmit={(review) => save.mutate(review, { onSuccess: () => setEditing(false) })}
						/>
					) : mine ? (
						<ReviewCard
							who={mine.handle}
							rating={mine.rating}
							when={`Your review, ${when(mine)}${mine.containsSpoilers ? ", marked as spoilers" : ""}`}
							actions={
								<>
									<Button variant="secondary" autoFocus={save.isSuccess} onClick={write}>
										Edit review
									</Button>
									<Button variant="ghost" onClick={() => setConfirming(true)}>
										Delete review
									</Button>
								</>
							}
						>
							{mine.body}
						</ReviewCard>
					) : (
						<Button variant="secondary" disabled={session.isPending} onClick={write}>
							Write a review
						</Button>
					)}
					{others.map((review) => (
						<ReviewCard
							key={review.id}
							who={review.handle}
							rating={review.rating}
							when={when(review)}
							spoiler={review.containsSpoilers}
						>
							{review.body}
						</ReviewCard>
					))}
					{!editing && !mine && !others.length ? (
						<p className="text-sm text-muted-foreground">No reviews yet.</p>
					) : null}
					{query.hasNextPage ? (
						<>
							{query.isFetchNextPageError ? (
								<p role="alert" className="text-sm font-semibold text-destructive">
									More reviews did not load.
								</p>
							) : null}
							<Button
								variant="secondary"
								disabled={query.isFetchingNextPage}
								onClick={() => void query.fetchNextPage()}
							>
								Show more reviews
							</Button>
						</>
					) : null}
				</>
			)}
			<ConfirmDialog
				open={confirming}
				onOpenChange={setConfirming}
				title="Delete your review?"
				confirmLabel="Delete"
				onConfirm={() => {
					setConfirming(false);
					save.reset();
					remove.mutate();
				}}
			>
				The text of your review is deleted. Your rating and tracking stay.
			</ConfirmDialog>
		</section>
	);
}
