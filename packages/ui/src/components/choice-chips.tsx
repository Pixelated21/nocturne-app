import { cn } from "@nocturne/ui/lib/utils";

/**
 * A named group of checkboxes (or radios) drawn as large chips. Without
 * `onChange` the choices submit with the form; with it, `selected` is the truth.
 */
export function ChoiceChips({ legend, name, options, selected = [], type = "checkbox", onChange }: {
  legend: string;
  name: string;
  options: { value: string; label: string }[];
  selected?: string[];
  type?: "checkbox" | "radio";
  onChange?: (value: string) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={option.value} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md bg-secondary px-4 text-sm font-bold has-checked:bg-cream has-checked:text-void has-disabled:cursor-default")}>
            <input
              type={type}
              name={name}
              value={option.value}
              {...(onChange
                ? { checked: selected.includes(option.value), onChange: () => onChange(option.value) }
                : { defaultChecked: selected.includes(option.value) })}
              className="size-6 accent-pink"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
