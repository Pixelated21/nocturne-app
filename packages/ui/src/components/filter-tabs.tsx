import { cn } from "@nocturne/ui/lib/utils";

/** Filters are held in the URL, so each one is a link. */
export function FilterTabs({ label, items, current, linkAs: A = "a" }: { label: string; items: { key: string; label: string; href: string; count?: number }[]; current: string; linkAs?: React.ElementType }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1">
      {items.map((i) => (
        <A key={i.key} href={i.href} aria-current={i.key === current ? "page" : undefined} className={cn("flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-bold", i.key === current ? "bg-cream text-void" : "bg-secondary")}>
          {i.label}
          {i.count === undefined ? null : <span className="font-normal">{i.count}</span>}
        </A>
      ))}
    </nav>
  );
}
