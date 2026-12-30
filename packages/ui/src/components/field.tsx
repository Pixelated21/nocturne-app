import { Input } from "@nocturne/ui/components/input";
import type * as React from "react";

/** Visible label, optional hint, and an error tied to the input. */
export function Field({ id, label, hint, error, ...props }: React.ComponentProps<"input"> & { id: string; label: string; hint?: string; error?: string }) {
  const note = error ?? hint;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-bold">
        {label}
      </label>
      <Input id={id} aria-invalid={error ? true : undefined} aria-describedby={note ? `${id}-note` : undefined} {...props} />
      {note ? (
        <p id={`${id}-note`} className={error ? "text-sm font-semibold text-destructive" : "text-xs text-muted-foreground"}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** A native select with a visible label, styled like the inputs. */
export function SelectField({ id, label, children, ...props }: React.ComponentProps<"select"> & { id: string; label: string }) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-bold">
        {label}
      </label>
      <select id={id} className="min-h-11 max-w-48 rounded-md border border-input bg-background px-3 text-base" {...props}>
        {children}
      </select>
    </div>
  );
}
