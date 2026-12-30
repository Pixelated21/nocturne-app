import { Button } from "@nocturne/ui/components/button";
import { ListRows } from "@nocturne/ui/components/lists";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { useQuery } from "@tanstack/react-query";

import { HrefLink } from "@/components/href-link";
import { NotFoundPage, Page } from "@/components/pages";
import { ApiRequestError } from "@/lib/errors";

import { listRow } from "./lists-page";
import { sharedListQuery } from "./queries";

/** `/l/$token`: read only, and nothing about the owner but the handle. */
export function SharedListPage({ token }: { token: string }) {
	const { data, error, isError, isFetching, refetch } = useQuery(sharedListQuery(token));
	if (error instanceof ApiRequestError && error.code === "NOT_FOUND") return <NotFoundPage />;
	if (!data) {
		return (
			<Page>
				{isError && !isFetching ? (
					<StateBlock
						heading="h1"
						kind="error"
						label="Error"
						title="This list did not load"
						actions={<Button onClick={() => void refetch()}>Try again</Button>}
					>
						The link may still be good.
					</StateBlock>
				) : (
					<RailSkeleton page label="Loading the list" />
				)}
			</Page>
		);
	}
	return (
		<Page>
			<h1 className="text-3xl wrap-anywhere md:text-5xl">{data.name}</h1>
			<p className="mt-2 text-sm text-muted-foreground">A list by @{data.handle}</p>
			{data.description ? (
				<p className="mt-3 max-w-xl text-sm wrap-anywhere">{data.description}</p>
			) : null}
			<div className="mt-6">
				{data.items.length ? (
					<ListRows linkAs={HrefLink} rows={data.items.map(listRow)} />
				) : (
					<StateBlock kind="empty" label="Empty" title="Nothing on this list yet">
						Its owner has not added any titles.
					</StateBlock>
				)}
			</div>
		</Page>
	);
}
