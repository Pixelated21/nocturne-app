import { Button } from "@nocturne/ui/components/button";
import { Input } from "@nocturne/ui/components/input";
import { Poster } from "@nocturne/ui/components/poster";
import { ProgressBar } from "@nocturne/ui/components/progress";
import { Tag } from "@nocturne/ui/components/tag";

export type Match = {
  id: string;
  source: string;
  state: "matched" | "ambiguous" | "unmatched" | "skipped";
  choices: { id: string; label: string; poster: string | null }[];
};

const tags = {
  matched: ["lime", "Matched"],
  ambiguous: ["yellow", "Choose one"],
  unmatched: ["orange", "Not found"],
  skipped: ["cream", "Skipped"],
} as const;

export function JobProgress({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div role="status" className="rounded-md bg-card p-4">
      <p className="mb-2 text-sm font-bold">
        {label}: {done} of {total}
      </p>
      <ProgressBar value={done} total={total} label={label} />
    </div>
  );
}

/** One row of the file and what it matched. Nothing is written until the user applies. */
export function MatchRow({ match, value, onChoose, onSkip, disabled, search, details }: {
  match: Match;
  /** What else the file says about this row, under its name. */
  details?: React.ReactNode;
  /** The chosen id. Left out, the first choice of a matched row is preselected. */
  value?: string | null;
  onChoose?: (id: string) => void;
  onSkip?: () => void;
  disabled?: boolean;
  /** Finding a title by hand. */
  search?: React.ReactNode;
}) {
  const [ink, label] = tags[match.state];
  return (
    <li aria-label={match.source} className="border-b border-line py-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm font-bold wrap-anywhere">{match.source}</p>
        <Tag ink={ink}>{label}</Tag>
        {match.state === "skipped" ? null : (
          <Button variant="ghost" aria-label={`Skip ${match.source}`} disabled={disabled} onClick={onSkip}>Skip</Button>
        )}
      </div>
      {details}
      {match.choices.length ? (
        <fieldset disabled={disabled} className="mt-2 flex flex-wrap gap-2">
          <legend className="sr-only">Match for {match.source}</legend>
          {match.choices.map((c, i) => (
            <label key={c.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border-2 border-transparent bg-card p-2 pr-4 text-sm has-checked:border-cream">
              <input
                type="radio"
                name={match.id}
                className="size-6 accent-pink"
                {...(value === undefined
                  ? { defaultChecked: match.state === "matched" && i === 0 }
                  : { checked: value === c.id, onChange: () => onChoose?.(c.id) })}
              />
              <span className="w-8">
                <Poster src={c.poster} name={c.label} />
              </span>
              {c.label}
            </label>
          ))}
        </fieldset>
      ) : null}
      {search ??
        (match.state === "unmatched" ? (
          <div className="mt-2 max-w-md">
            <label htmlFor={`${match.id}-search`} className="mb-1 block text-xs text-muted-foreground">
              Search for it
            </label>
            <Input id={`${match.id}-search`} type="search" />
          </div>
        ) : null)}
    </li>
  );
}
