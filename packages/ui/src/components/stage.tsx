import { Poster } from "@nocturne/ui/components/poster";
import { Skeleton } from "@nocturne/ui/components/skeleton";
import { cn } from "@nocturne/ui/lib/utils";
import type * as React from "react";
import { useEffect, useRef, useState } from "react";

/** Art that has not arrived by now is treated as missing (DESIGN.md "Artwork rules"). */
const patience = 8000;

/** False once an image has failed or taken too long. Also covers one that finished before hydration. */
function useImage(src: string | null) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const image = ref.current;
    if (!src || !image) return;
    const fail = () => setFailed(src);
    if (image.complete) {
      if (!image.naturalWidth) fail();
      return;
    }
    const timer = setTimeout(fail, patience);
    const loaded = () => clearTimeout(timer);
    image.addEventListener("load", loaded);
    image.addEventListener("error", fail);
    return () => {
      clearTimeout(timer);
      image.removeEventListener("load", loaded);
      image.removeEventListener("error", fail);
    };
  }, [src]);
  return { ref, src: src && failed !== src ? src : null };
}

/** TMDB serves the same backdrop at several widths. Other sources have one. */
const widths = (src: string) =>
  src.includes("/t/p/w1280/")
    ? `${src.replace("/w1280/", "/w780/")} 780w, ${src} 1280w, ${src.replace("/w1280/", "/original/")} 1920w`
    : undefined;

export type StageProps = {
  /** Accessible name of the section, normally the title. */
  name: string;
  /** A textless backdrop. Without one the poster stage is used, then the type stage. */
  backdrop: string | null;
  poster: string | null;
  heading?: React.ReactNode;
  kicker?: React.ReactNode;
  summary?: React.ReactNode;
  /** The page repeats the summary further down on phones. */
  summaryFromTablet?: boolean;
  /** The landing page's headline may use more of the width. */
  wide?: boolean;
  children?: React.ReactNode;
  strip?: React.ReactNode;
};

export function Stage({ name, backdrop, poster, heading = name, kicker, summary, summaryFromTablet, wide, children, strip }: StageProps) {
  const art = useImage(backdrop);
  const variant = art.src ? "art" : poster ? "poster" : "type";
  return (
    <section aria-label={name} data-stage={variant} className={cn("stage", variant === "type" && "stage-type", wide && "stage-wide")}>
      {art.src ? (
        <div className="stage-media">
          <img key={art.src} ref={art.ref} src={art.src} srcSet={widths(art.src)} sizes="100vw" fetchPriority="high" alt="" />
        </div>
      ) : poster ? (
        <div className="stage-poster">
          <Poster src={poster} name={name} />
        </div>
      ) : null}
      <div className="stage-copy">
        {kicker ? <p className="text-sm font-bold">{kicker}</p> : null}
        <h1 data-long={typeof heading === "string" && heading.length > 24 ? true : undefined}>{heading}</h1>
        {summary ? <p className={cn("line-clamp-3 max-w-xl text-sm md:text-lg", summaryFromTablet && "hidden md:[display:-webkit-box]")}>{summary}</p> : null}
        {children ? <div className="flex flex-wrap items-center gap-3">{children}</div> : null}
      </div>
      {strip}
      {variant === "type" ? <span aria-hidden="true" className="sprockets" /> : null}
    </section>
  );
}

/** The stage while its title is being read. */
export function StageSkeleton({ label }: { label: string }) {
  return (
    <section className="stage" role="status" aria-busy="true">
      <h1 className="sr-only">{label}</h1>
      <div className="stage-media" />
      <div aria-hidden="true" className="stage-copy w-full">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-4 w-64" />
        <Skeleton className="h-12 w-52" />
      </div>
      <div aria-hidden="true" className="film">
        <div className="film-frames">
          {["a", "b", "c", "d"].map((k) => (
            <Skeleton key={k} className="aspect-video" />
          ))}
        </div>
      </div>
    </section>
  );
}

/** A 16:9 still: wide art, else the whole poster on a tile, else the name. */
export function Still({ image, poster, name }: { image: string | null; poster: string | null; name: string }) {
  const wide = useImage(image);
  const tall = useImage(wide.src ? null : poster);
  return (
    <span className="still">
      {wide.src ? (
        <img ref={wide.ref} src={wide.src.replace("/w1280/", "/w780/")} loading="lazy" alt="" />
      ) : tall.src ? (
        <img ref={tall.ref} src={tall.src} loading="lazy" alt="" data-poster />
      ) : (
        <span className="p-3 text-center text-sm font-bold">{name}</span>
      )}
    </span>
  );
}

export type Frame = {
  id: string;
  name: string;
  detail: string;
  backdrop: string | null;
  poster: string | null;
  progress?: { value: number; total: number };
};

/** Chooses which title the stage shows. It never navigates or rotates by itself. */
export function FilmStrip({ label, frames, selected, onSelect, more }: {
  label: string;
  frames: Frame[];
  selected: string;
  onSelect: (id: string) => void;
  more?: React.ReactNode;
}) {
  if (frames.length < 2) return null;
  return (
    <div className="film">
      <ul aria-label={label} className="film-frames">
        {frames.slice(0, 8).map((frame) => (
          <li key={frame.id} className="min-w-0">
            <button type="button" aria-pressed={frame.id === selected} onClick={() => onSelect(frame.id)} className="film-frame">
              <Still image={frame.backdrop} poster={frame.poster} name={frame.name} />
              <span className="mt-2 block truncate text-sm font-bold">{frame.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{frame.detail}</span>
              {frame.progress ? (
                <span aria-hidden="true" className="mt-1 block h-1 bg-line">
                  <span className="block h-full bg-pink" style={{ width: `${Math.min(100, (100 * frame.progress.value) / frame.progress.total)}%` }} />
                </span>
              ) : null}
            </button>
          </li>
        ))}
        {more ? <li className="flex items-center justify-center text-sm font-bold">{more}</li> : null}
      </ul>
    </div>
  );
}

/** A short artwork header for a dense page. */
export function Band({ backdrop, children }: { backdrop: string | null; children: React.ReactNode }) {
  const art = useImage(backdrop);
  return (
    <div className="band">
      {art.src ? <img ref={art.ref} src={art.src} srcSet={widths(art.src)} sizes="100vw" alt="" /> : null}
      <div className="grid justify-items-start gap-2">{children}</div>
    </div>
  );
}
