import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import type * as React from "react";

/** Every destructive action names what is lost. Focus starts on Cancel. */
export default function ConfirmDialogContent({ open, onOpenChange, title, children, confirmLabel, onConfirm, confirmVariant = "destructive" }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  onConfirm?: () => void;
  /** `default` for a choice that destroys nothing but still needs saying first. */
  confirmVariant?: "destructive" | "default";
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-void opacity-80" />
        <AlertDialog.Popup className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-md border border-input bg-popover p-6 md:top-1/4 md:bottom-auto">
          <AlertDialog.Title className="text-xl font-extrabold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">{children}</AlertDialog.Description>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <AlertDialog.Close className={buttonVariants({ variant: "secondary" })}>Cancel</AlertDialog.Close>
            <Button variant={confirmVariant} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
