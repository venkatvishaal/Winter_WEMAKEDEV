# Architecture

## Components (real, built for this event)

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

## The main flow

```mermaid
sequenceDiagram
  participant R as Reporter phone
  participant A as API Lambda
  participant D as DynamoDB
  participant C as Core functions
  participant X as Second phone
  R->>A: POST /reports, kite cut, pin, height
  A->>D: read saved wind
  A->>C: computeStrip
  A->>C: stretchesHit with roads.json
  A->>D: save report with strip and stretch ids
  A-->>R: report, drawn at once
  X->>A: GET /map, every 4 seconds
  A->>D: query today and yesterday
  A->>C: effectiveStatus, rankStretches
  A-->>X: reports and avoid list
```

## Why each part

| Part | Reason |
|---|---|
| `core/` package | The strip, status and ranking rules are tested without AWS and shared by the API, the drop-test calculator and the tests |
| One API Lambda | Less to deploy in a weekend. The router maps 9 routes to small handler files |
| DynamoDB on demand | Costs nothing when idle. Votes use conditional writes, so one phone cannot vote twice |
| S3 signed form (presigned POST) | The photo never passes through Lambda, and S3 enforces the 5 MB limit |
| EventBridge Scheduler | Wind is ready before anyone taps, so the strip does not wait for the forecast service |
| Polling every 4 seconds | Meets the 10 second target with no socket servers. Polling stops when the tab is hidden |
| Roads bundled as a file | No map server needed. `data/roads.json` holds every Nagpur road a two-wheeler can use, down to small streets (no footways, tracks, parking aisles, driveways or private roads), cut into 100 m segments: about 82,000 segments, 12 MB |

## Saved wind

Open-Meteo returns model forecasts for a grid cell. It is not a nearby weather station. `WindFunction` saves the Nagpur centre every 15 minutes. `POST /reports` uses saved wind if it is under 30 minutes old and the pin is within 10 km of the saved point. Otherwise it asks Open-Meteo directly with a 2 second limit.

## When something fails

| Dependency | Behaviour |
|---|---|
| Open-Meteo | Saved wind up to 3 hours old, labelled with its time. After that, a circle and "Wind unknown" |
| OpenFreeMap tiles | Plain background with our own road lines, strips and pins still drawn |
| S3 upload | The form keeps the photo and shows "Photo did not upload. Try again". The report is not posted without it |
| DynamoDB or API | The last map stays on screen with "Last updated at HH:MM" and a retry every 10 seconds |
| Location denied | The user places the pin by hand |

## From 10 to 10,000 users (planned, not built)

- Query by map tile (geohash) instead of one partition per city and day.
- Put `/map` behind CloudFront with a 3 second cache, so polling no longer reaches Lambda.
- Generate `roads.json` per city and load it from S3.
- Official crew accounts with Cognito instead of one passcode.
