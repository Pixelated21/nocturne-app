import { Button } from "@nocturne/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@nocturne/ui/components/dropdown-menu";
import { type Status, statusLabels } from "@nocturne/ui/components/status-labels";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";

export default function StatusMenu({ status, variant, onChange }: {
  status: Status;
  variant: "default" | "ink" | "lime" | "secondary";
  onChange?: (status: Status) => void;
}) {
  // Opened after mounting, so focus moves into the menu as it does on a click.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(true), []);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger render={<Button variant={variant} />}>
        {statusLabels[status]} <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-48 rounded-md">
        <DropdownMenuRadioGroup value={status} onValueChange={(v) => onChange?.(v as Status)}>
          {Object.entries(statusLabels).map(([value, label]) => (
            <DropdownMenuRadioItem key={value} value={value} closeOnClick className="min-h-11 rounded-sm text-sm">
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
