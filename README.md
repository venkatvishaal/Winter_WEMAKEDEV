# Manja Watch

A cut kite can drop glass-coated string (manja) across a road at neck height. Riders cannot see it in time, and road crews do not know which flyover to check first. Manja Watch estimates where the string may fall, warns riders, and tells crews where to look.

Demo video (2:48): https://youtu.be/8u2m-cj49a4
Live: https://main.d1i5k9uisd1jns.amplifyapp.com (add `?space=demo` for test posts)
![A kite cut pin with its wind strip falling across Sakkardara flyover, which is on the avoid list. Test posts in the demo space](docs/img/strip.jpg)

## The problem

- Surat lost four people to kite-string accidents on 14 January 2026 ([Bombay Samachar](https://english.bombaysamachar.com/gujarat/surat-kite-string-kills-4-father-mother-and-daughter-fell-from-bridge-young-man-died-as-string-slit-neck/?amp=1)).
- Across Gujarat that day, 108 Emergency Medical Services handled 5,897 cases, 33 per cent more than a normal day ([PTI via News Arena India](https://newsarenaindia.com/states/four-dead-emergency-calls-surge-during-uttarayan-in-gujarat/67503)).
- Three days earlier in Indore, banned Chinese manja cut the throats of two riders on bridges, and one died ([Free Press Journal](https://www.freepressjournal.in/indore/indore-news-despite-ban-chinese-manjha-slits-throats-of-two-bikers-one-dies)).
- Nagpur closed 15 flyovers from 6 AM to 6 PM that day ([The Live Nagpur](https://thelivenagpur.com/2026/01/14/15-flyovers-across-nagpur-to-remain-closed-today/)). The closures caused heavy congestion ([The Hitavada](https://www.thehitavada.com/Encyc/2026/1/15/closure-of-fly-overs-on-makar-sankranti-causes-widespread-traffic-congestion.html)).

## How it works

1. Someone safely off the road taps "Kite cut here" and sets the pin.
2. The API reads the forecast wind for that area and draws a strip downwind.
3. Flyovers and roads that cross the strip go on the avoid list, with the reason.
4. People post photos of string they see. One other phone confirms a report. Two phones can say it is gone.
5. Crews get the same stretches in order: confirmed photos, new photos, then wind strips.

The diagram is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```mermaid
flowchart LR
  P[Phone browser] -->|static files| A[Amplify Hosting]
  P -->|JSON| G[API Gateway HTTP API]
  P -->|photo, signed form| S[(S3 photos, private)]
  P -->|map tiles| T[OpenFreeMap]
  G --> L[Lambda ApiFunction]
  L --> D[(DynamoDB ManjaWatch)]
  L --> S
  L --> K[SSM Parameter Store]
  E[EventBridge Scheduler, every 15 min] --> W[Lambda WindFunction]
  W --> O[Open-Meteo forecast]
  L -->|only if saved wind is missing or elsewhere| O
  W --> D
```

## The strip

Drift = wind speed x drop height / fall speed (2 m/s, a starting guess). The strip runs 1.5 x the drift downwind, 20 degrees either side (35 in light wind), plus 15 m around the pin. In calm or unknown wind it is a circle. All of it lives in [core/src/strip.ts](core/src/strip.ts).

## Measured results

| What | Result |
|---|---|
| Drop test: landings inside the strip | Not run yet. The strip has not been tested against real drops. `npm run score:drops` scores `data/drop-test.csv` once it exists |
| Seconds from post to the second phone | Not measured on two real phones yet. In two browser windows on one laptop, against the live site, the post showed up after 2.4, 3.3 and 4.2 seconds (3 runs, 19 December). The map polls every 4 seconds |
| Unit tests (`npm test`) | 85 passing in 11 files, 19 December 2026 |
| Browser test (`npm run e2e`, 400 x 800, live API) | Places a pin upwind of Sadar flyover from the live wind, posts, and finds the flyover in the avoid list |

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

## Run it

Needs Node.js 24. The web app runs against the live API with no AWS account:

```bash
git clone <this repo> && cd <repo folder>
npm ci
npm test
cp .env.example web/.env.local   # set VITE_API_URL=https://iv9ze22a03.execute-api.ap-southeast-2.amazonaws.com
npm run dev                      # open the printed address with ?space=demo
```

Deploying your own copy needs the AWS CLI, SAM CLI and an AWS account: `bash scripts/put-secrets.sh`, then `npm run deploy:api` and `npm run deploy:web`. It runs in `ap-southeast-2` as stack `manja-watch`.

Other commands: `npm run typecheck`, `npm run lint`, `npm run e2e`, `npm run smoke`, `npm run strip -- --lat 21.1458 --lon 79.0882 --wind 3 --from 270 --height 10 --margin 0`, `npm run seed:demo -- --photo thread.jpg`, `npm run demo:reset`.

## Limits

- An empty map means nobody has reported. It does not mean a road has no string.
- The strip is an estimate. Wind near buildings can differ from the forecast.
- Thin string may not show in a photo.
- The app does not replace a neck guard or a police closure.

## Data credits

Wind: [Open-Meteo](https://open-meteo.com/), CC BY 4.0. Roads: OpenStreetMap contributors, ODbL. Map: OpenFreeMap, OpenMapTiles.

Libraries: React, MapLibre GL JS, Turf, AWS SDK for JavaScript v3, zod, ulid and the Mukta font (Fontsource), each under its own open-source licence. Built with Vite, Vitest, Playwright and Biome.

## Team

- [venkatvishaal](https://github.com/venkatvishaal)
## Licence

[MIT](LICENSE)
