import type { Report, Space } from "@manja/core";
import { type GeoJSONSource, Map as MapLibreMap, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ago, collection, colour, hitsGeoJSON, istTime, REASON_WORDS, watchMap } from "./App.tsx";
import { ApiError, type CrewStretch, clearReport, crewSignIn, getCrewList } from "./api.ts";
import { shrinkPhoto, uploadPhoto } from "./photo.ts";
import { statusWords } from "./ReportView.tsx";

setWorkerUrl(workerUrl);

const NAGPUR: [number, number] = [79.0882, 21.1458];
const POLL_MS = 4000;
const KEY = "manja-crew";
const space: Space = new URLSearchParams(location.search).get("space") === "demo" ? "demo" : "live";

interface Session {
  token: string;
  expiresAt: string;
}

/** The token lives only in this tab (sessionStorage) and is dropped once expired. */
function savedSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Session | null;
    return s && Date.parse(s.expiresAt) > Date.now() ? s : null;
  } catch {
    return null;
  }
}

const pinsGeoJSON = (reports: Report[]) =>
  collection(
    reports.map((r) => ({
      type: "Feature" as const,
      properties: { photo: r.type === "photo" },
      geometry: { type: "Point" as const, coordinates: [r.lon, r.lat] },
    })),
  );

/** Crew screen at #/crew: sign in, ranked stretches, "Mark cleared". */
export function Crew() {
  const [session, setSession] = useState(savedSession);
  const signOut = useCallback(() => {
    sessionStorage.removeItem(KEY);
    setSession(null);
  }, []);
  if (!session)
    return (
      <SignIn
        onDone={(s) => {
          sessionStorage.setItem(KEY, JSON.stringify(s));
          setSession(s);
        }}
      />
    );
  return <CrewList token={session.token} signOut={signOut} />;
}

function SignIn({ onDone }: { onDone: (s: Session) => void }) {
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await crewSignIn(passcode));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="crew-sign-in">
      <h1 className="title">Crew sign-in</h1>
      <form onSubmit={submit}>
        <label>
          Passcode
          <input
            type="password"
            autoComplete="current-password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            required
          />
        </label>
        {error && <p className="message">{error}</p>}
        {!passcode && <p className="muted">Type the passcode to sign in.</p>}
        <button type="submit" disabled={busy || !passcode}>
          {busy ? "Signing in" : "Sign in"}
        </button>
      </form>
      <p>
        <a href="#/">Back to the rider map</a>
      </p>
    </main>
  );
}

function CrewList({ token, signOut }: { token: string; signOut: () => void }) {
  const [data, setData] = useState<{ serverTime: string; stretches: CrewStretch[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await getCrewList(space, token));
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) signOut();
      else setError("Could not load the list. Retrying.");
    }
  }, [token, signOut]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  // Map beside the list on wide screens (hidden by CSS on phones).
  useEffect(() => {
    if (!mapEl.current) return;
    const map = new MapLibreMap({
      container: mapEl.current,
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: NAGPUR,
      zoom: 12,
    });
    watchMap(map, () => setMapReady(true));
    map.on("load", () => {
      map.addSource("hits", { type: "geojson", data: collection([]) });
      map.addSource("pins", { type: "geojson", data: collection([]) });
      map.addLayer({
        id: "hits-casing",
        type: "line",
        source: "hits",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": colour("--ink"), "line-width": 9 },
      });
      map.addLayer({
        id: "hits",
        type: "line",
        source: "hits",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": colour("--string"), "line-width": 4 },
      });
      map.addLayer({
        id: "pins",
        type: "circle",
        source: "pins",
        paint: {
          "circle-radius": 8,
          "circle-color": ["case", ["get", "photo"], colour("--seen"), colour("--string")],
          "circle-stroke-color": colour("--ink"),
          "circle-stroke-width": 2,
        },
      });
    });
    mapRef.current = map;
    return () => map.remove();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !data) return;
    const draw = () => {
      (map.getSource("hits") as GeoJSONSource | undefined)?.setData(hitsGeoJSON(data.stretches));
      (map.getSource("pins") as GeoJSONSource | undefined)?.setData(
        pinsGeoJSON(data.stretches.flatMap((s) => s.reports)),
      );
    };
    if (map.isStyleLoaded()) draw();
    else map.once("load", draw);
  }, [data]);

  function select(s: CrewStretch) {
    setSelected(s.id);
    const first = s.reports[0];
    if (first) mapRef.current?.flyTo({ center: [first.lon, first.lat], zoom: 15 });
  }

  return (
    <div className="crew">
      <header className="top">
        <h1 className="title">Crew list</h1>
        {space === "demo" && <span className="tag">Test posts</span>}
        <button type="button" className="link" onClick={signOut}>
          Sign out
        </button>
      </header>
      <section className="list" aria-label="Stretches to check, most urgent first">
        {message && <p className="message">{message}</p>}
        {error && <p className="status offline">{error}</p>}
        {!data && !error && <p className="status">Loading list</p>}
        {data?.stretches.length === 0 && (
          <p className="status">No reports yet. This does not mean the roads have no string.</p>
        )}
        <ol>
          {data?.stretches.map((s) => (
            <li key={s.id} className={`row crew-row ${s.reason}${selected === s.id ? " selected" : ""}`}>
              <span className="rank">{s.rank}</span>
              <div className="crew-body">
                <button type="button" className="row-button" onClick={() => select(s)}>
                  <div className="name">{s.name}</div>
                  <div>{REASON_WORDS[s.reason]}</div>
                  <div className="muted">
                    {s.reports.length} {s.reports.length === 1 ? "report" : "reports"}, first{" "}
                    {ago(s.firstReportAt, data.serverTime)}
                  </div>
                </button>
                <ul>
                  {s.reports.map((r) => (
                    <CrewReport
                      key={r.id}
                      report={r}
                      serverTime={data.serverTime}
                      token={token}
                      onCleared={() => {
                        setMessage("Cleared. It leaves the rider map within seconds.");
                        void refresh();
                      }}
                      onSignOut={signOut}
                    />
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <div className="map-wrap">
        <div ref={mapEl} className="map" />
        {!mapReady && <p className="map-note">Loading map</p>}
      </div>
    </div>
  );
}

type AfterPhoto =
  | { state: "empty" }
  | { state: "uploading"; preview: string; percent: number }
  | { state: "ready"; preview: string; key: string }
  | { state: "failed"; preview: string };

function CrewReport(props: {
  report: Report;
  serverTime: string;
  token: string;
  onCleared: () => void;
  onSignOut: () => void;
}) {
  const { report: r, serverTime, token } = props;
  const [after, setAfter] = useState<AfterPhoto>({ state: "empty" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    const blob = await shrinkPhoto(file);
    const preview = URL.createObjectURL(blob);
    setAfter({ state: "uploading", preview, percent: 0 });
    try {
      const key = await uploadPhoto(
        space,
        blob,
        (percent) => setAfter({ state: "uploading", preview, percent }),
        token,
      );
      setAfter({ state: "ready", preview, key });
    } catch {
      setAfter({ state: "failed", preview });
    }
  }

  async function clear() {
    setBusy(true);
    setError(null);
    try {
      await clearReport(r.id, token, after.state === "ready" ? after.key : undefined);
      props.onCleared();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) props.onSignOut();
      else if (e instanceof ApiError && e.status === 409) props.onCleared();
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="crew-report">
      {r.photoUrl && <img className="preview" src={r.photoUrl} alt="String on the road, posted by a rider" />}
      <div>
        <div>
          {r.type === "photo" ? "Photo" : "Kite cut"}: {statusWords(r)}
          {r.space === "demo" && <span className="tag">Test post</span>}
        </div>
        <div className="muted">
          {istTime.format(new Date(r.createdAt))} IST, {ago(r.createdAt, serverTime)}
        </div>
        <div className="picker">
          {after.state !== "empty" && <img className="preview" src={after.preview} alt="The spot after clearing" />}
          <label className="pick">
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void pick(e.target.files?.[0])}
            />
            {after.state === "empty" ? "Add after photo (optional)" : "Change after photo"}
          </label>
          {after.state === "uploading" && (
            <>
              <progress max={100} value={after.percent} aria-hidden="true" />
              <p className="muted">Uploading {after.percent}%. Mark cleared works once it is done.</p>
            </>
          )}
          {after.state === "failed" && <p className="message">Upload failed. Pick the photo again.</p>}
        </div>
        {error && <p className="message">{error}</p>}
        <button type="button" onClick={clear} disabled={busy || after.state === "uploading"}>
          {busy ? "Clearing" : "Mark cleared"}
        </button>
      </div>
    </li>
  );
}
