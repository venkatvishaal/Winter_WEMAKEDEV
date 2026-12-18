# Manja Watch: writeup

## The problem

A cut kite trails glass-coated string (manja) that can settle across a road at neck height, unseen by riders. On 14 January 2026 kite string killed four people in Surat. Nagpur closed 15 flyovers for 12 hours, because nobody knew which ones had string on them. Riders lack a warning, and crews lack a list of where to look first.

## What we built

A web app for Nagpur with no install and no account.

- **Kite cut here.** Someone off the road drops a pin where a kite was cut. The API takes the forecast wind there and draws a strip downwind where the string may land: 1.5 times the drift (wind speed x height / fall speed), 20 degrees either side, 35 in light wind, a circle in calm or unknown wind. Flyovers and roads inside it go on the avoid list, with the reason.
- **String seen.** People post a photo with a pin. Location data is removed on the phone, and the photo goes straight to S3. A second phone confirms it, and two phones can say it is gone. Each phone gets one vote per report, and the latest counts.
- **Crew list.** Crews sign in with a passcode and get the same stretches in order: confirmed photos, new photos, then wind strips. They mark a report cleared, with an optional after photo.

The app never calls a road safe. An empty map says nobody has reported. Demo posts live in a separate `demo` space and show "Test post".

## Where AWS fits

One SAM template in `ap-southeast-2`:

- **API Gateway HTTP API**: the public API, rate limited.
- **Lambda** (Node.js 24, arm64): strip maths, road matching, ranking, votes, signed upload forms. The rules are pure TypeScript in `core/`, tested without AWS.
- **DynamoDB** on demand: reports, votes, request counters, saved wind. Votes are conditional writes in a transaction.
- **S3**: private photos behind signed links, deleted after 7 days.
- **EventBridge Scheduler**: refreshes the wind every 15 minutes, so a post never waits on the forecast service.
- **SSM Parameter Store**: crew passcode and signing secrets.
- **Amplify Hosting**: the React and MapLibre web app.

Nothing is billed by the hour.

## What we measured

- Unit tests cover the strip, status, ranking and stretch rules and the API handlers. A smoke script checks the live API: posts, votes, repeat votes refused, flags, uploads, crew clears. A Playwright test runs the judge path on the live site at phone size.
- **Drop test: not run yet.** Ten low drops of a paper kite are planned, and `npm run score:drops` scores them against the strip with no margin. Until then the strip is an untested estimate.
- **Post to second phone: not yet timed on two real phones.** The map polls every 4 seconds.

## Limits

- The wind is a forecast for a grid cell, not a street sensor. The 2 m/s fall speed is a guess until the drop test.
- Ten low drops would be a small test. Nothing has been tested with a real cut kite at 50 metres.
- Thin string may not show in a photo.
- A determined person can still post fakes or dismiss real reports, though crews still see dismissed reports.
- Nagpur only. It does not replace a neck guard or a police closure.

## AI tools used

- **Claude**: idea research, the product plan and the phase-by-phase build kit.
- **Claude Code**: wrote the code, tests, scripts and docs in every phase. A person approved each phase before the next.
