// Throwaway phase 00 risk test: OpenFreeMap tiles plus the matched flyovers. Phase 01 replaces this.
import type { RoadSegment } from "@manja/core";
import { Map as MapLibreMap, setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import roads from "../../data/roads.json";

setWorkerUrl(workerUrl);

const flyovers = (roads as RoadSegment[]).filter((s) => s.stretchId.startsWith("flyover-"));

const map = new MapLibreMap({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [79.0882, 21.1458],
  zoom: 12,
});

map.on("load", () => {
  map.addSource("flyovers", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: flyovers.map((s) => ({
        type: "Feature",
        properties: { name: s.name },
        geometry: { type: "LineString", coordinates: s.coords },
      })),
    },
  });
  map.addLayer({
    id: "flyovers",
    type: "line",
    source: "flyovers",
    paint: { "line-color": "#d6336c", "line-width": 5, "line-opacity": 0.8 },
  });
});
