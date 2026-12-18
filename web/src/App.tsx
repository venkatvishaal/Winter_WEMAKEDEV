import type { Height, NearRoad, Reason, Report, Space, Strip, Wind } from "@manja/core";
import { type GeoJSONSource, Map as MapLibreMap, type StyleSpecification, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Device, getMap, getRoadsNear, type MapReply, type MapStretch, postCut, postPhoto } from "./api.ts";
import { shrinkPhoto, uploadPhoto } from "./photo.ts";
import { ReportView, statusWords } from "./ReportView.tsx";

setWorkerUrl(workerUrl);

const NAGPUR: [number, number] = [79.0882, 21.1458];
const POLL_MS = 4000;
const LOCATION_NEEDED = "Turn on location to post. The pin must be within 1 km of your phone.";
const space: Space = new URLSearchParams(location.search).get("space") === "demo" ? "demo" : "live";

export const istTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
});

export function ago(iso: string, now: string): string {
  const min = Math.max(0, Math.round((Date.parse(now) - Date.parse(iso)) / 60000));
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`;
}

export const REASON_WORDS: Record<Reason, string> = {
  confirmed_photo: "Photo confirmed",
  new_photo: "Photo posted, not confirmed yet",
  wind_strip: "String may have fallen here",
  unchecked: "Not checked lately",
  gone: "Reported gone",
  hidden: "Flagged",
};
const HEIGHTS: { value: Height; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
const WIND_UNKNOWN = "Wind unknown. Showing the area around the pin.";
const SWEEP_MS = 600;
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

function windText(w: Wind | null): string {
  if (!w || w.source === "none") return "Wind unknown";
  return `Wind ${w.speedMs.toFixed(1)} m/s from ${COMPASS[Math.round(w.fromDeg / 45) % 8]}, ${istTime.format(new Date(w.at))} IST`;
}

/** A colour from tokens.css, because MapLibre paint needs a literal value. */
export const colour = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Plain ground when OpenFreeMap fails, so our own lines, strips and pins still draw (ARCHITECTURE "When something fails").
const plainStyle = (): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [{ id: "ground", type: "background", paint: { "background-color": colour("--ground") } }],
});

/** Swaps to the plain style if the base style never arrives, and calls `onReady` once the map has loaded. */
export function watchMap(map: MapLibreMap, onReady: () => void) {
  let styleArrived = false;
  map.once("styledata", () => {
    styleArrived = true;
  });
  map.on("error", () => {
    if (styleArrived) return; // a failed tile later on leaves our layers drawn
    styleArrived = true;
    map.setStyle(plainStyle());
  });
  map.once("load", onReady);
}

export const collection = <T,>(features: T[]) => ({ type: "FeatureCollection" as const, features });

function stripsGeoJSON(reports: Report[]) {
  return collection(
    reports.flatMap((r) =>
      r.strip
        ? [
            {
              type: "Feature" as const,
              properties: { id: r.id, faded: r.status === "unchecked" },
              geometry: r.strip.polygon,
            },
          ]
        : [],
    ),
  );
}

export function hitsGeoJSON(stretches: MapStretch[]) {
  return collection(stretches.map((s) => ({ type: "Feature" as const, properties: { id: s.id }, geometry: s.lines })));
}

/** Fine diagonal kite-yellow threads on a transparent background, used as the strip fill. */
function threadPattern(): ImageData {
  const size = 12;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  g.strokeStyle = colour("--string");
  g.lineWidth = 2;
  for (const o of [-size, 0, size]) {
    g.beginPath();
    g.moveTo(o, size);
    g.lineTo(o + size, 0);
    g.stroke();
  }
  return g.getImageData(0, 0, size, size);
}

const STRIP_LAYERS = ["strips-fill", "strips-edge"];

/** The strip grows out from the pin once, in the wind direction. The finished strip is already drawn, so reduced motion just skips this. */
function sweep(map: MapLibreMap, strip: Strip, pin: [number, number], id: string) {
  const src = map.getSource("sweep") as GeoJSONSource | undefined;
  if (!src || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const l of STRIP_LAYERS) map.setFilter(l, ["!=", ["get", "id"], id]); // hide the finished strip while it grows
  const start = performance.now();
  const frame = (t: number) => {
    const k = Math.min(1, (t - start) / SWEEP_MS);
    const ring = (strip.polygon.coordinates[0] ?? []).map(([x, y]) => [
      pin[0] + k * (x - pin[0]),
      pin[1] + k * (y - pin[1]),
    ]);
    src.setData(
      collection(
        k < 1
          ? [{ type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [ring] } }]
          : [],
      ),
    );
    if (k < 1) requestAnimationFrame(frame);
    else for (const l of STRIP_LAYERS) map.setFilter(l, null);
  };
  requestAnimationFrame(frame);
}

function pinsGeoJSON(reports: Report[]) {
  return {
    type: "FeatureCollection" as const,
    features: reports.map((r) => ({
      type: "Feature" as const,
      properties: { id: r.id, photo: r.type === "photo", faded: r.status === "unchecked" },
      geometry: { type: "Point" as const, coordinates: [r.lon, r.lat] },
    })),
  };
}

type Mode = { kind: "idle" } | { kind: "placing" } | { kind: "posting" };
type What = "cut" | "photo";
type Level = "flyover" | "below";
/** Photo picker states (docs/DESIGN.md): empty, preview while uploading with percent, ready, failed with "Try again". */
type Pic =
  | { state: "empty" }
  | { state: "uploading"; preview: string; blob: Blob; percent: number }
  | { state: "ready"; preview: string; blob: Blob; key: string }
  | { state: "failed"; preview: string; blob: Blob };
const PHOTO_SAFETY =
  "Park somewhere safe first. Do not touch the string. Keep faces and number plates out of the photo.";

export function App() {
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const locating = useRef<Promise<Device>>(Promise.resolve(undefined));
  const [data, setData] = useState<MapReply | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [lastOk, setLastOk] = useState<Date | null>(null);
  const [offline, setOffline] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [message, setMessage] = useState<string | null>(null);
  const [height, setHeight] = useState<Height>("medium");
  const [nearRoads, setNearRoads] = useState<NearRoad[] | null>(null);
  const [roadId, setRoadId] = useState<string>("");
  const [what, setWhat] = useState<What>("cut");
  const [level, setLevel] = useState<Level | null>(null);
  const [pic, setPic] = useState<Pic>({ state: "empty" });
  const [selected, setSelected] = useState<string | null>(null);
  const [stretchSel, setStretchSel] = useState<string | null>(null);
  // Reports that turned confirmed on the last refresh get a short highlight (DESIGN "Motion").
  const lastStatus = useRef(new Map<string, string>());
  const [justConfirmed, setJustConfirmed] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!data) return;
    const was = lastStatus.current;
    setJustConfirmed(
      new Set(
        data.reports
          .filter((r) => r.status === "confirmed" && was.has(r.id) && was.get(r.id) !== "confirmed")
          .map((r) => r.id),
      ),
    );
    lastStatus.current = new Map(data.reports.map((r) => [r.id, r.status]));
  }, [data]);

  function showStretch(s: MapStretch) {
    setStretchSel(s.id);
    const pts = s.lines.coordinates.flat();
    if (!pts.length) return;
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    mapRef.current?.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], {
      padding: 60,
      maxZoom: 17,
    });
  }

  const refresh = useCallback(async () => {
    try {
      const reply = await getMap(space);
      setData(reply);
      setLastOk(new Date());
      setOffline(false);
    } catch {
      setOffline(true); // keep the last map on screen
    }
  }, []);

  // Map setup, once.
  useEffect(() => {
    if (!mapEl.current) return;
    const map = new MapLibreMap({
      container: mapEl.current,
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: NAGPUR,
      zoom: 13,
    });
    watchMap(map, () => setMapReady(true));
    map.on("load", () => {
      map.addImage("thread", threadPattern());
      for (const id of ["strips", "sweep", "hits"]) map.addSource(id, { type: "geojson", data: collection([]) });
      map.addLayer({
        id: "strips-fill",
        type: "fill",
        source: "strips",
        paint: { "fill-pattern": "thread", "fill-opacity": ["case", ["get", "faded"], 0.45, 1] },
      });
      map.addLayer({
        id: "strips-edge",
        type: "line",
        source: "strips",
        paint: { "line-color": colour("--ink"), "line-width": 2, "line-opacity": ["case", ["get", "faded"], 0.45, 1] },
      });
      map.addLayer({ id: "sweep-fill", type: "fill", source: "sweep", paint: { "fill-pattern": "thread" } });
      map.addLayer({
        id: "sweep-edge",
        type: "line",
        source: "sweep",
        paint: { "line-color": colour("--ink"), "line-width": 2 },
      });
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
      map.addSource("pins", { type: "geojson", data: pinsGeoJSON([]) });
      map.addLayer({
        id: "pins",
        type: "circle",
        source: "pins",
        paint: {
          "circle-radius": ["case", ["get", "photo"], 11, 9],
          // Magenta means seen by people, yellow means estimated.
          "circle-color": ["case", ["get", "photo"], colour("--seen"), colour("--string")],
          "circle-stroke-color": ["case", ["get", "photo"], colour("--on-colour"), colour("--ink")],
          "circle-stroke-width": 3,
          "circle-opacity": ["case", ["get", "faded"], 0.45, 1],
          "circle-stroke-opacity": ["case", ["get", "faded"], 0.45, 1],
        },
      });
      map.on("click", "pins", (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === "string") setSelected(id);
      });
      map.on("mouseenter", "pins", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "pins", () => {
        map.getCanvas().style.cursor = "";
      });
      void refresh();
    });
    mapRef.current = map;
    return () => map.remove();
  }, [refresh]);

  // Poll every 4 seconds, only while the tab is visible.
  useEffect(() => {
    let timer: number | undefined;
    const start = () => {
      clearInterval(timer);
      if (document.visibilityState === "visible") {
        void refresh();
        timer = window.setInterval(refresh, POLL_MS);
      }
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", start);
    };
  }, [refresh]);

  // Draw pins when data changes.
  useEffect(() => {
    const src = mapRef.current?.getSource("pins") as GeoJSONSource | undefined;
    src?.setData(pinsGeoJSON(data?.reports ?? []));
    const map = mapRef.current;
    (map?.getSource("strips") as GeoJSONSource | undefined)?.setData(stripsGeoJSON(data?.reports ?? []));
    (map?.getSource("hits") as GeoJSONSource | undefined)?.setData(hitsGeoJSON(data?.stretches ?? []));
  }, [data]);

  // While placing a kite cut, list the named roads near the centre pin, refreshed when the map stops moving.
  const placing = mode.kind !== "idle" && what === "cut";
  useEffect(() => {
    const map = mapRef.current;
    if (!placing || !map) return;
    let timer: number | undefined;
    let current = true;
    const load = () => {
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const c = map.getCenter();
        try {
          const { roads } = await getRoadsNear(c.lat, c.lng);
          if (!current) return;
          setNearRoads(roads);
          setRoadId((id) => (roads.some((r) => r.id === id) ? id : ""));
        } catch {
          if (current) setNearRoads([]);
        }
      }, 300);
    };
    load();
    map.on("moveend", load);
    return () => {
      current = false;
      clearTimeout(timer);
      map.off("moveend", load);
    };
  }, [placing]);

  // Resolves with the phone's location, or undefined if it is off or slow. Never rejects.
  function locate(flyTo: boolean): Promise<Device> {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(undefined);
      navigator.geolocation.getCurrentPosition(
        (p) => {
          if (flyTo && space === "live")
            mapRef.current?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 16 });
          resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy });
        },
        () => {
          if (space === "live") setMessage(LOCATION_NEEDED);
          resolve(undefined);
        },
        { enableHighAccuracy: true, timeout: 8000 },
      );
    });
  }

  function startPlacing(next: What) {
    setWhat(next);
    setLevel(null);
    setPic({ state: "empty" });
    setSelected(null);
    setMessage(null);
    setNearRoads(null);
    setRoadId("");
    setMode({ kind: "placing" });
    mapRef.current?.getCanvas().focus(); // keyboard users move the map under the pin with the arrow keys
    locating.current = locate(true);
  }

  async function upload(blob: Blob, preview: string) {
    setPic({ state: "uploading", preview, blob, percent: 0 });
    try {
      const key = await uploadPhoto(space, blob, (percent) => setPic({ state: "uploading", preview, blob, percent }));
      setPic({ state: "ready", preview, blob, key });
    } catch {
      setPic({ state: "failed", preview, blob });
    }
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    if (pic.state !== "empty") URL.revokeObjectURL(pic.preview);
    try {
      const blob = await shrinkPhoto(file);
      await upload(blob, URL.createObjectURL(blob));
    } catch {
      setPic({ state: "empty" });
      setMessage("Could not read this photo. Try another one.");
    }
  }

  async function post() {
    const map = mapRef.current;
    if (!map) return;
    const c = map.getCenter();
    setMode({ kind: "posting" });
    // Live posts need the phone's location (the API refuses them without it), so wait for it and ask again once.
    let device = await locating.current;
    if (space === "live" && !device) device = await locate(false);
    if (space === "live" && !device) {
      setMessage(LOCATION_NEEDED);
      setMode({ kind: "placing" });
      return;
    }
    if (what === "photo") {
      if (pic.state !== "ready" || !level) return setMode({ kind: "placing" });
      try {
        await postPhoto({ space, lat: c.lat, lon: c.lng, level, photoKey: pic.key, device });
        URL.revokeObjectURL(pic.preview);
        setPic({ state: "empty" });
        setMessage("Photo posted");
        setMode({ kind: "idle" });
        await refresh();
      } catch (e) {
        setMessage((e as Error).message);
        setMode({ kind: "placing" });
      }
      return;
    }
    try {
      const { report } = await postCut({ space, lat: c.lat, lon: c.lng, height, device, roadId: roadId || undefined });
      if (report.strip) {
        const ring = report.strip.polygon.coordinates[0] ?? [];
        const lons = ring.map((p) => p[0]);
        const lats = ring.map((p) => p[1]);
        map.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], {
          padding: 60,
          maxZoom: 17,
        });
        (map.getSource("strips") as GeoJSONSource | undefined)?.setData(
          stripsGeoJSON([...(data?.reports ?? []), report]),
        );
        sweep(map, report.strip, [report.lon, report.lat], report.id);
      }
      setMessage(report.wind?.source === "none" ? `Kite cut posted. ${WIND_UNKNOWN}` : "Kite cut posted");
      setMode({ kind: "idle" });
      await refresh();
    } catch (e) {
      setMessage((e as Error).message);
      setMode({ kind: "placing" });
    }
  }

  const reports = [...(data?.reports ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const chosen = reports.find((r) => r.id === selected);
  const photoBlocker =
    pic.state === "empty"
      ? "Take or choose a photo first."
      : pic.state === "uploading"
        ? `Uploading photo, ${pic.percent}%`
        : pic.state === "failed"
          ? null
          : !level
            ? "Choose flyover or road below."
            : null;

  return (
    <div className={mode.kind === "idle" ? "app" : "app placing"}>
      <header className="top">
        <h1 className="title">Nagpur</h1>
        {space === "demo" && <span className="tag">Test post</span>}
        <span className="wind">{data ? windText(data.windStatus) : ""}</span>
      </header>

      <div className="map-wrap">
        <div ref={mapEl} className="map" />
        {!mapReady && <p className="map-note">Loading map</p>}
        {mode.kind !== "idle" && <div className="centre-pin" aria-hidden="true" />}
      </div>

      <section className="list" aria-live="polite" inert={mode.kind !== "idle"}>
        {offline && lastOk && <p className="status offline">Last updated at {istTime.format(lastOk)}. Trying again.</p>}
        {!data && !offline && <p className="status">Loading reports</p>}
        {!data && offline && <p className="status offline">Could not load reports. Trying again.</p>}
        {data && reports.length === 0 && (
          <p className="status">No reports yet. This does not mean the road has no string.</p>
        )}
        {data && data.stretches.length > 0 && (
          <>
            <h2 className="heading">
              {data.stretches.length} {data.stretches.length === 1 ? "stretch" : "stretches"} to avoid
            </h2>
            <ul>
              {data.stretches.map((s) => (
                <li key={s.id} className={`row ${s.reason}${stretchSel === s.id ? " selected" : ""}`}>
                  <span className="bar" />
                  <button
                    type="button"
                    className="row-button"
                    aria-pressed={stretchSel === s.id}
                    onClick={() => showStretch(s)}
                  >
                    <div className="name">{s.name}</div>
                    <div>{REASON_WORDS[s.reason]}</div>
                    <div className="muted">{ago(s.newestAt, data.serverTime)}</div>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {reports.length > 0 && <h2 className="heading">Reports</h2>}
        <ul>
          {reports.map((r) => (
            <li
              key={r.id}
              className={`row report ${r.type} ${r.status}${justConfirmed.has(r.id) ? " just-confirmed" : ""}`}
            >
              <span className="bar" />
              <button type="button" className="row-button" onClick={() => setSelected(r.id)}>
                <div>
                  {r.type === "photo" ? `Photo of string, ${statusWords(r).toLowerCase()}` : "Kite cut"}
                  {r.type === "cut" &&
                    r.roadId &&
                    ` on ${data?.stretches.find((s) => s.id === r.roadId)?.name ?? "a picked road"}`}
                  {r.mine ? " (yours)" : ""}
                  {r.wind?.source === "none" && <span className="muted"> · Wind unknown</span>}
                  {r.space === "demo" && <span className="tag">Test post</span>}
                </div>
                <div className="muted">
                  {istTime.format(new Date(r.createdAt))} IST, {ago(r.createdAt, data?.serverTime ?? r.createdAt)}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <footer className="actions">
        {message && <p className="message">{message}</p>}
        {mode.kind === "idle" && chosen && data ? (
          <ReportView
            report={chosen}
            serverTime={data.serverTime}
            ago={ago}
            locate={() => locate(false)}
            onDone={(m) => {
              setMessage(m);
              void refresh();
            }}
            onClose={() => setSelected(null)}
          />
        ) : mode.kind === "idle" ? (
          <div className="pair">
            <button type="button" onClick={() => startPlacing("cut")}>
              Kite cut here
            </button>
            <button type="button" onClick={() => startPlacing("photo")}>
              String seen here
            </button>
          </div>
        ) : what === "photo" ? (
          <>
            <p className="help">Move the map so the pin is on the string. {PHOTO_SAFETY}</p>
            <div className="picker">
              {pic.state !== "empty" && <img className="preview" src={pic.preview} alt="Your photo, before posting" />}
              <label className="pick">
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => void pickPhoto(e.target.files?.[0])}
                />
                {pic.state === "empty" ? "Take or choose a photo" : "Change photo"}
              </label>
              {pic.state === "uploading" && (
                <>
                  <progress max={100} value={pic.percent} aria-hidden="true" />
                  <p className="muted">Uploading {pic.percent}%</p>
                </>
              )}
              {pic.state === "failed" && (
                <div>
                  <p className="message">Upload failed. Check your connection.</p>
                  <button type="button" className="secondary" onClick={() => void upload(pic.blob, pic.preview)}>
                    Try again
                  </button>
                </div>
              )}
            </div>
            <fieldset className="heights">
              <legend>Where is the string?</legend>
              {(["flyover", "below"] as const).map((l) => (
                <label key={l}>
                  <input type="radio" name="level" value={l} checked={level === l} onChange={() => setLevel(l)} />
                  {l === "flyover" ? "On the flyover" : "On the road below"}
                </label>
              ))}
            </fieldset>
            {photoBlocker && <p className="muted">{photoBlocker}</p>}
            <div className="pair">
              <button type="button" className="secondary" onClick={() => setMode({ kind: "idle" })}>
                Cancel
              </button>
              <button
                type="button"
                onClick={post}
                disabled={mode.kind === "posting" || pic.state !== "ready" || !level}
              >
                {mode.kind === "posting" ? "Posting" : "Post photo"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="help">
              Move the map so the pin is where the kite was cut. Park somewhere safe first. Do not touch the string.
            </p>
            <fieldset className="roads">
              <legend>Which road is the pin on?</legend>
              {nearRoads === null && <p className="muted">Finding roads near the pin</p>}
              {nearRoads?.length === 0 && <p className="muted">No named road near the pin.</p>}
              {nearRoads && nearRoads.length > 0 && (
                <>
                  {nearRoads.map((r) => (
                    <label key={r.id}>
                      <input
                        type="radio"
                        name="road"
                        value={r.id}
                        checked={roadId === r.id}
                        onChange={() => setRoadId(r.id)}
                      />
                      {r.name} <span className="muted">{r.distanceM} m</span>
                    </label>
                  ))}
                  <label>
                    <input type="radio" name="road" value="" checked={roadId === ""} onChange={() => setRoadId("")} />
                    Not sure
                  </label>
                </>
              )}
            </fieldset>
            <fieldset className="heights">
              <legend>How high was the kite?</legend>
              {HEIGHTS.map((h) => (
                <label key={h.value}>
                  <input
                    type="radio"
                    name="height"
                    value={h.value}
                    checked={height === h.value}
                    onChange={() => setHeight(h.value)}
                  />
                  {h.label}
                </label>
              ))}
            </fieldset>
            <div className="pair">
              <button type="button" className="secondary" onClick={() => setMode({ kind: "idle" })}>
                Cancel
              </button>
              <button type="button" onClick={post} disabled={mode.kind === "posting"}>
                {mode.kind === "posting" ? "Posting" : "Post kite cut"}
              </button>
            </div>
          </>
        )}
      </footer>
    </div>
  );
}
