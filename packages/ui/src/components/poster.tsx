import { cn } from "@nocturne/ui/lib/utils";
import type * as React from "react";

export type TitleSummary = { id: string; name: string; meta: string; poster: string | null; href?: string };

/** 2:3 artwork, never cropped to another shape. Missing art shows the name on a flat tile. */
export function Poster({ src, name, className }: { src: string | null; name: string; className?: string }) {
  const frame = cn("block aspect-2/3 w-full overflow-hidden rounded-md bg-raised", className);
  return src ? (
    <img src={src} alt={name ? `${name} poster` : ""} loading="lazy" className={cn(frame, "object-cover")} />
  ) : (
    <span className={cn(frame, "flex items-end p-3 text-sm font-bold text-foreground")}>{name}</span>
  );
}

export function PosterCard({ title, flag, linkAs = "a" }: { title: TitleSummary; flag?: React.ReactNode; linkAs?: React.ElementType }) {
  const Frame: React.ElementType = title.href ? linkAs : "div";
  return (
    <Frame href={title.href} className="group block min-w-0 rounded-md">
      <Poster src={title.poster} name={title.name} />
      <span className="mt-2 line-clamp-2 text-sm font-bold group-[a]:group-hover:underline">{title.name}</span>
      <span className="block text-xs text-muted-foreground">{title.meta}</span>
      {flag ? <span className="mt-1 block">{flag}</span> : null}
    </Frame>
  );
}

export function SectionHeading({ title, action, linkAs: A = "a" }: { title: string; action?: { label: string; href: string }; linkAs?: React.ElementType }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="text-xl md:text-3xl">{title}</h2>
      {action ? (
        <A href={action.href} className="flex min-h-11 min-w-11 items-center justify-end text-sm font-semibold text-muted-foreground underline underline-offset-4">
          {action.label}
        </A>
      ) : null}
    </div>
  );
}

/** Scrolls sideways on phones, six across from large screens. */
export function PosterRail({ titles, linkAs }: { titles: TitleSummary[]; linkAs?: React.ElementType }) {
  return (
    <ul tabIndex={titles.some((t) => t.href) ? undefined : 0} className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0 lg:grid-cols-6 lg:gap-4">
      {titles.map((t) => (
        <li key={t.id} className="w-32 shrink-0 md:w-auto">
          <PosterCard title={t} linkAs={linkAs} />
        </li>
      ))}
    </ul>
  );
}

export function PosterGrid({ titles, flag, linkAs }: { titles: TitleSummary[]; flag?: (t: TitleSummary) => React.ReactNode; linkAs?: React.ElementType }) {
  return (
    <ul className="grid grid-cols-3 gap-x-3 gap-y-5 md:grid-cols-4 lg:grid-cols-6 lg:gap-x-4 xl:grid-cols-8">
      {titles.map((t) => (
        <li key={t.id} className="min-w-0">
          <PosterCard title={t} flag={flag?.(t)} linkAs={linkAs} />
        </li>
      ))}
    </ul>
  );
}
