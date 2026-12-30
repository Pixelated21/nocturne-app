import { FeedRow } from "@nocturne/ui/components/social";
import { useInfiniteQuery } from "@tanstack/react-query";

import { HrefLink } from "@/components/href-link";
import { when } from "@/lib/when";

import { activityQuery } from "./queries";
import { RowList } from "./rows";
import { sentence, target } from "./sentence";

/** What friends did lately, beside the friends list. Phones reach the feed from Profile. */
export function RecentActivity() {
	const feed = useInfiniteQuery(activityQuery("friends"));
	const items = feed.data?.pages.flatMap((page) => page.items).slice(0, 6) ?? [];
	return (
		<section aria-label="Recent activity" className="hidden min-w-0 lg:block">
			<h2 className="text-xl">Recent activity</h2>
			<RowList
				query={{ ...feed, hasNextPage: false }}
				count={items.length}
				empty={<p className="py-3 text-sm text-muted-foreground">What your friends track shows up here.</p>}
			>
				{items.map((item) => (
					<FeedRow
						key={item.id}
						linkAs={HrefLink}
						who={item.handle}
						text={sentence(item)}
						when={when(item.createdAt)}
						poster={item.title?.poster}
						href={target(item, "friends")}
					/>
				))}
			</RowList>
			<HrefLink href="/activity" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
				All activity
			</HrefLink>
		</section>
	);
}
