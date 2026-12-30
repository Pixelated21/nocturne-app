import { Button } from "@nocturne/ui/components/button";
import { minutes } from "@nocturne/ui/lib/wait";
import { Field } from "@nocturne/ui/components/field";
import { Link, Navigate, useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { meQuery } from "@/features/profile/queries";
import { authClient } from "@/lib/auth-client";

import { type AuthFailure, describeAuthFailure } from "./failure";

/** Sign-in and sign-up share the fields, the errors and the 429 countdown. */
export function AuthForm({ mode, ended, redirect }: { mode: "signin" | "signup"; ended?: boolean; redirect?: string }) {
	const signup = mode === "signup";
	const navigate = useNavigate();
	const router = useRouter();
	const queryClient = useQueryClient();
	const [error, setError] = useState<string>();
	const [wait, setWait] = useState(0);
	const [pending, setPending] = useState(false);
	// Until hydration a native submit would put the password in the URL.
	const [ready, setReady] = useState(false);
	useEffect(() => setReady(true), []);

	// Somebody already signed in has no use for these forms. A demo visitor does: signing up is how they leave it.
	const session = authClient.useSession();
	const submitting = useRef(false);
	const check = !!session.data && !ended && !submitting.current;
	const me = useQuery({ ...meQuery(), enabled: check, retry: false, staleTime: 0 });

	useEffect(() => {
		if (wait <= 0) return;
		const timer = setTimeout(() => setWait(wait - 1), 1000);
		return () => clearTimeout(timer);
	}, [wait]);

	async function submit(form: HTMLFormElement) {
		const data = new FormData(form);
		const email = String(data.get("email"));
		const password = String(data.get("password"));
		setPending(true);
		setError(undefined);
		submitting.current = true;
		const result = signup
			? await authClient.signUp.email({ email, password, name: String(data.get("name")) })
			: await authClient.signIn.email({ email, password });
		setPending(false);
		if (result.error) {
			submitting.current = false;
			const failure = describeAuthFailure(result.error as AuthFailure);
			setError(failure.message);
			setWait(failure.retryAfter ?? 0);
			return;
		}
		queryClient.clear();
		await router.invalidate();
		if (signup) await navigate({ to: "/onboarding", search: { redirect }, replace: true });
		else if (redirect) router.history.replace(redirect);
		else await navigate({ to: "/discover", replace: true });
	}

	if (check && me.isFetchedAfterMount && me.data?.profile.kind === "user") {
		return <Navigate to={redirect ?? "/discover"} replace />;
	}

	const label = signup ? "Create account" : "Sign in";
	return (
		<div className="w-full max-w-md px-4 pt-6 pb-10 md:px-12 md:pt-10">
			<h1 className="mb-5 text-3xl md:text-5xl">{signup ? "Sign up" : "Sign in"}</h1>
			{signup ? (
				<p className="mb-5 rounded-md border border-yellow p-3 text-sm">
					There is no password recovery yet. Keep your password somewhere safe.
				</p>
			) : null}
			{ended ? (
				<p role="status" className="mb-5 rounded-md border border-yellow p-3 text-sm">
					Your session ended. Sign in again to carry on.
				</p>
			) : null}
			<form
				method="post"
				className="space-y-4"
				onSubmit={(event) => {
					event.preventDefault();
					void submit(event.currentTarget);
				}}
			>
				{signup ? (
					<Field id="name" name="name" label="Name" autoComplete="name" required maxLength={80} />
				) : null}
				<Field id="email" name="email" label="Email" type="email" autoComplete="email" required />
				<Field
					id="password"
					name="password"
					label="Password"
					type="password"
					autoComplete={signup ? "new-password" : "current-password"}
					required
					minLength={signup ? 10 : undefined}
					maxLength={128}
					hint={signup ? "At least 10 characters." : undefined}
				/>
				{error ? (
					<p role="alert" className="rounded-md border border-orange p-3 text-sm font-semibold">
						{error}
						{wait > 0 ? ` Try again in ${minutes(wait)}.` : ""}
					</p>
				) : null}
				<Button type="submit" className="w-full" disabled={!ready || pending || wait > 0}>
					{wait > 0 ? `${label} (${minutes(wait)})` : label}
				</Button>
			</form>
			<p className="mt-4 text-sm">
				<Link to={signup ? "/login" : "/signup"} search={{ redirect }} className="inline-flex min-h-11 items-center underline">
					{signup ? "Already have an account? Sign in" : "Need an account? Sign up"}
				</Link>
			</p>
		</div>
	);
}
