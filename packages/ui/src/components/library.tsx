import { Poster } from "@nocturne/ui/components/poster";
import type * as React from "react";

export type LibraryRow = {
  id: string;
  name: string;
  poster: string | null;
  href: string;
  year?: string;
  type: string;
  rating?: string;
  progress?: { value: number; total: number };
};

const columns = "md:grid md:grid-cols-[2rem_minmax(0,1fr)_4rem_4rem_4rem_10rem] md:gap-4";

/** One title per line, for scanning a large library. Phones put the details under the name. */
export function LibraryRows({ rows, linkAs: A = "a" }: { rows: LibraryRow[]; linkAs?: React.ElementType }) {
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.id} className="border-b border-line">
          <A href={row.href} className={`flex min-h-14 items-center gap-3 py-1 ${columns}`}>
            <Poster src={row.poster} name="" className="w-8 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold">{row.name}</span>
              <span className="block truncate text-xs text-muted-foreground md:hidden">
                {[row.year, row.type, row.rating, row.progress && `${row.progress.value} of ${row.progress.total}`].filter(Boolean).join(", ")}
              </span>
            </span>
            <span className="hidden text-sm text-muted-foreground md:block">{row.year}</span>
            <span className="hidden text-sm text-muted-foreground md:block">{row.type}</span>
            <span className="hidden text-sm text-muted-foreground md:block">{row.rating}</span>
            <span className="hidden text-xs text-muted-foreground md:block">
              {row.progress ? (
                <>
                  {row.progress.value} of {row.progress.total}
                  <span aria-hidden="true" className="mt-1 block h-1 bg-line">
                    <span className="block h-full bg-pink" style={{ width: `${Math.min(100, (100 * row.progress.value) / row.progress.total)}%` }} />
                  </span>
                </>
              ) : null}
            </span>
          </A>
        </li>
      ))}
    </ul>
  );
}
