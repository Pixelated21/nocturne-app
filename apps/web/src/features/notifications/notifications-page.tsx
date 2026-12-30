import type { NotificationItem } from "@nocturne/server/notifications";
import { Button } from "@nocturne/ui/components/button";
import { FeedRow } from "@nocturne/ui/components/social";
import { StateBlock } from "@nocturne/ui/components/states";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { HrefLink } from "@/components/href-link";
import { Page } from "@/components/pages";
import { RowList } from "@/features/activity/rows";
import { meQuery } from "@/features/profile/queries";
import { when } from "@/lib/when";

import { markReadMutation, notificationsQuery } from "./queries";

const kinds = {
	friend_request: { text: "sent you a friend request", href: () => "/friends/requests" },
	friend_accept: {
		text: "accepted your friend request",
		href: (item: NotificationItem) => `/u/${item.handle}`,
	},
	party_invite: {
		text: "invited you to a party",
		href: (item: NotificationItem) => (item.party ? `/party/${item.party.id}` : "/parties"),
	},
};

export function NotificationsPage() {
	const list = useInfiniteQuery(notificationsQuery());
	const { data: me } = useQuery(meQuery());
	const mark = useMutation(markReadMutation(useQueryClient()));
	const items = list.data?.pages.flatMap((page) => page.items) ?? [];
	const unread = !!me?.unread || items.some((item) => !item.read);
	return (
		<Page>
			<div className="mb-5 flex max-w-3xl flex-wrap items-center justify-between gap-3">
				<h1 className="text-3xl md:text-5xl">Notifications</h1>
				{unread ? (
					<Button variant="secondary" disabled={mark.isPending} onClick={() => mark.mutate({ all: true })}>
						Mark all read
					</Button>
				) : null}
			</div>
			<div className="max-w-3xl">
				<RowList
					query={list}
					count={items.length}
					empty={
						<StateBlock kind="empty" label="Empty" title="No notifications">
							Friend requests, acceptances and party invitations appear here.
						</StateBlock>
					}
				>
					{items.map((item) => (
						<FeedRow
							key={item.id}
							linkAs={HrefLink}
							who={item.handle}
							text={item.party ? `invited you to the party ${item.party.name}` : kinds[item.type].text}
							when={when(item.createdAt)}
							href={kinds[item.type].href(item)}
							unread={!item.read}
							onClick={() => {
								if (!item.read) mark.mutate({ ids: [item.id] });
							}}
						/>
					))}
				</RowList>
			</div>
		</Page>
	);
}
