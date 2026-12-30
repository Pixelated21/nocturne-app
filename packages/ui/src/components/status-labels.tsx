export const statusLabels = {
  want: "Want to watch",
  watching: "Watching",
  completed: "Completed",
  on_hold: "On hold",
  dropped: "Dropped",
} as const;
export type Status = keyof typeof statusLabels;
