"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

import { API, call } from "@/lib/api";
import { fill } from "@/lib/fill";
import { Flight } from "@/lib/flight";
import { takeBrief } from "@/lib/handoff";
import { REPO, rows, seconds } from "@/lib/say";
import type { Chunk, Race, Recording, Spec, Track, TrackPage } from "@/lib/types";
import { type Reading, type View, Viewer } from "@/world/viewer";

import { Ask } from "./ask";
import { Choice, Range, Row } from "./fields";
import { Settings } from "./settings";

const BY_HAND: Spec = {
  name: "New race", venue: "stadium", laps: 2, spacing: "medium", gate_size: "standard",
  sections: [
    { move: "straight", gates: 2 }, { move: "left", gates: 2 }, { move: "climb", gates: 1 },
    { move: "hairpin_left", gates: 2 }, { move: "slalom", gates: 3 }, { move: "dive", gates: 1 },
  ],
  wind_kts: 8, wind_from: "W", gusts: "steady", pylons: 3,
};
const VIEWS: Record<View, string> = { orbit: "Whole course", chase: "Chase", onboard: "On board" };
const GIVES = 5.9; // g, what the motors can really do
const CLEARED = 3.4; // g, the most a course is sure to be free of collisions at

const standing = (race: Race) =>
  race.status === "queued" ? "Waiting" : race.status === "flying" ? "Flying"
    : race.best_lap ? seconds(race.best_lap) : race.reason ?? "";

export default function Forge() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const router = useRouter();
  const id = useSearchParams().get("course");

  // `null` until it is known whether there is a server. Without one the page shows a recorded race.
  const [online, setOnline] = useState<boolean | null>(null);
  const [page, setPage] = useState<TrackPage | null>(null);
  const [recent, setRecent] = useState<Track[]>([]);
  const [recorded, setRecorded] = useState<Recording | null>(null);
  const [described, setDescribed] = useState(false);
  const [building, setBuilding] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const [blind, setBlind] = useState(false);
  const [editing, setEditing] = useState(false);
  const [watched, setWatched] = useState<string | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [view, setView] = useState<View>("orbit");
  const [callsign, setCallsign] = useState("");
  const [push, setPush] = useState(2.5);
  const [sending, setSending] = useState(false);
  const [waited, setWaited] = useState(0);
  const cancel = useRef(() => {});

  useEffect(() => {
    let made: Viewer | null = null;
    try {
      made = new Viewer(canvas.current!, setReading);
    } catch {
      queueMicrotask(() => setBlind(true));
    }
    viewer.current = made;
    return () => { made?.dispose(); viewer.current = null; };
  }, []);

  const failed = (error: unknown) => setProblem((error as Error).message);

  const open = useCallback((next: TrackPage | null) => {
    cancel.current();
    setPage(next);
    setWatched(null);
    setEditing(false);
    if (next) viewer.current?.load(next);
    viewer.current?.fly(null, null);
  }, []);

  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  const create = useCallback(async (body: { brief: string; image?: string } | { spec: Spec }) => {
    setProblem("");
    setBuilding(Date.now());
    setDescribed("brief" in body);
    setWaited(0);
    try {
      const track = await call<Track>("/api/courses", body);
      if (here.current) router.push(`/forge?course=${track.id}`);
    } catch (error) {
      failed(error);
    } finally {
      setBuilding(null);
    }
  }, [router]);

  // Is there a server? A description brought over from the home page is built right away.
  useEffect(() => {
    let gone = false;
    (async () => {
      if (API && await call("/api/health").then(() => true, () => false)) {
        if (gone) return;
        setOnline(true);
        const brief = takeBrief();
        if (brief) create({ brief });
        return;
      }
      const race: Recording = await fetch("/race.json").then((r) => r.json());
      if (gone) return;
      const races = race.flights.map((f) => f.race);
      setRecorded(race);
      setOnline(false);
      open({ ...race.course, leaderboard: races.filter((r) => r.best_lap).sort((a, b) => a.best_lap! - b.best_lap!), races });
    })().catch(failed);
    return () => { gone = true; };
  }, [create, open]);

  useEffect(() => {
    if (!online) return;
    let gone = false;
    if (id) call<TrackPage>(`/api/courses/${encodeURIComponent(id)}`).then((next) => { if (!gone) { setProblem(""); open(next); } }, failed);
    else {
      call<Track[]>("/api/courses").then((next) => {
        if (gone) return;
        open(null);
        setRecent(next);
        if (next.length) viewer.current?.load(next[0]);
      }, failed);
    }
    return () => { gone = true; };
  }, [id, online, open]);

  useEffect(() => {
    if (building === null) return;
    const timer = setInterval(() => setWaited(Math.round((Date.now() - building) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [building]);

  const chunks = async (race: Race) =>
    recorded ? recorded.flights.find((f) => f.race.id === race.id)!.chunks : call<Chunk[]>(`/api/races/${race.id}/telemetry`);

  /** Show a race, live if it has not ended, next to the best one so far. */
  const watch = async (race: Race, on: TrackPage) => {
    cancel.current();
    setProblem("");
    setWatched(race.id);
    let gone = false;
    const best = on.leaderboard.find((r) => r.id !== race.id);
    const show = async (now: Race, more: Chunk[] = []) => {
      const [mine, other] = await Promise.all([chunks(now), best ? chunks(best) : []]);
      if (gone) return null;
      const flight = new Flight(now, [...mine, ...more]);
      viewer.current?.fly(flight, best ? new Flight(best, other) : null);
      return flight;
    };
    if (race.status === "done") {
      cancel.current = () => { gone = true; };
      await show(race).catch(failed);
      return;
    }

    let flight: Flight | null = null;
    let live: Chunk[] = [];
    const socket = io(API);
    cancel.current = () => { gone = true; socket.close(); };
    const refresh = async () => {
      const now = await call<Race>(`/api/races/${race.id}`);
      if (gone) return;
      if (flight?.race.tries === now.tries) {
        // Chunks can be late or lost with the connection, and the stored copy has them all.
        for (const chunk of await chunks(now)) flight.add(chunk);
        flight.race = now;
      } else {
        if (flight) live = []; // these belong to the try before
        flight = await show(now, live);
      }
      const next = await call<TrackPage>(`/api/courses/${on.id}`);
      if (gone) return;
      setPage(next);
      if (now.status === "done") cancel.current();
    };
    socket.on("connect", () => { setProblem(""); socket.emit("watch", race.id); refresh().catch(failed); });
    socket.on("telemetry", (chunk: Chunk) => { live.push(chunk); flight?.add(chunk); });
    socket.on("status", () => { refresh().catch(failed); });
    socket.on("connect_error", () => setProblem("The live connection was lost. Trying again."));
  };
  useEffect(() => () => cancel.current(), []);

  const fly = async () => {
    if (!page) return;
    setSending(true);
    setProblem("");
    try {
      const race = await call<Race>(`/api/courses/${page.id}/races`, { callsign: callsign.trim(), push });
      const next = { ...page, races: [race, ...page.races] };
      setPage(next);
      await watch(race, next);
    } catch (error) {
      failed(error);
    } finally {
      setSending(false);
    }
  };

  const ranked = page?.leaderboard ?? [];
  const others = page?.races.filter((r) => !ranked.some((best) => best.id === r.id)) ?? [];
  const current = page?.races.find((r) => r.id === watched) ?? ranked.find((r) => r.id === watched);
  const waiting = current && current.status !== "done" && !reading?.end;
  const score = reading?.score;
  const total = page ? page.course.gates.length * page.course.laps + 1 : 0;

  return (
    <>
      <canvas ref={canvas} className={`world transition-opacity duration-1000 ${page ? "cursor-grab active:cursor-grabbing" : "opacity-45"}`} aria-label={page ? `The course ${page.course.name}. Drag to look around` : undefined} role="img" />
      <header className="bar solid">
        <Link className="name under" href="/">SimForge</Link>
        {online && page && <Link className="under" href="/forge">New race</Link>}
        <a className="under" href={REPO}>GitHub</a>
      </header>

      {!page && (
        <main className="relative mx-auto min-h-svh max-w-[1100px] px-edge pt-[16vh] pb-20">
          {online === null && !problem && <p className="text-soft">Looking for the simulator</p>}
          {online && !id && (building !== null ? (
            <div role="status">
              <b className="figure block text-[clamp(72px,13vw,220px)]">{waited}</b>
              <p className="mt-4 max-w-[32em] text-soft">seconds. {described ? "The model is reading the description and filling in the settings. Then the" : "The"} gates are laid out and the racing line is worked out.</p>
            </div>
          ) : (
            <>
              <Ask busy={false} onAsk={(brief, image) => create({ brief, image })} onProblem={setProblem} />
              <button className="under mt-6" onClick={() => create({ spec: BY_HAND })}>Start from settings, without a description</button>
              {recent.length > 0 && (
                <section className="mt-20">
                  <h2 className="mb-5 text-3xl">Earlier courses</h2>
                  <ul>
                    {recent.map((track) => (
                      <li key={track.id} className="border-t border-line">
                        <Link className="group flex justify-between gap-6 py-3" href={`/forge?course=${track.id}`}>
                          <span className="transition-transform duration-500 ease-out group-hover:translate-x-2">{track.course.name}</span>
                          <span className="text-right text-soft">{track.course.gates.length} gates, {track.course.laps === 1 ? "1 lap" : `${track.course.laps} laps`}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          ))}
          {problem && <p role="alert" className="mt-8 max-w-[36em] text-ember">{problem}</p>}
          {problem && id && <Link className="under mt-4 inline-block" href="/forge">Make a new race</Link>}
        </main>
      )}

      {page && (
        <main className="pointer-events-none relative max-[1000px]:flex max-[1000px]:flex-col max-[1000px]:pt-[62svh]">
          <section className="panel left-0 max-[1000px]:order-2">
            <h1 className="text-[clamp(30px,2.6vw,46px)]">{page.course.name}</h1>
            {page.brief && !editing && <p className="mt-4 text-soft">{page.brief}</p>}
            {editing ? (
              <div className="mt-6"><Settings key={page.id} spec={page.spec} busy={building !== null} onBuild={(spec) => create({ spec })} /></div>
            ) : (
              <dl className="rows mt-6">{rows(page).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
            )}
            {online && (
              <button className="under mt-4" onClick={() => setEditing(!editing)}>{editing ? "Close the settings" : "Change the course"}</button>
            )}
          </section>

          <section className="panel right-0">
            {online ? (
              <form onSubmit={(e) => { e.preventDefault(); fly(); }}>
                <Row name="Thrust the plan may use" value={`${push.toFixed(1)} g`}>
                  <Range label="Thrust in g" value={push} min={1.6} max={7} step={0.1} onChange={setPush} />
                  <p className="text-sm text-soft">{push > GIVES ? `More than the ${GIVES} g the motors can give. It may not make it.` : push < 1.8 ? "Careful and slow." : push > CLEARED ? `Courses are only cleared up to ${CLEARED} g. The line may clip a gate.` : "Quick, with some left over for the wind."}</p>
                </Row>
                <Row name="Pilot">
                  <input aria-label="Pilot" className="w-full bg-transparent py-1 text-lg outline-none placeholder:text-soft" placeholder="Your callsign" required maxLength={16} pattern=".*\S.*"
                    value={callsign} onChange={(e) => setCallsign(e.target.value)} />
                </Row>
                <button className="press w-full" disabled={sending} {...fill}>Fly it</button>
              </form>
            ) : (
              <p className="text-soft">This is a recorded race, because no simulator is connected. To describe your own and fly it, <a className="text-ink underline underline-offset-4" href={`${REPO}#get-started`}>run SimForge on your computer</a>.</p>
            )}
            <h2 className="mt-8 mb-2 text-xl">Best laps</h2>
            {!ranked.length && !others.length && <p className="text-soft">Nobody has flown this course yet.</p>}
            <ol className="rows">
              {[...ranked, ...others].map((race) => (
                <li key={race.id} className="!p-0">
                  <button className="group flex w-full justify-between gap-4 py-2.5 text-left" aria-pressed={race.id === watched} onClick={() => watch(race, page)}>
                    <span className={race.id === watched ? "" : "text-soft transition-colors group-hover:text-ink"}>{race.callsign} <span className="opacity-60">{race.push} g</span></span>
                    <span className={race.best_lap ? "tabular-nums" : "text-right text-soft"}>{standing(race)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>

          <section className="deck" aria-label="Flight">
            {(problem || blind) && <p role="alert" className="mb-3 text-center text-ember">{problem || "This browser cannot show 3D pictures, so the course cannot be drawn."}</p>}
            {building !== null && <p role="status" className="mb-3 text-center">Laying out the gates, {waited} s</p>}
            {waiting && <p role="status" className="mb-3 text-center">{current.status === "queued" ? "Waiting for a simulator" : "Working out the racing line"}</p>}
            {reading && score && reading.end > 0 && (
              <>
                <div className="mb-3 flex justify-between gap-4 tabular-nums max-sm:text-sm">
                  <span className="w-28">{reading.speed.toFixed(0)} km/h</span>
                  <span className="w-20 max-sm:hidden">{reading.height.toFixed(1)} m up</span>
                  <span className="w-28 max-sm:hidden">{reading.wind.toFixed(0)} kt wind</span>
                  <span className="w-32">Gate {score.passed} of {total}</span>
                  <span className="w-40 text-right">{score.result ? (score.result.outcome === "finished" ? `Best ${seconds(Math.min(...score.laps))}` : score.result.reason) : score.passed ? `Lap ${score.lap}, ${seconds(score.clock)}` : "Launch"}</span>
                </div>
                <div className="flex items-center gap-4">
                  <button className="under w-12 text-left" onClick={() => viewer.current?.play(!reading.playing)}>{reading.playing ? "Pause" : "Play"}</button>
                  <div className="flex-1"><Range label="Time" value={reading.t} min={0} max={reading.end} step={0.01} onChange={(t) => viewer.current?.seek(t)} /></div>
                </div>
              </>
            )}
            {watched && (
              <div className="mt-2 flex justify-center">
                <Choice label="Camera" value={view} options={["orbit", "chase", "onboard"]} names={VIEWS} onChange={(next) => { setView(next); if (viewer.current) viewer.current.view = next; }} />
              </div>
            )}
          </section>
        </main>
      )}
    </>
  );
}
