# Manja Watch

A cut kite can drop glass-coated string (manja) across a road at neck height. Riders cannot see it in time, and road crews do not know which flyover to check first. Manja Watch estimates where the string may fall, warns riders, and tells crews where to look.

<!-- Phase 08: add the YouTube link here -->
Live: https://main.d1i5k9uisd1jns.amplifyapp.com (add `?space=demo` for test posts)
<!-- Phase 06: add one screenshot of the strip falling across a flyover -->

## The problem

- Surat lost four people to kite-string accidents on 14 January 2026 ([Bombay Samachar](https://english.bombaysamachar.com/gujarat/surat-kite-string-kills-4-father-mother-and-daughter-fell-from-bridge-young-man-died-as-string-slit-neck/?amp=1)).
- Nagpur closed 15 flyovers from 6 AM to 6 PM that day ([The Live Nagpur](https://thelivenagpur.com/2026/01/14/15-flyovers-across-nagpur-to-remain-closed-today/)). The closures caused heavy congestion ([The Hitavada](https://www.thehitavada.com/Encyc/2026/1/15/closure-of-fly-overs-on-makar-sankranti-causes-widespread-traffic-congestion.html)).

## How it works

1. Someone safely off the road taps "Kite cut here" and sets the pin.
2. The API reads the forecast wind for that area and draws a strip downwind.
3. Flyovers and roads that cross the strip go on the avoid list, with the reason.
4. People post photos of string they see. One other phone confirms a report. Two phones can say it is gone.
5. Crews get the same stretches in order: confirmed photos, new photos, then wind strips.

The diagram is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<!-- Phase 07: copy the component diagram here and add measured results: drop test hits out of 10, and seconds from post to second phone -->

## Where AWS fits

| Service | Job |
|---|---|
| Lambda | Strip maths, road matching, ranking, votes, photo upload links |
| API Gateway (HTTP API) | Public API with request limits |
| DynamoDB | Reports, votes, saved wind, request counters |
| S3 | Photos, private, deleted after 7 days |
| EventBridge Scheduler | Refreshes the wind every 15 minutes |
| SSM Parameter Store | Crew passcode and signing secrets |
| Amplify Hosting | The web app |
| SAM | The whole backend as one template |

<!-- Phase 07: add setup steps tested on a clean machine -->

## Limits

- An empty map means nobody has reported. It does not mean a road has no string.
- The strip is an estimate. Wind near buildings can differ from the forecast.
- Thin string may not show in a photo.
- The app does not replace a neck guard or a police closure.

## Data credits

Wind: [Open-Meteo](https://open-meteo.com/), CC BY 4.0. Roads: OpenStreetMap contributors, ODbL. Map: OpenFreeMap, OpenMapTiles.

<!-- Phase 07: add team, licence (MIT) and the AI tools from docs/AI_USAGE.md -->
