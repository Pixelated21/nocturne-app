export type NotificationItem = {
	id: string;
	type: "friend_request" | "friend_accept" | "party_invite";
	/** Who it is about. */
	handle: string;
	read: boolean;
	/** Set for an invitation. */
	party: { id: string; name: string } | null;
	createdAt: string;
};

export type NotificationPage = { items: NotificationItem[]; nextCursor: string | null };
