import { AppShell, type Section } from "@nocturne/ui/components/app-shell";
import { buttonVariants } from "@nocturne/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import type * as React from "react";
import { lazy, Suspense, useState } from "react";

import { catalogModeQuery } from "@/features/catalog/queries";
import { freshness } from "@/features/notifications/queries";
import { meQuery } from "@/features/profile/queries";
import { authClient } from "@/lib/auth-client";

const RouterLink = ({ href, ...props }: React.ComponentProps<"a">) => (
	<Link to={href as string} {...props} />
);

const sections: Record<string, Section> = {
	discover: "discover",
	movies: "movies",
	anime: "anime",
	series: "series",
	library: "library",
	lists: "library",
	parties: "parties",
	party: "parties",
	search: "search",
	notifications: "notifications",
	settings: "profile",
	friends: "profile",
	activity: "profile",
	u: "profile",
	onboarding: "profile",
	login: "profile",
	signup: "profile",
};

const Menu = lazy(() => import("./account-menu"));

/** A plain button until it is first used, then the menu, already open. */
function AccountMenu() {
	const [wanted, setWanted] = useState(false);
	const button = (
		<button
			type="button"
			aria-label="You: your account"
			aria-haspopup="menu"
			aria-expanded={false}
			className={buttonVariants({ variant: "secondary" })}
			onClick={() => setWanted(true)}
		>
			You
		</button>
	);
	return wanted ? (
		<Suspense fallback={button}>
			<Menu />
		</Suspense>
	) : (
		button
	);
}

/** The design system's shell, wired to the router and the session. */
export function Shell({ children }: { children: React.ReactNode }) {
	const path = useRouterState({ select: (s) => s.location.pathname });
	const session = authClient.useSession();
	const { data: catalog } = useQuery(catalogModeQuery());
	const signedIn = session.data ? true : session.isPending ? null : false;
	const { data: me } = useQuery({ ...meQuery(), ...freshness, enabled: signedIn === true });
	return (
		<AppShell
			linkAs={RouterLink}
			account={<AccountMenu />}
			signedIn={signedIn}
			unread={signedIn ? me?.unread : 0}
			sampleCatalogue={catalog === "fixtures"}
			demo={!!signedIn && me?.profile.kind === "demo"}
			current={sections[path.split("/")[1] ?? ""]}
			hrefs={{
				discover: "/discover",
				movies: "/movies",
				anime: "/anime",
				series: "/series",
				library: "/library",
				parties: "/parties",
				search: "/search",
				notifications: "/notifications",
				profile: signedIn === false ? "/login" : "/settings",
				signup: "/signup",
			}}
		>
			{children}
		</AppShell>
	);
}
