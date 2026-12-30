import { Skeleton } from "@nocturne/ui/components/skeleton";
import { Tag } from "@nocturne/ui/components/tag";
import { cn } from "@nocturne/ui/lib/utils";
import type * as React from "react";

const inks = { empty: "lime", error: "orange", locked: "yellow", info: "cream" } as const;

/** Empty, error, unauthorized, not-found and limit states: what happened, what is safe, what to do. */
export function StateBlock({ kind, label, title, children, actions, heading: Heading = "h2", className }: {
  kind: keyof typeof inks;
  label: string;
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  heading?: "h1" | "h2";
  className?: string;
}) {
  return (
    <div role={kind === "error" ? "alert" : undefined} className={cn("flex flex-col items-start gap-3 rounded-md bg-card p-5 md:p-8", className)}>
      <Tag ink={inks[kind]}>{label}</Tag>
      <Heading className="text-xl md:text-3xl">{title}</Heading>
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
      {actions ? <div className="mt-2 flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function RailSkeleton({ label = "Loading titles", page }: { label?: string; /** The whole page is loading, so the label is its heading. */ page?: boolean }) {
  return (
    <div role="status" aria-busy="true">
      {page ? <h1 className="sr-only">{label}</h1> : <span className="sr-only">{label}</span>}
      <Skeleton className="mb-3 h-8 w-48" />
      <div className="grid grid-cols-3 gap-3 md:grid-cols-6 md:gap-4">
        {["a", "b", "c", "d", "e", "f"].map((k) => (
          <Skeleton key={k} className="aspect-2/3" />
        ))}
      </div>
    </div>
  );
}
