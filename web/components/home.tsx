"use client";

import Lenis from "lenis";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, Fragment, useEffect, useRef, useState } from "react";

import { API } from "@/lib/api";
import { fill } from "@/lib/fill";
import { Flight } from "@/lib/flight";
import { giveBrief } from "@/lib/handoff";
import { clamp, ease, mix, ramp } from "@/lib/math";
import { ending, REPO, rows, seconds } from "@/lib/say";
import type { Recording } from "@/lib/types";
import { around, beside, chase, onboard } from "@/world/shots";
import { Shot } from "@/world/stage";
import { type Look, World } from "@/world/world";

const RACE = API ? "Make a race" : "Watch a race";

const CHAPTERS = [
  ["top", "SimForge", 230], ["write", "Write it", 340], ["line", "The line", 300], ["fly", "The flight", 380],
  ["push", "Push harder", 340], ["how", "How it works", 0], ["start", "Your turn", 170],
] as const;
const SLOW = 0.16;
type Chapter = (typeof CHAPTERS)[number][0];

const STEPS = [
  ["A sentence becomes settings", "A language model fills in a form with fixed choices and limits, so whatever it writes can be built. If it breaks a rule, it is told which one and tries again. It runs on your own computer, or with any service that speaks the OpenAI API.", "Ollama, Pydantic, JSON Schema"],
  ["Settings become a course", "From here on it is plain code. Gates go down in flying order, the loop is closed, and anything too close together is moved apart. The same settings and seed always give the same course.", "Python, NumPy"],
  ["The course gets a racing line", "A smooth path goes through the middle of every gate. An optimiser takes time out of each part until the drone has no thrust or turning speed to spare.", "SciPy, minimum snap"],
  ["The drone flies it", "Webots works out the physics 500 times a second. The controller only sets four motor speeds. A separate referee checks every gate, times the laps and calls the crashes.", "Webots, C++, Docker"],
  ["You watch it live", "Races wait in a queue and any number of simulators can take them. Every position, turn and gust is stored, and sent to your browser while the drone is in the air.", "FastAPI, Socket.IO, MongoDB"],
  ["AI agents can race too", "The same tools are open to agents over the Model Context Protocol. An agent can design a course, fly it, read what went wrong and try again.", "MCP"],
];

function Words({ children }: { children: string }) {
  return children.split(" ").map((word, i) => (
    <Fragment key={i}>
      <span className="w"><span style={{ "--i": i } as CSSProperties}>{word}</span></span>{" "}
    </Fragment>
  ));
}

export default function Home() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [race, setRace] = useState<Recording | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState(1);
  const [chapter, setChapter] = useState<Chapter>("top");
  const pick = useRef(1);
  const again = useRef(() => {});
  const router = useRouter();
  const [brief, setBrief] = useState("");

  useEffect(() => { pick.current = chosen; }, [chosen]);

  useEffect(() => {
    fetch("/race.json").then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(setRace, () => setFailed(true));
  }, []);

  useEffect(() => {
    if (!race) return;
    const page = root.current!;

    const flights = race.flights.map((f) => new Flight(f.race, f.chunks));
    const parts = CHAPTERS.map(([id]) => page.querySelector<HTMLElement>(`#${id}`)!);
    const timed = [...page.querySelectorAll<HTMLElement>("[data-from]")].map((node) => ({
      node, chapter: parts.findIndex((p) => p.contains(node)), from: Number(node.dataset.from), to: Number(node.dataset.to),
    }));
    const said = [...page.querySelectorAll<HTMLElement>(".brief span")];
    const formed = [...page.querySelectorAll<HTMLElement>(".rows.form > *")];
    const board = [...page.querySelectorAll<HTMLElement>("[data-pilot]")];

    /** Shows the texts that belong to this point of the page. */
    const reveal = () => {
      const tall = innerHeight;
      const boxes = parts.map((p) => p.getBoundingClientRect());
      for (const { node, chapter: c, from, to } of timed) {
        const here = clamp(-boxes[c].top / Math.max(1, boxes[c].height - tall));
        const near = boxes[c].top < tall * 0.35 && boxes[c].bottom > tall * 0.55;
        node.classList.toggle("on", near && here >= from && here <= to);
      }
      const at = Math.max(0, boxes.findLastIndex((b) => b.top <= 1));
      setChapter(CHAPTERS[at][0]);
      return { boxes, at, tall };
    };

    let world: World;
    try {
      world = new World(canvas.current!);
    } catch {
      // No WebGL here. The page still reads well without the pictures.
      page.classList.add("ready", "flat");
      for (const node of [...said, ...formed]) node.classList.add("lit");
      board.forEach((row, i) => { row.textContent = ending(flights[i].race); });
      const stop = new AbortController();
      for (const event of ["scroll", "resize"]) addEventListener(event, reveal, { signal: stop.signal });
      reveal();
      return () => stop.abort();
    }
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lenis = still ? null : new Lenis({ lerp: 0.1, wheelMultiplier: 0.9, anchors: true });
    world.load(race.course);
    world.fly(flights);

    const text = (id: string) => page.querySelector<HTMLElement>(`[data-live=${id}]`)!;
    const live = { speed: text("speed"), height: text("height"), wind: text("wind"), gate: text("gate") };
    const tags = [...page.querySelectorAll<HTMLElement>("[data-tag]")];

    // The counter runs up to the number of samples that were loaded.
    const total = flights.reduce((n, f) => n + f.count, 0);
    const counter = page.querySelector<HTMLElement>("[data-count]")!;
    const opened = performance.now();

    const firstGate = (f: Flight) => f.events.find((e) => e.event === "gate")?.t ?? 1;
    const lead = flights[1];
    const opening = Math.min(...flights.map(firstGate)) - 2.2;
    const finish = Math.max(...flights.map((f) => f.end)) + 3;
    let t = firstGate(lead) - 0.4, goal: number | null = null, wideScreen = innerWidth > 760, fade = 1, was = "", before = -1;
    const jump = (to: number) => { goal = to; };
    again.current = () => jump(opening);

    const shot = new Shot(), next = new Shot();
    const plain: Look = { built: 1, line: 0, lineLight: 0, life: 4, ash: 0.1, air: 0, speed: 1 };
    const look = { ...plain };
    const names = Object.keys(plain) as (keyof Look)[];
    const lights = flights.map(() => 0);

    /** What each chapter looks like, `q` of the way through it. */
    const scenes: Record<Chapter, (q: number, now: number, into: Shot) => { look: Partial<Look>; lights: number[] }> = {
      top(q, now, into) {
        const out = ramp(0.12, 0.62, q);
        beside(into, lead, t, 0.62 + Math.sin(now * 0.11) * 0.16, 0.62, 0.09);
        around(next, world.track!, -0.9 + now * 0.02 * (still ? 0 : 1), 0.5);
        into.toward(next, out);
        return { look: { life: 5, ash: mix(0.1, 0.34, out), air: 0.5, speed: mix(SLOW, 1, out) }, lights: only(1) };
      },
      write(q, now, into) {
        around(into, world.track!, -0.9 + now * 0.02 * (still ? 0 : 1) + q * 0.5, mix(0.5, 0.62, q), 1.25);
        return { look: { built: ramp(0.12, 0.72, q), ash: 0, air: 0.35 * q }, lights: only(-1) };
      },
      line(q, now, into) {
        around(into, world.track!, -0.1 + q * 0.5, 0.95 - q * 0.2, 1.12);
        return {
          look: { line: ramp(0.04, 0.4, q), lineLight: 1 - ramp(0.4, 0.55, q), life: 6, ash: 0.6 },
          lights: only(q > 0.36 ? pick.current : -1),
        };
      },
      fly(q, _, into) {
        const inside = ramp(0.5, 0.62, q);
        chase(into, lead, t);
        if (inside > 0) into.toward(onboard(next, lead, t), inside);
        return { look: { life: 2.2, ash: 0.07, air: 1 }, lights: only(1) };
      },
      push(q, now, into) {
        around(into, world.track!, 1.1 + q * 0.6 + (still ? 0 : Math.sin(now * 0.05) * 0.1), 0.36, 1.3);
        return { look: { life: 1.9, ash: 0.13, air: 0.5 }, lights: flights.map(() => 1) };
      },
      how(_, now, into) {
        around(into, world.track!, 1.8 + (still ? 0 : now * 0.02), 0.4, 1.05);
        return { look: { life: 8, ash: 0.3 }, lights: only(2) };
      },
      start(q, now, into) {
        around(into, world.track!, 2 + (still ? 0 : now * 0.02), 0.34 - q * 0.1, wideScreen ? 0.85 : 1.1);
        return { look: { life: 8, ash: 0.4, air: 0.4 }, lights: only(2) };
      },
    };
    const only = (which: number) => flights.map((_, i) => (i === which ? 1 : 0));
    const blended = new Shot();

    world.stage.start((dt, now) => {
      if (!page.classList.contains("ready")) {
        const counted = clamp((performance.now() - opened) / 900);
        counter.textContent = Math.round(total * counted).toLocaleString("en");
        page.classList.toggle("ready", counted === 1);
      }
      const { boxes, at, tall } = reveal();
      const id = CHAPTERS[at][0];
      if (id !== was) {
        if (id === "push") jump(opening);
        else if (was === "push" || t > lead.end) jump(firstGate(lead) - 0.4);
        was = id;
      }
      // Progress while the chapter is pinned, then a blend while the next one slides in.
      const q = clamp(-boxes[at].top / Math.max(1, boxes[at].height - tall));
      const leave = ramp(boxes[at].height - tall, boxes[at].height, -boxes[at].top);

      if (goal === null) {
        fade += (1 - fade) * ease(6, dt);
        t += dt * look.speed;
        const end = id === "push" ? finish : (id === "line" ? flights[pick.current] : id === "how" || id === "start" ? flights[2] : lead).end + 1.6;
        if (t > end) jump(id === "push" ? opening : firstGate(lead) - 0.4);
      } else {
        fade = Math.max(0, fade - dt * 5);
        if (!fade) { t = goal; goal = null; }
      }

      const state = scenes[id](q, now, shot);
      blended.copy(shot);
      Object.assign(look, plain, state.look);
      let bright = state.lights;
      if (leave > 0 && at < CHAPTERS.length - 1) {
        const other = scenes[CHAPTERS[at + 1][0]](0, now, shot);
        blended.toward(shot, leave);
        const to = { ...plain, ...other.look };
        for (const name of names) look[name] = mix(look[name], to[name], leave);
        bright = bright.map((v, i) => mix(v, other.lights[i], leave));
      }
      world.shot.copy(blended);
      world.pilots.forEach((pilot, i) => {
        lights[i] += (bright[i] - lights[i]) * ease(7, dt);
        pilot.light = lights[i] * fade < 0.01 ? 0 : lights[i] * fade;
        pilot.seen = !(i === 1 && id === "fly" && q > 0.56);
      });
      // The course moves over to leave room for the text, which is at the bottom in the last chapter.
      wideScreen = innerWidth > 760;
      const aside = id === "line" || id === "push" || id === "write" ? 1 : 0;
      const { shift } = world.stage;
      shift.x += ((wideScreen ? aside * 0.2 * (1 - leave) : 0) - shift.x) * ease(4, dt);
      shift.y += ((id === "start" ? -0.2 : wideScreen && id === "write" ? -0.12 : wideScreen || !aside ? 0 : 0.22) - shift.y) * ease(4, dt);
      world.draw(t, dt, still ? 0 : now, look);

      said.forEach((node, i) => node.classList.toggle("lit", id !== "top" && (id !== "write" || q * 1.7 > i / said.length)));
      formed.forEach((node, i) => node.classList.toggle("lit", id !== "top" && (id !== "write" || q > 0.2 + (0.5 * i) / formed.length)));

      const tick = Math.floor(now * 12);
      if (tick !== before) {
        before = tick;
        if (id === "fly") {
          const { now: m, flight } = world.pilots[1];
          const score = flight.score(t);
          live.speed.textContent = (m.velocity.length() * 3.6).toFixed(0);
          live.height.textContent = m.position.z.toFixed(1);
          live.wind.textContent = (m.wind.length() / 0.514444).toFixed(0);
          live.gate.textContent = String(score.passed);
        }
        if (id === "push") {
          board.forEach((row, i) => {
            const s = flights[i].score(t);
            row.textContent = s.result ? ending(flights[i].race) : s.passed ? `Gate ${s.passed}` : "Launch";
            row.parentElement!.style.opacity = s.result?.outcome === "crashed" ? "0.5" : "1";
          });
        }
      }
      world.pilots.forEach((pilot, i) => {
        const spot = wideScreen && id === "push" && !leave ? world.place(pilot) : null;
        tags[i].style.opacity = spot ? "1" : "0";
        if (spot) tags[i].style.transform = `translate(${spot.x}px, ${spot.y}px) translateY(-50%)`;
      });
      lenis?.raf(now * 1000);
    });
    return () => {
      page.classList.remove("ready");
      world.dispose();
      lenis?.destroy();
    };
  }, [race]);

  const ready = brief.trim().length >= 3;
  const picked = race?.flights[chosen].race;
  return (
    <div ref={root}>
      <a className="skip" href="#write">Skip to the text</a>
      <canvas ref={canvas} className="world" aria-hidden="true" />
      <div className="veil" role="status">
        <b className="figure" data-count>0</b>
        <p className="mt-3 text-soft">{failed ? "The recorded race could not be loaded. Reload the page to try again." : "telemetry samples loaded"}</p>
      </div>
      <div className="pointer-events-none fixed inset-0 z-10 overflow-clip" aria-hidden="true">
        {race?.flights.map((f, i) => <span key={i} className="tag" data-tag>{f.race.push} g</span>)}
      </div>
      <header className={`bar ${chapter === "how" ? "solid" : ""}`}>
        <a className="name under" href="#top">SimForge</a>
        <a className="under spare" href="#how" aria-current={chapter === "how" || undefined}>How it works</a>
        <a className="under" href={REPO}>GitHub</a>
        <Link className="under" href="/forge">{RACE}</Link>
      </header>
      <nav className="rail" aria-label="Chapters">
        {CHAPTERS.map(([id, name]) => (
          <a key={id} href={`#${id}`} aria-current={chapter === id || undefined}><span>{name}</span><i /></a>
        ))}
      </nav>

      {race && picked && (
        <main className="relative">
          <section className="ch" id="top" style={{ "--h": CHAPTERS[0][2] } as CSSProperties}>
            <div className="stage">
              <div className="hero inset-0" data-from="0" data-to="0.3">
                <h1 aria-label="SimForge">
                  {[..."SimForge"].map((c, i) => (
                    <span key={i} className="c" aria-hidden="true"><span style={{ "--i": i } as CSSProperties}>{c}</span></span>
                  ))}
                </h1>
                <div className="hero-foot">
                  <p className="lede">Describe a drone race in plain English. SimForge lays out the course, finds the fastest way round and flies it in a physics simulator.</p>
                  <p className="aside">This flight is a recording from the simulator, in slow motion. Every position, turn and gust you see is what it measured.</p>
                  <Link className="press" href="/forge" {...fill}>{RACE}</Link>
                </div>
              </div>
              <div className="left low" data-from="0.55" data-to="1">
                <h2><Words>It starts with a sentence</Words></h2>
              </div>
            </div>
          </section>

          <section className="ch" id="write" style={{ "--h": CHAPTERS[1][2] } as CSSProperties}>
            <div className="stage">
              <div className="left mid" data-from="0" data-to="1">
                <p className="brief">{race.course.brief?.split(" ").map((word, i) => <Fragment key={i}><span>{word}</span> </Fragment>)}</p>
              </div>
              <div className="right low" data-from="0.16" data-to="1">
                <dl className="rows form">
                  {rows(race.course).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
                </dl>
              </div>
            </div>
          </section>

          <section className="ch" id="line" style={{ "--h": CHAPTERS[2][2] } as CSSProperties}>
            <div className="stage">
              <div className="left mid" data-from="0" data-to="0.36">
                <h2><Words>The fastest way round</Words></h2>
                <p className="rise">The planner draws a smooth path through the middle of every gate. Then it takes time out of each part of the lap until the drone has no thrust left to give.</p>
              </div>
              <div className="left mid" data-from="0.38" data-to="1">
                <b className="figure block text-[clamp(72px,11vw,210px)]">{picked.best_lap ? seconds(picked.best_lap) : "No lap"}</b>
                <p className="rise mt-4 max-w-[27em]">{picked.outcome === "finished" ? "seconds for the best lap" : picked.reason}, when the plan may use {picked.push} times the drone’s weight in thrust.</p>
                <div className="rise mt-6 flex flex-wrap gap-2" role="group" aria-label="Thrust the plan may use">
                  {race.flights.slice(0, 3).map((f, i) => (
                    <button key={i} className="press" aria-pressed={chosen === i} onClick={() => setChosen(i)} {...fill}>{f.race.push} g</button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="ch" id="fly" style={{ "--h": CHAPTERS[3][2] } as CSSProperties}>
            <div className="stage">
              <div className="left mid" data-from="0.02" data-to="0.46">
                <h2><Words>Then it has to fly</Words></h2>
                <p className="rise">Webots is an open-source robot simulator. It works out what thrust, drag and wind do to the drone 500 times a second. A controller written in C++ sets four motor speeds and has to hold the line.</p>
              </div>
              <div className="right low text-right max-md:text-left !bottom-[26vh]" data-from="0.6" data-to="1">
                <p className="rise">The view from the drone. Its camera points up, because it leans forward to go fast.</p>
              </div>
              <div className="readout low" data-from="0.06" data-to="1">
                <div><b className="figure" data-live="speed">0</b><span>km/h</span></div>
                <div><b className="figure" data-live="height">0</b><span>metres up</span></div>
                <div><b className="figure" data-live="wind">0</b><span>knots of wind</span></div>
                <div><b className="figure" data-live="gate">0</b><span>of {race.course.course.gates.length * race.course.course.laps + 1} gates passed</span></div>
              </div>
            </div>
          </section>

          <section className="ch" id="push" style={{ "--h": CHAPTERS[4][2] } as CSSProperties}>
            <div className="stage">
              <div className="left mid" data-from="0" data-to="1">
                <h2><Words>Push harder</Words></h2>
                <p className="rise">Five flights over the same course, each allowed more thrust than the last. The motors can give 5.9 g. A plan that asks for more may still make it round, or may not.</p>
                <dl className="rows rise mt-8 max-w-[380px]">
                  {race.flights.map((f, i) => <div key={i}><dt className="!text-ink">{f.race.push} g</dt><dd data-pilot={i} /></div>)}
                </dl>
                <button className="press rise replay mt-6" onClick={() => again.current()} {...fill}>Race again</button>
              </div>
            </div>
          </section>

          <section className="flow" id="how">
            <h2>From a sentence<br />to a lap time</h2>
            <ol className="steps">
              {STEPS.map(([name, what, tools]) => <li key={name}><h3>{name}</h3><p>{what}</p><p>{tools}</p></li>)}
            </ol>
            <div className="proof">
              <div><b className="figure">30/30</b><p>test descriptions became a course that can be flown, with a 3-billion-parameter model running on a laptop.</p></div>
              <div><b className="figure">76/79</b><p>details in those descriptions came out right. Two of the three it missed were absurd lap counts.</p></div>
              <div><b className="figure">379/380</b><p>flights finished on 76 random courses in 25 knots of violent wind, one lap each at five thrusts from 1.6 to 3.4 g.</p></div>
            </div>
          </section>

          <section className="ch" id="start" style={{ "--h": CHAPTERS[6][2] } as CSSProperties}>
            <div className="stage">
              {API ? (
                <form className="ask" data-from="0" data-to="1" onSubmit={(e) => { e.preventDefault(); if (!ready) return; giveBrief(brief.trim()); router.push("/forge"); }}>
                  <label className="text-soft" htmlFor="brief">What should the race be like?</label>
                  <textarea id="brief" value={brief} maxLength={600} onChange={(e) => setBrief(e.target.value)} placeholder="Three quick laps indoors, tight hairpins, no wind"
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} />
                  <div className="mt-6 flex flex-wrap items-center gap-4">
                    <button className="press" disabled={!ready} {...fill}>Build this course</button>
                    <Link className="under" href="/forge">Or open the workshop</Link>
                  </div>
                </form>
              ) : (
                <div className="ask" data-from="0" data-to="1">
                  <h2>Fly your own</h2>
                  <p className="mt-4 max-w-[34em] text-soft">This site plays races recorded in the simulator. To describe your own and fly it, run SimForge on your computer.</p>
                  <div className="mt-6 flex flex-wrap items-center gap-4">
                    <a className="press" href={`${REPO}#get-started`} {...fill}>Run SimForge</a>
                    <Link className="under" href="/forge">Watch the recorded races</Link>
                  </div>
                </div>
              )}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
