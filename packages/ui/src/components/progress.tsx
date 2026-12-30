import { cn } from "@nocturne/ui/lib/utils";

export function ProgressBar({ value, total, label, className }: { value: number; total: number; label: string; className?: string }) {
  return (
    <progress
      aria-label={label}
      value={value}
      max={total}
      className={cn("block h-2 w-full appearance-none bg-line [&::-moz-progress-bar]:bg-pink [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-pink", className)}
    />
  );
}
