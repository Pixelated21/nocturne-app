import { Button } from "@nocturne/ui/components/button";
import { Poster } from "@nocturne/ui/components/poster";
import { Tag } from "@nocturne/ui/components/tag";
import { Textarea } from "@nocturne/ui/components/textarea";
import { cn } from "@nocturne/ui/lib/utils";
import type * as React from "react";
import { useId, useState } from "react";

const inks = ["block-pink", "block-ultra", "block-orange", "block-yellow"];

export function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className={cn("flex size-11 shrink-0 items-center justify-center rounded-md text-base font-extrabold", inks[name.charCodeAt(0) % inks.length])}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** A person, a line about them, and the actions allowed right now. */
export function PersonRow({ name, href, detail, actions, linkAs: A = "a" }: { name: string; href: string; detail: string; actions?: React.ReactNode; linkAs?: React.ElementType }) {
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-line py-3">
      <Avatar name={name} />
      <div className="min-w-32 flex-1">
        <A href={href} className="flex min-h-11 items-center text-sm font-bold break-all underline-offset-4 hover:underline">
          @{name}
        </A>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      {actions ? <div className="flex w-full flex-wrap gap-2 pl-14 sm:w-auto sm:pl-0">{actions}</div> : null}
    </li>
  );
}

/** Activity and notification rows. Unread is a word and a colour, not a colour alone. */
export function FeedRow({ who, text, when, href, poster, unread, onClick, linkAs: A = "a" }: { poster?: string | null; who: string; text: string; when: string; href: string; unread?: boolean; onClick?: () => void; linkAs?: React.ElementType }) {
  return (
    <li className="border-b border-line">
      <A href={href} onClick={onClick} className="flex items-center gap-3 rounded-md py-3">
        <Avatar name={who} />
        <span className="min-w-0 flex-1 text-sm wrap-anywhere">
          <strong>@{who}</strong> {text}
          <span className="block text-xs text-muted-foreground">{when}</span>
        </span>
        {poster === undefined ? null : <Poster src={poster} name="" className="w-8 shrink-0" />}
        {unread ? <Tag ink="pink">New</Tag> : null}
      </A>
    </li>
  );
}

/** Spoilers stay covered until the reader asks for them; the text is not in the page before that. */
export function ReviewCard({ who, rating, when, spoiler, children, actions }: { who: string; rating: number | null; when: string; spoiler?: boolean; children: React.ReactNode; actions?: React.ReactNode }) {
  const [shown, setShown] = useState(false);
  return (
    <article className="rounded-md bg-card p-4">
      <header className="flex items-center gap-3">
        <Avatar name={who} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm">@{who}</h3>
          <p className="text-xs text-muted-foreground">{when}</p>
        </div>
        {rating ? <Tag ink="yellow">{rating}/10</Tag> : null}
      </header>
      {spoiler && !shown ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-dashed border-input p-3">
          <p className="flex-1 text-sm font-bold">This review has spoilers</p>
          <Button variant="secondary" onClick={() => setShown(true)} aria-label={`Show spoilers from @${who}`}>
            Show
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-sm whitespace-pre-wrap wrap-anywhere">{children}</p>
      )}
      {actions ? <div className="mt-3 flex flex-wrap gap-2">{actions}</div> : null}
    </article>
  );
}

const maxReview = 5000;

/** Writing or editing one review. What was typed stays when saving fails. */
export function ReviewForm({ initial, pending, error, invalid, onSubmit, onCancel }: {
  initial?: { body: string; containsSpoilers: boolean } | null;
  pending?: boolean;
  error?: string;
  /** The failure is about the text, not the connection. */
  invalid?: boolean;
  onSubmit?: (review: { body: string; containsSpoilers: boolean }) => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const [body, setBody] = useState(initial?.body ?? "");
  const [containsSpoilers, setSpoilers] = useState(initial?.containsSpoilers ?? false);
  return (
    <form
      className="space-y-3 rounded-md bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && body.trim()) onSubmit?.({ body, containsSpoilers });
      }}
    >
      <label htmlFor={id} className="block text-sm font-bold">
        Your review
      </label>
      <Textarea
        id={id}
        autoFocus={!!onSubmit}
        required
        rows={5}
        maxLength={maxReview}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={`${id}-note`}
        className="min-h-32 rounded-md bg-surface px-3 text-base md:text-base dark:bg-surface"
      />
      <p id={`${id}-note`} className="text-xs text-muted-foreground">
        Plain text, {body.length} of {maxReview} characters. Anyone can read it.
      </p>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-bold">
        <input type="checkbox" className="size-6 accent-pink" checked={containsSpoilers} onChange={(event) => setSpoilers(event.target.checked)} />
        Contains spoilers
      </label>
      {error ? (
        <p role="alert" className="text-sm font-semibold text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending || !body.trim()}>
          {pending ? "Saving" : initial ? "Save changes" : "Post review"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
