import { Brand } from "@nocturne/ui/components/brand";
import { buttonVariants } from "@nocturne/ui/components/button";
import { Tag } from "@nocturne/ui/components/tag";
import { cn } from "@nocturne/ui/lib/utils";
import { Bell, House, Library, Search, User, Users } from "lucide-react";
import type * as React from "react";

export type Section = "discover" | "movies" | "anime" | "series" | "library" | "parties" | "search" | "notifications" | "profile" | "signup";

export type ShellProps = {
  /** Where each destination points. */
  hrefs: Record<Section, string>;
  current?: Section;
  /** `null` while the session is still being read: no account controls yet. */
  signedIn?: boolean | null;
  /** Router link component. It receives `href`. */
  linkAs?: React.ElementType;
  /** Replaces the account link in the header, for a menu. */
  account?: React.ReactNode;
  unread?: number;
  demo?: boolean;
  sampleCatalogue?: boolean;
  children: React.ReactNode;
};

const types: [Section, string][] = [
  ["movies", "Films"],
  ["series", "Series"],
  ["anime", "Anime"],
];
const browse: Section[] = types.map(([key]) => key);

function DemoBanner({ signupHref, linkAs: A }: { signupHref: string; linkAs: React.ElementType }) {
  return (
    <aside data-demo-banner aria-label="Demo account" className="block-cream flex min-h-11 items-center justify-center gap-3 px-4 text-xs font-semibold md:text-sm">
      <p>Demo account. Private and temporary.</p>
      <A href={signupHref} className="flex min-h-11 min-w-11 items-center justify-center font-extrabold whitespace-nowrap underline">
        Sign up
      </A>
    </aside>
  );
}

export function AppShell({ hrefs, current, signedIn = true, unread = 0, demo, sampleCatalogue, linkAs: A = "a", account, children }: ShellProps) {
  const tabs = [
    ["discover", "Home", House],
    ["search", "Search", Search],
    ["library", "Library", Library],
    ["parties", "Parties", Users],
    ["profile", signedIn === false ? "Sign in" : "Profile", User],
  ] as const;
  const browsing = current !== undefined && browse.includes(current);
  const primary: [string, string, boolean][] = [
    ...(signedIn ? [[hrefs.discover, "Home", current === "discover"] as [string, string, boolean]] : []),
    [hrefs.movies, "Browse", browsing],
    ...(signedIn
      ? ([
          [hrefs.library, "Library", current === "library"],
          [hrefs.parties, "Parties", current === "parties"],
          [hrefs.search, "Search", current === "search"],
        ] as [string, string, boolean][])
      : []),
  ];
  return (
    <div className="flex min-h-svh flex-col pb-16 lg:pb-0">
      <a href="#main" className="absolute -top-24 left-2 z-50 flex min-h-11 items-center rounded-md bg-cream px-4 font-bold text-void focus:fixed focus:top-2">
        Skip to content
      </a>
      {demo ? <DemoBanner signupHref={hrefs.signup} linkAs={A} /> : null}
      <div className="relative flex flex-1 flex-col">
        <header className="shell-header border-b border-line px-4 md:px-12">
          <div className="flex min-h-14 flex-wrap items-center gap-x-1 sm:gap-x-2 md:min-h-16 md:gap-x-6">
            <Brand href={signedIn ? hrefs.discover : "/"} linkAs={A} />
            {sampleCatalogue ? (
              <Tag ink="yellow">
                Sample<span className="sr-only md:not-sr-only">&nbsp;catalogue</span>
              </Tag>
            ) : null}
            <nav aria-label="Main" className={cn("ml-auto items-stretch self-stretch", signedIn ? "hidden lg:flex" : "flex")}>
              {primary.map(([href, label, on]) => (
                <A key={label} href={href} aria-current={on ? "page" : undefined} className={cn("flex min-w-11 items-center justify-center border-b-4 border-transparent px-2 pt-1 text-sm font-bold md:px-3", on && "border-pink")}>
                  {label}
                </A>
              ))}
            </nav>
            <div className={cn("flex items-center gap-2", signedIn && "ml-auto lg:ml-0")}>
              {signedIn ? (
                <A href={hrefs.notifications} aria-label={`Notifications, ${unread} unread`} aria-current={current === "notifications" ? "page" : undefined} className={cn(buttonVariants({ variant: "secondary" }), "min-w-11 px-3")}>
                  <Bell />
                  {unread > 0 ? (
                    <Tag ink="pink" aria-hidden="true">
                      {unread}
                    </Tag>
                  ) : null}
                </A>
              ) : signedIn === false ? (
                <A href={hrefs.profile} className={cn(buttonVariants({ variant: "secondary" }), "px-3 sm:px-4")}>
                  Sign in
                </A>
              ) : null}
              {signedIn ? (
                <div className="hidden lg:block">
                  {account ?? (
                    <A href={hrefs.profile} aria-label="You: your account" className={buttonVariants({ variant: "secondary" })}>
                      You
                    </A>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="flex-1 pb-10">
          {browsing ? (
            <nav aria-label="Catalogue type" className="flex gap-1 border-b border-line px-4 md:px-12">
              {types.map(([key, label]) => (
                <A key={key} href={hrefs[key]} aria-current={current === key ? "page" : undefined} className={cn("flex min-h-11 min-w-16 items-center justify-center border-b-4 border-transparent px-3 pt-1 text-sm font-bold", current === key && "border-pink")}>
                  {label}
                </A>
              ))}
            </nav>
          ) : null}
          {children}
        </main>
      </div>
      <Credits linkAs={A} />
      <nav aria-label="Sections" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface lg:hidden">
        {tabs.map(([key, label, Icon]) => (
          <A key={key} href={hrefs[key]} aria-current={current === key ? "page" : undefined} className={cn("flex min-h-16 flex-col items-center justify-center gap-1 border-t-4 border-transparent text-xs font-semibold text-muted-foreground", current === key && "border-pink text-foreground")}>
            <Icon aria-hidden="true" className="size-5" />
            {label}
          </A>
        ))}
      </nav>
    </div>
  );
}

/** Site-wide data credit. TMDB's logo stays smaller than the Nocturne mark. */
export function Credits({ linkAs: A = "a" }: { linkAs?: React.ElementType }) {
  return (
    <footer className="border-t border-line px-4 py-6 text-xs text-muted-foreground md:px-12">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
        <img src="/brand/tmdb.svg" alt="The Movie Database (TMDB)" className="h-3 w-auto self-start lg:self-center" />
        <p className="max-w-xl">This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
        <nav aria-label="About" className="flex gap-4 lg:ml-auto">
          <A href="/credits" className="flex min-h-11 min-w-11 items-center underline">
            Credits
          </A>
          <A href="/privacy" className="flex min-h-11 min-w-11 items-center underline">
            Privacy
          </A>
        </nav>
      </div>
    </footer>
  );
}
