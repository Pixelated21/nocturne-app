import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cn } from "@nocturne/ui/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";

// One default (pink) button per view: the next action. Text on every ink is near-black.
const buttonVariants = cva(
  "group/button inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md border border-transparent px-4 text-sm font-bold whitespace-nowrap transition-colors select-none disabled:pointer-events-none disabled:border-line disabled:bg-transparent disabled:text-muted-foreground data-disabled:pointer-events-none data-disabled:border-line data-disabled:bg-transparent data-disabled:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-cream",
        lime: "bg-lime text-void hover:bg-cream",
        cream: "bg-cream text-void hover:bg-yellow",
        ink: "bg-void text-cream hover:bg-raised",
        secondary: "bg-secondary text-secondary-foreground hover:bg-accent",
        outline: "border-input bg-transparent text-foreground hover:bg-muted",
        ghost: "bg-transparent text-foreground hover:bg-muted",
        destructive: "bg-destructive text-destructive-foreground hover:bg-cream",
        link: "px-0 text-foreground underline underline-offset-4",
      },
      size: {
        default: "h-11",
        sm: "h-11 px-3 md:h-9 md:min-h-9",
        lg: "h-12 px-6 text-base",
        icon: "size-11 px-0",
        "icon-sm": "size-11 px-0",
        "icon-xs": "size-11 px-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  // Unavailable buttons stay focusable so keyboard users can find them and read why.
  return (
    <ButtonPrimitive
      focusableWhenDisabled
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
