import { Button } from "@nocturne/ui/components/button";
import { Poster } from "@nocturne/ui/components/poster";
import { cn } from "@nocturne/ui/lib/utils";
import type * as React from "react";
import { useLayoutEffect, useRef, useState } from "react";

export type ListRow = { id: string; name: string; meta: string; poster: string | null; href: string };

/**
 * An ordered list the owner can arrange: arrow buttons for keyboard and touch,
 * dragging for a mouse. Focus stays with the title that moved.
 */
export function ListRows({ rows, onReorder, onRemove, linkAs: A = "a" }: {
  rows: ListRow[];
  onReorder?: (ids: string[]) => void;
  onRemove?: (id: string) => void;
  linkAs?: React.ElementType;
}) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const refocus = useRef<{ id: string; up: boolean } | null>(null);

  // Keyed on the order: the new order can arrive a render or two after the press.
  const order = rows.map((row) => row.id).join();
  useLayoutEffect(() => {
    const wanted = refocus.current;
    if (!wanted || !order) return;
    refocus.current = null;
    // At either end the button is off but keeps focus, as every Button here does.
    buttons.current.get(`${wanted.id}:${wanted.up}`)?.focus();
  }, [order]);

  const move = (id: string, to: number) => {
    const ids = rows.map((row) => row.id);
    const from = ids.indexOf(id);
    if (from < 0 || to === from || to < 0 || to >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    setAnnouncement(`${rows[from]?.name} moved to position ${to + 1} of ${ids.length}`);
    onReorder?.(ids);
  };

  const arrow = (row: ListRow, index: number, up: boolean) => (
    <Button
      ref={(node: HTMLButtonElement | null) => {
        if (node) buttons.current.set(`${row.id}:${up}`, node);
        else buttons.current.delete(`${row.id}:${up}`);
      }}
      variant="secondary"
      size="icon"
      aria-label={`Move ${row.name} ${up ? "up" : "down"}`}
      disabled={up ? index === 0 : index === rows.length - 1}
      onClick={() => {
        refocus.current = { id: row.id, up };
        move(row.id, index + (up ? -1 : 1));
      }}
    >
      {up ? "↑" : "↓"}
    </Button>
  );

  const editable = !!(onReorder || onRemove);

  return (
    <>
      <ol aria-label="Titles in this list" className="max-w-4xl">
        {rows.map((row, index) => (
          <li
            key={row.id}
            draggable={editable}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              // Firefox starts a drag only when it carries data.
              event.dataTransfer.setData("text/plain", row.name);
              setDragged(row.id);
            }}
            onDragOver={(event) => {
              if (dragged) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragged) move(dragged, index);
              setDragged(null);
            }}
            onDragEnd={() => setDragged(null)}
            className={cn("flex flex-wrap items-center gap-3 border-b border-line py-3", editable && "cursor-grab", dragged === row.id && "opacity-60")}
          >
            <span aria-hidden="true" className="w-6 shrink-0 text-sm text-muted-foreground tabular-nums">{index + 1}</span>
            <Poster src={row.poster} name="" className="w-12 shrink-0 overflow-hidden" />
            <A href={row.href} draggable={false} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center">
              <span className="truncate text-sm font-bold">{row.name}</span>
              <span className="text-xs text-muted-foreground">{row.meta}</span>
            </A>
            {editable ? (
            <div className="flex w-full justify-end gap-2 md:w-auto">
              {arrow(row, index, true)}
              {arrow(row, index, false)}
              <Button variant="ghost" aria-label={`Remove ${row.name}`} onClick={() => onRemove?.(row.id)}>
                Remove
              </Button>
            </div>
            ) : null}
          </li>
        ))}
      </ol>
      <p aria-live="polite" className="sr-only">{announcement}</p>
    </>
  );
}
