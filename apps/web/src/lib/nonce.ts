import { createIsomorphicFn, getGlobalStartContext } from "@tanstack/react-start";

/** The nonce of this request's Content-Security-Policy, for the scripts the server renders. */
export const getNonce = createIsomorphicFn()
	.server(() => (getGlobalStartContext() as { nonce?: string } | undefined)?.nonce)
	.client(() => document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.content);
