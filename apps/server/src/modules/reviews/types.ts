export type Review = {
	id: string;
	handle: string;
	/** The author's current rating from their library; a review stores none. */
	rating: number | null;
	body: string;
	containsSpoilers: boolean;
	createdAt: string;
	updatedAt: string;
};

export type ReviewPage = {
	/** The caller's own review, which `items` never repeats. */
	mine: Review | null;
	items: Review[];
	nextCursor: string | null;
};
