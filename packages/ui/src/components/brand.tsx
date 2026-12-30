import { cn } from "@nocturne/ui/lib/utils";

/** The N mark from the brand board (same paths as the approved logomark). */
export function NocturneMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={cn("size-8", className)}>
      <path
        className="fill-cream"
        fillRule="evenodd"
        d="M9 5H27L43 33L47 7A28 28 0 0 1 63 36A28 28 0 0 1 39 63H27L9 63V5ZM9 13H17V19H9ZM9 27H17V33H9ZM9 41H17V47H9ZM27 15L39 33L27 51ZM53 18A14 14 0 1 1 53 50A10.5 10.5 0 1 0 53 18Z"
      />
      <path className="fill-pink" d="M53 18A14 14 0 1 1 53 50A10.5 10.5 0 1 0 53 18Z" />
    </svg>
  );
}

/** Mark plus the name set in Sora. The wordmark SVG files use live Arial Black and are not used in the UI. */
export function Brand({ href = "/", className, linkAs: A = "a" }: { href?: string; className?: string; linkAs?: React.ElementType }) {
  return (
    <A href={href} className={cn("flex min-h-11 items-center gap-2", className)}>
      <NocturneMark />
      <span className="text-base font-extrabold tracking-widest">NOCTURNE</span>
    </A>
  );
}
