import { Slider, ToggleGroup } from "radix-ui";

import { fill } from "@/lib/fill";

/** One of a few options, as a row of buttons. */
export function Choice<T extends string>({ label, value, options, names, onChange }: {
  label: string; value: T; options: readonly T[]; names?: Record<T, string>; onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup.Root type="single" className="flex flex-wrap gap-1.5" aria-label={label} value={value}
      onValueChange={(next) => next && onChange(next as T)}>
      {options.map((option) => (
        <ToggleGroup.Item key={option} value={option} className="press !px-3 !py-1.5 !text-sm first-letter:uppercase" {...fill}>
          {names?.[option] ?? option}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

export function Range({ label, value, min, max, step = 1, onChange, disabled }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void; disabled?: boolean;
}) {
  return (
    <Slider.Root className="slide" value={[value]} min={min} max={max} step={step} disabled={disabled} onValueChange={([next]) => onChange(next)}>
      <Slider.Track className="slide-track"><Slider.Range className="slide-range" /></Slider.Track>
      <Slider.Thumb className="slide-thumb" aria-label={label} />
    </Slider.Root>
  );
}

export function Row({ name, value, children }: { name: string; value?: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-line py-3">
      <div className="mb-1.5 flex justify-between text-sm"><span className="text-soft">{name}</span><span className="tabular-nums">{value}</span></div>
      {children}
    </div>
  );
}
