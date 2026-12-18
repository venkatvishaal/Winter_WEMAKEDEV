import type { Report, Space } from "@manja/core";
import { type GeoJSONSource, Map as MapLibreMap, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useCallback, useEffect, useRef, useState } from "react";
import { type CutInput, getMap, type MapReply, postCut } from "./api.ts";

setWorkerUrl(workerUrl);

const NAGPUR: [number, number] = [79.0882, 21.1458];
const POLL_MS = 4000;
const space: Space = new URLSearchParams(location.search).get("space") === "demo" ? "demo" : "live";

const istTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

function ago(iso: string, now: string): string {
  const min = Math.max(0, Math.round((Date.parse(now) - Date.parse(iso)) / 60000));
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`;
}

function pinsGeoJSON(reports: Report[]) {
  return {
    type: "FeatureCollection" as const,
    features: reports.map((r) => ({
      type: "Feature" as const,
      properties: { id: r.id },
      geometry: { type: "Point" as const, coordinates: [r.lon, r.lat] },
    })),
  };
}

type Mode = { kind: "idle" } | { kind: "placing" } | { kind: "posting" };

export function App() {
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const deviceLoc = useRef<CutInput["device"]>(undefined);
  const [data, setData] = useState<MapReply | null>(null);
  const [lastOk, setLastOk] = useState<Date | null>(null);
  const [offline, setOffline] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [message, setMessage] = useState<string | null>(null);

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
    map.on("load", () => {
      map.addSource("pins", { type: "geojson", data: pinsGeoJSON([]) });
      map.addLayer({
        id: "pins",
        type: "circle",
        source: "pins",
        paint: {
          "circle-radius": 9,
          "circle-color": "#FFB000",
          "circle-stroke-color": "#10233F",
          "circle-stroke-width": 3,
        },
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
  }, [data]);

  function startPlacing() {
    setMessage(null);
    setMode({ kind: "placing" });
    // Move to the phone's location if allowed. If not, the rider moves the map by hand.
    navigator.geolocation?.getCurrentPosition(
      (p) => {
        deviceLoc.current = { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy };
        if (space === "live") mapRef.current?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 16 });
      },
      () => {
        deviceLoc.current = undefined;
        if (space === "live") setMessage("Location is off. Move the map so the pin sits where the kite was cut.");
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function post() {
    const map = mapRef.current;
    if (!map) return;
    const c = map.getCenter();
    setMode({ kind: "posting" });
    try {
      await postCut({ space, lat: c.lat, lon: c.lng, device: deviceLoc.current });
      setMessage("Kite cut posted");
      setMode({ kind: "idle" });
      await refresh();
    } catch (e) {
      setMessage((e as Error).message);
      setMode({ kind: "placing" });
    }
  }

  const reports = [...(data?.reports ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="app">
      <header className="top">
        <strong>Nagpur</strong>
        {space === "demo" && <span className="tag">Test post</span>}
      </header>

      <div className="map-wrap">
        <div ref={mapEl} className="map" />
        {mode.kind !== "idle" && <div className="centre-pin" aria-hidden="true" />}
      </div>

      <section className="list" aria-live="polite">
        {offline && lastOk && <p className="status">Last updated at {istTime.format(lastOk)}. Trying again.</p>}
        {!data && !offline && <p className="status">Loading reports</p>}
        {!data && offline && <p className="status">Could not load reports. Trying again.</p>}
        {data && reports.length === 0 && (
          <p className="status">No reports yet. This does not mean the road has no string.</p>
        )}
        <ul>
          {reports.map((r) => (
            <li key={r.id} className="row">
              <span className="bar" />
              <div>
                <div>
                  Kite cut{r.mine ? " (yours)" : ""}
                  {r.space === "demo" && <span className="tag">Test post</span>}
                </div>
                <div className="muted">
                  {istTime.format(new Date(r.createdAt))} IST, {ago(r.createdAt, data?.serverTime ?? r.createdAt)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <footer className="actions">
        {message && <p className="message">{message}</p>}
        {mode.kind === "idle" ? (
          <button type="button" onClick={startPlacing}>
            Kite cut here
          </button>
        ) : (
          <>
            <p className="help">
              Move the map so the pin is where the kite was cut. Park somewhere safe first. Do not touch the string.
            </p>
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
