import type { QueryClient } from "@tanstack/react-query";
import { Toaster } from "@nocturne/ui/components/sonner";
import { HeadContent, Outlet, Scripts, createRootRouteWithContext, useRouterState } from "@tanstack/react-router";

import { Shell } from "../components/shell";

import appCss from "../index.css?url";

export interface RouterAppContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        title: "Nocturne",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
  }),

  component: RootDocument,
});

function RootDocument() {
  // Design preview screens bring their own shell.
  const preview = useRouterState({ select: (s) => s.location.pathname.startsWith("/design/") });
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        {preview ? (
          <Outlet />
        ) : (
          <Shell>
            <Outlet />
          </Shell>
        )}
        <Toaster theme="dark" />
        <Scripts />
      </body>
    </html>
  );
}
