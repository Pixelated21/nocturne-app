/** One signed-in browser. Never the token: that is the sign-in itself. */
export type SessionItem = {
	id: string;
	userAgent: string | null;
	createdAt: string;
	current: boolean;
};
