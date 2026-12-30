import { useEffect, useState } from "react";

import { ApiRequestError } from "./errors";

/** Seconds left on a rate limit, counting down to zero. */
export function useWait(error: unknown) {
	const seconds = error instanceof ApiRequestError ? (error.retryAfter ?? 0) : 0;
	const [left, setLeft] = useState(seconds);
	useEffect(() => {
		setLeft(seconds);
		if (!seconds) return;
		const timer = setInterval(() => setLeft((value) => Math.max(0, value - 1)), 1000);
		return () => clearInterval(timer);
	}, [seconds, error]);
	return left;
}
