import type { Scope } from "@nocturne/server/activity";
import { buttonVariants } from "@nocturne/ui/components/button";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { FeedRow } from "@nocturne/ui/components/social";
import { StateBlock } from "@nocturne/ui/components/states";
import { useInfiniteQuery } from "@tanstack/react-query";

import { HrefLink } from "@/components/href-link";
import { Page } from "@/components/pages";
import { when } from "@/lib/when";

import { activityQuery } from "./queries";
import { RowList } from "./rows";
import { sentence, target } from "./sentence";
import { FriendsAside } from "./friends-aside";

export function ActivityPage({ scope }: { scope: Scope }) {
	const feed = useInfiniteQuery(activityQuery(scope));
	const items = feed.data?.pages.flatMap((page) => page.items) ?? [];
	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">Activity</h1>
			<div className="mb-4">
				<FilterTabs
					linkAs={HrefLink}
					label="Activity"
					current={scope}
					items={[
						{ key: "friends", label: "Friends", href: "/activity" },
						{ key: "me", label: "Me", href: "/activity?scope=me" },
					]}
				/>
			</div>
			<div className="grid gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
				<div className="min-w-0">
				<RowList
					query={feed}
					count={items.length}
					empty={
						scope === "me" ? (
							<StateBlock
								kind="empty"
								label="Empty"
								title="No activity yet"
								actions={
									<HrefLink href="/discover" className={buttonVariants()}>
										Browse trending
									</HrefLink>
								}
							>
								What you track, review and list shows up here.
							</StateBlock>
						) : (
							<StateBlock
								kind="empty"
								label="Empty"
								title="Nothing from friends yet"
								actions={
									<HrefLink href="/friends" className={buttonVariants()}>
										Find friends
									</HrefLink>
								}
							>
								What your friends track, review and list shows up here.
							</StateBlock>
						)
					}
				>
					{items.map((item) => (
						<FeedRow
							key={item.id}
							linkAs={HrefLink}
							who={item.handle}
							text={sentence(item)}
							when={when(item.createdAt)}
							poster={item.title?.poster}
							href={target(item, scope)}
						/>
					))}
				</RowList>
				</div>
				<FriendsAside />
			</div>
		</Page>
	);
}
