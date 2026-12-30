import { PersonRow } from "@nocturne/ui/components/social";
import { useQuery } from "@tanstack/react-query";

import { HrefLink } from "@/components/href-link";
import { friendsQuery } from "@/features/friends/queries";

/** Whose activity this is, on wide screens. It is extra: a failure leaves the feed alone. */
export function FriendsAside() {
	const { data } = useQuery(friendsQuery());
	if (!data) return null;
	return (
		<section aria-label="Your friends" className="hidden min-w-0 lg:block">
			<h2 className="text-xl">Your friends</h2>
			{data.items.length ? (
				<ul>
					{data.items.slice(0, 6).map((person) => (
						<PersonRow
							key={person.id}
							linkAs={HrefLink}
							name={person.handle}
							href={`/u/${person.handle}`}
							detail="Friend"
						/>
					))}
				</ul>
			) : (
				<p className="py-3 text-sm text-muted-foreground">No friends yet.</p>
			)}
			<HrefLink href="/friends" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
				All friends
			</HrefLink>
		</section>
	);
}
