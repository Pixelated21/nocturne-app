import { Button } from "@nocturne/ui/components/button";
import { cn } from "@nocturne/ui/lib/utils";
import { Check } from "lucide-react";

export type Episode = { number: number; name: string; meta: string; watched: boolean; aired: boolean };

export function SeasonTabs({ seasons, current, linkAs: A = "a" }: { seasons: { label: string; href: string }[]; current: string; linkAs?: React.ElementType }) {
  return (
    <nav aria-label="Seasons" className="flex gap-1 overflow-x-auto p-1">
      {seasons.map((s) => (
        <A key={s.label} href={s.href} aria-current={s.label === current ? "page" : undefined} className={cn("flex min-h-11 shrink-0 items-center rounded-md px-4 text-sm font-bold", s.label === current ? "bg-cream text-void" : "bg-secondary")}>
          {s.label}
        </A>
      ))}
    </nav>
  );
}

/** Default for seasons of up to 26 episodes. */
export function EpisodeList({ episodes, onMark, onUpTo }: {
  episodes: Episode[];
  onMark?: (n: number) => void;
  onUpTo?: (n: number) => void;
}) {
  const next = episodes.find((e) => e.aired && !e.watched)?.number;
  return (
    <ol>
      {episodes.map((e) => (
        <li key={e.number} className="flex items-center gap-3 border-b border-line py-3">
          <span aria-hidden="true" className={cn("w-8 text-3xl font-extrabold md:w-12", e.watched ? "text-pink" : "text-muted-foreground")}>
            {e.number}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">
              <span className="sr-only">Episode {e.number}: </span>
              {e.name}
            </p>
            <p className="text-xs text-muted-foreground">{e.meta}</p>
          </div>
          {!e.aired ? (
            <span className="text-xs text-muted-foreground">Not aired</span>
          ) : (
            <div className="flex gap-2">
              {!e.watched && e.number !== next ? (
                <Button variant="ghost" onClick={() => onUpTo?.(e.number)}>
                  Up to here
                </Button>
              ) : null}
              {e.watched ? (
                <Button variant="secondary" aria-pressed={true} onClick={() => onMark?.(e.number)}>
                  <Check /> Watched
                </Button>
              ) : null}
              {e.number === next ? <Button onClick={() => onMark?.(e.number)}>Mark watched</Button> : null}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Long seasons. Choose a number, then act on it in the bar above the grid. */
export function EpisodeGrid({ episodes, selected, onSelect, onMark, onUpTo }: {
  episodes: Episode[];
  selected: number;
  onSelect?: (n: number) => void;
  onMark?: (n: number) => void;
  onUpTo?: (n: number) => void;
}) {
  const next = episodes.find((e) => e.aired && !e.watched)?.number;
  const current = episodes.find((e) => e.number === selected);
  const state = (e: Episode) => (!e.aired ? "not aired" : e.watched ? "watched" : e.number === next ? "next" : "not watched");
  return (
    <div>
      {current ? (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-input bg-popover p-3">
          <p className="w-full text-sm md:w-auto md:flex-1">
            <strong>Episode {current.number}</strong> {current.name}
            <span className="block text-xs text-muted-foreground">{current.meta}</span>
          </p>
          <Button variant="ghost" disabled={!current.aired} onClick={() => onUpTo?.(current.number)}>
            Mark up to here
          </Button>
          <Button disabled={!current.aired} onClick={() => onMark?.(current.number)}>
            {current.watched ? "Unmark" : "Mark watched"}
          </Button>
        </div>
      ) : null}
      <ul className="flex flex-wrap gap-4 pb-3 text-xs text-muted-foreground">
        <li className="flex items-center gap-2">
          <span className="size-4 rounded-sm bg-pink" />
          Watched
        </li>
        <li className="flex items-center gap-2">
          <span className="size-4 rounded-sm border-2 border-cream" />
          Next
        </li>
        <li className="flex items-center gap-2">
          <span className="size-4 rounded-sm bg-secondary" />
          Not watched
        </li>
        <li className="flex items-center gap-2">
          <span className="size-4 rounded-sm border border-dashed border-input" />
          Not aired
        </li>
      </ul>
      <ol className="grid grid-cols-6 gap-1 md:grid-cols-10 lg:grid-cols-12">
        {episodes.map((e) => (
          <li key={e.number}>
            <button
              type="button"
              aria-label={`Episode ${e.number}, ${state(e)}`}
              aria-pressed={e.number === selected}
              onClick={() => onSelect?.(e.number)}
              className={cn(
                "flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md text-sm font-bold",
                e.watched ? "bg-pink text-void" : "bg-secondary",
                e.number === next && "border-2 border-cream",
                !e.aired && "border border-dashed border-input bg-transparent text-muted-foreground",
                e.number === selected && "outline-3 outline-offset-1 outline-yellow",
              )}
            >
              {e.number}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
