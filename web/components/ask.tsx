import { useRef, useState } from "react";

import { fill } from "@/lib/fill";
import { shrink } from "@/lib/picture";

export const EXAMPLES = [
  "Three quick laps indoors, tight hairpins, no wind",
  "A long stadium race in a storm from the north, with big gates and a spiral",
  "Beginner track. Gentle turns, large gates, one lap",
];

/** A description of a race, with a picture if there is one. */
export function Ask({ busy, onAsk, onProblem }: {
  busy: boolean; onAsk: (brief: string, image?: string) => void; onProblem: (text: string) => void;
}) {
  const [brief, setBrief] = useState("");
  const [image, setImage] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  const ready = brief.trim().length >= 3 && !busy;

  const attach = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      setImage(await shrink(chosen));
    } catch (error) {
      onProblem((error as Error).message);
    }
    file.current!.value = ""; // so that the same file can be chosen again
  };

  return (
    <form className="ask !relative !block !p-0 before:hidden" onSubmit={(e) => { e.preventDefault(); if (ready) onAsk(brief.trim(), image); }}>
      <label className="text-soft" htmlFor="brief">What should the race be like?</label>
      <textarea id="brief" autoFocus className="!text-[clamp(26px,3.6vw,64px)]" maxLength={600} value={brief} disabled={busy} placeholder={EXAMPLES[0]}
        onChange={(e) => setBrief(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} />
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button className="press" disabled={!ready} {...fill}>Build this course</button>
        <input ref={file} type="file" accept="image/*" className="hidden" aria-label="Picture" onChange={(e) => attach(e.target.files?.[0])} />
        {image ? (
          <span className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL has nothing to optimise */}
            <img src={image} alt="The picture you added" className="h-10 w-14 object-cover" />
            <button type="button" className="under" onClick={() => setImage(undefined)}>Remove picture</button>
          </span>
        ) : <button type="button" className="under" onClick={() => file.current!.click()}>Add a picture</button>}
      </div>
      <ul className="mt-8 space-y-1.5 text-soft">
        {EXAMPLES.map((example) => (
          <li key={example}><button type="button" className="text-left transition-colors hover:text-ink" onClick={() => setBrief(example)}>{example}</button></li>
        ))}
      </ul>
    </form>
  );
}
