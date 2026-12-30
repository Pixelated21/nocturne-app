import { cn } from "@nocturne/ui/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";

const tagVariants = cva("inline-flex items-center rounded-sm px-2 py-1 text-xs font-bold", {
  variants: {
    ink: {
      pink: "bg-pink text-void",
      lime: "bg-lime text-void",
      yellow: "bg-yellow text-void",
      orange: "bg-orange text-void",
      ultra: "bg-ultra text-cream",
      cream: "bg-cream text-void",
      void: "bg-void text-cream",
      muted: "bg-muted text-foreground",
    },
  },
  defaultVariants: { ink: "muted" },
});

export function Tag({ ink, className, ...props }: React.ComponentProps<"span"> & VariantProps<typeof tagVariants>) {
  return <span className={cn(tagVariants({ ink }), className)} {...props} />;
}
