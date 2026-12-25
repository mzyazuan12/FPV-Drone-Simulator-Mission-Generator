import { Popover } from "radix-ui";
import { useState } from "react";

import { fill } from "@/lib/fill";
import { MOVE_NAMES } from "@/lib/say";
import { COMPASS, MOVES, type Spec } from "@/lib/types";

import { Choice, Range, Row } from "./fields";

type Section = Spec["sections"][number];

const FEWEST = 4, MOST = 8;

/** Every setting of a course, for people who would rather not describe it, or want to change one thing. */
export function Settings({ spec: first, busy, onBuild }: { spec: Spec; busy: boolean; onBuild: (spec: Spec) => void }) {
  const [spec, setSpec] = useState(first);
  const set = (part: Partial<Spec>) => setSpec((old) => ({ ...old, ...part }));
  const { sections } = spec;
  const change = (i: number, ...next: Section[]) => set({ sections: sections.toSpliced(i, 1, ...next) });
  const swap = (i: number, j: number) => set({ sections: sections.with(i, sections[j]).with(j, sections[i]) });

  return (
    <form onSubmit={(e) => { e.preventDefault(); onBuild({ ...spec, name: spec.name.trim() }); }}>
      <Row name="Name">
        <input aria-label="Name" className="w-full bg-transparent py-1 text-lg outline-none" required maxLength={40} pattern=".*\S.*"
          value={spec.name} onChange={(e) => set({ name: e.target.value })} />
      </Row>
      <Row name="Track, in flying order">
        <div className="flex flex-wrap gap-1.5">
          {sections.map((section, i) => (
            <Popover.Root key={i}>
              <Popover.Trigger className="press !px-3 !py-1.5 !text-sm" {...fill}>{MOVE_NAMES[section.move]} × {section.gates}</Popover.Trigger>
              <Popover.Portal>
                <Popover.Content className="z-50 w-80 max-w-[calc(100vw-32px)] border border-line bg-black p-4" sideOffset={6} collisionPadding={16}>
                  <Choice label="Move" value={section.move} options={MOVES} names={MOVE_NAMES} onChange={(move) => change(i, { ...section, move })} />
                  <p className="mt-4 mb-1.5 text-sm text-soft">Gates</p>
                  <Choice label="Gates" value={`${section.gates}`} options={["1", "2", "3"]} onChange={(gates) => change(i, { ...section, gates: Number(gates) })} />
                  <div className="mt-4 flex justify-between border-t border-line pt-3 text-sm">
                    <Popover.Close type="button" className="under disabled:no-underline" disabled={i === 0} onClick={() => swap(i, i - 1)}>Earlier</Popover.Close>
                    <Popover.Close type="button" className="under" disabled={i === sections.length - 1} onClick={() => swap(i, i + 1)}>Later</Popover.Close>
                    <Popover.Close type="button" className="under" disabled={sections.length <= FEWEST} onClick={() => change(i)}>Remove</Popover.Close>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          ))}
          {sections.length < MOST && (
            <button type="button" className="press !px-3 !py-1.5 !text-sm" onClick={() => set({ sections: [...sections, { move: "straight", gates: 1 }] })} {...fill}>Add</button>
          )}
        </div>
      </Row>
      <Row name="Venue"><Choice label="Venue" value={spec.venue} options={["stadium", "gymnasium"]} onChange={(venue) => set({ venue })} /></Row>
      <Row name="Spacing"><Choice label="Spacing" value={spec.spacing} options={["tight", "medium", "open"]} onChange={(spacing) => set({ spacing })} /></Row>
      <Row name="Gate size"><Choice label="Gate size" value={spec.gate_size} options={["small", "standard", "large"]} onChange={(gate_size) => set({ gate_size })} /></Row>
      <Row name="Laps" value={`${spec.laps}`}><Range label="Laps" value={spec.laps} min={1} max={5} onChange={(laps) => set({ laps })} /></Row>
      <Row name="Poles to dodge" value={`${spec.pylons}`}><Range label="Poles to dodge" value={spec.pylons} min={0} max={12} onChange={(pylons) => set({ pylons })} /></Row>
      {spec.venue === "stadium" && <Row name="Wind" value={`${spec.wind_kts} kt`}><Range label="Wind in knots" value={spec.wind_kts} min={0} max={25} onChange={(wind_kts) => set({ wind_kts })} /></Row>}
      {spec.venue === "stadium" && spec.wind_kts > 0 && (
        <>
          <Row name="Wind from"><Choice label="Wind from" value={spec.wind_from} options={COMPASS} onChange={(wind_from) => set({ wind_from })} /></Row>
          <Row name="Gusts"><Choice label="Gusts" value={spec.gusts} options={["steady", "gusty", "violent"]} onChange={(gusts) => set({ gusts })} /></Row>
        </>
      )}
      <button className="press mt-2 w-full" disabled={busy} {...fill}>Build this course</button>
    </form>
  );
}
