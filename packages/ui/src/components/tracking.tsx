import { Button } from "@nocturne/ui/components/button";
import { cn } from "@nocturne/ui/lib/utils";
import { ChevronDown, Plus } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { type Status, statusLabels } from "@nocturne/ui/components/status-labels";

export { type Status, statusLabels };

// Loaded on first use: the menu library is a sixth of the script budget.
const StatusMenu = lazy(() => import("@nocturne/ui/components/status-menu"));

/** Untracked: one button that adds to Want to watch. Tracked: the status, with a menu to change it. */
export function StatusControl({ status, variant = "ink", onChange }: {
  status: Status | null;
  variant?: "default" | "ink" | "lime" | "secondary";
  onChange?: (status: Status) => void;
}) {
  const [wanted, setWanted] = useState(false);
  if (!status) {
    return (
      <Button variant={variant} onClick={() => onChange?.("want")}>
        <Plus /> Want to watch
      </Button>
    );
  }
  const trigger = (
    <Button variant={variant} aria-haspopup="menu" aria-expanded={false} onClick={() => setWanted(true)}>
      {statusLabels[status]} <ChevronDown />
    </Button>
  );
  return wanted ? (
    <Suspense fallback={trigger}>
      <StatusMenu status={status} variant={variant} onChange={onChange} />
    </Suspense>
  ) : (
    trigger
  );
}

export function RatingControl({ value, onChange }: { value: number | null; onChange?: (value: number) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold">{value ? `Your rating: ${value} out of 10` : "Your rating: not rated"}</legend>
      <div className="grid max-w-md grid-cols-5 gap-1 md:grid-cols-10">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <label key={n} className={cn("relative flex min-h-11 cursor-pointer items-center justify-center rounded-md text-sm font-bold has-focus-visible:outline-3 has-focus-visible:outline-ring", value === n ? "bg-pink text-void" : "bg-secondary")}>
            <input type="radio" name="rating" value={n} checked={value === n} onChange={() => onChange?.(n)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
            {n}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
