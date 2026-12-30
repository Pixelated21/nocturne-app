import type ConfirmDialogContent from "@nocturne/ui/components/confirm-dialog-content";
import { type ComponentProps, lazy, Suspense, useState } from "react";

// Loaded when first asked for: most visits never open one, and the script budget is tight.
const Content = lazy(() => import("@nocturne/ui/components/confirm-dialog-content"));

/** Every destructive action names what is lost. Focus starts on Cancel. */
export function ConfirmDialog(props: ComponentProps<typeof ConfirmDialogContent>) {
  const [asked, setAsked] = useState(props.open);
  if (props.open && !asked) setAsked(true);
  return asked ? (
    <Suspense fallback={null}>
      <Content {...props} />
    </Suspense>
  ) : null;
}
