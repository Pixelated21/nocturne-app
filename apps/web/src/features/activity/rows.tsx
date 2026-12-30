import { Button } from "@nocturne/ui/components/button";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";

/** Loading, failed, empty, or the rows with a way to older ones. */
export function RowList({
	query,
	count,
	empty,
	children,
}: {
	query: {
		isPending: boolean;
		isError: boolean;
		hasNextPage: boolean;
		isFetchingNextPage: boolean;
		refetch: () => unknown;
		fetchNextPage: () => unknown;
	};
	count: number;
	empty: React.ReactNode;
	children: React.ReactNode;
}) {
	if (query.isError && !count) {
		return (
			<StateBlock
				kind="error"
				label="Error"
				title="This did not load"
				actions={<Button onClick={() => void query.refetch()}>Try again</Button>}
			>
				Nothing you saved is lost.
			</StateBlock>
		);
	}
	if (query.isPending) return <RailSkeleton label="Loading" />;
	if (!count) return empty;
	return (
		<>
			<ul>{children}</ul>
			{query.hasNextPage ? (
				<Button
					variant="secondary"
					className="mt-6"
					disabled={query.isFetchingNextPage}
					onClick={() => void query.fetchNextPage()}
				>
					{query.isFetchingNextPage ? "Loading" : "Load more"}
				</Button>
			) : null}
		</>
	);
}
