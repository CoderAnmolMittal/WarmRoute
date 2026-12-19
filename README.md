# 🧣 WarmRoute

**Every donated blanket, to the person who needs it tonight: in a shelter, or on the street.**

Built for **Winter Hacks · Bharat Builds Tour** (WeMakeDevs × AWS Builder Center), December 2026.

Every winter, North Indian cities run blanket and jacket drives. The goodwill is there, but the
coordination runs on WhatsApp groups: two volunteers ride to the same collection point for the same
bundle, one shelter gets 200 blankets while the one across the river gets none, and the people who
need it most, those sleeping on pavements outside any shelter, are invisible to all of it.
WarmRoute fixes that hand-off for four people:

| Who | What they do in WarmRoute |
| --- | --- |
| 📞 **Someone on the street** | Calls **Garam Call** and just talks, in Hindi or Hinglish. An AI voice agent asks where they are, how many people, and what they need, then puts them on every volunteer's map. No smartphone, app, form or reading needed. |
| 🚲 **Volunteer** | Sees ranked runs ("Rohini → Jahangirpuri, 25 blankets, 5.7 km, 3.9 °C tonight"), claims one, marks pickup and delivery. People on the street always come first. Gets warned and rerouted if needs change mid-route. |
| 🏠 **Shelter caretaker** | Just says what they need ("aaj raat 30 kambal aur 10 jacket chahiye"), by voice or text. Amazon Bedrock turns it into a structured request. |
| 📦 **Collection point** | Logs donations as bundles in a few taps. They appear for volunteers instantly. |

| Garam Call: the AI helpline | Volunteer: the caller is now the top run |
| --- | --- |
| ![Garam Call](docs/screenshots/garam-call.png) | ![Street request first](docs/screenshots/volunteer-street-first.png) |

| Shelter: "Bas bol do" | Volunteer: rerouted mid-route |
| --- | --- |
| ![Shelter view](docs/screenshots/shelter-bas-bol-do.png) | ![Volunteer reroute](docs/screenshots/volunteer-reroute.png) |

## What makes it different

0. **Garam Call (गरम कॉल), a voice helpline for people on the street.** Most people sleeping outside
   have a basic phone and many can't read, so the interface is a conversation. The agent speaks Hindi
   (with English captions), understands Hinglish and Devanagari, knows Delhi landmarks ("Kashmiri Gate
   ke paas", "station ke bahar", "Hanuman Mandir"), assumes one blanket per person when no number is given,
   reads back a summary and only files the request when the caller says "haan". The request becomes a
   pink pin on the map, jumps to the top of every volunteer's list, and the volunteer takes only the
   pieces needed (the rest of the bundle stays at the collection point). Requests close when delivered or
   after 12 hours. In the demo the call runs in the browser (speech in, speech out); the same agent is
   deployed as an **Amazon Connect**-ready Lambda, so a real toll-free number is a configuration step,
   not a rewrite (see [docs/PHONE_LINE.md](docs/PHONE_LINE.md)).
1. **Bas bol do ("just say it").** Caretakers don't fill forms. They speak or type the way they'd
   message a friend, in any mix of Hindi and English. Amazon Bedrock (Amazon Nova Lite, via the Converse API
   with forced tool use) extracts blankets, jackets, kids' woollens, head-count and notes. If Bedrock is
   unreachable, a built-in Hinglish parser (handles Devanagari digits, "bees", "do razai", and knows
   that "de do" means *give*, not *two*) keeps it working.
2. **Cold Night Priority.** An EventBridge schedule pulls tonight's forecast low for every shelter
   (Open-Meteo) every 3 hours. Colder shelters get a priority boost in run suggestions, so the
   3.9 °C shelter in Jahangirpuri gets served before the 7.9 °C one.
3. **Double-claims are impossible.** Every claim is a single DynamoDB conditional write
   (`status = available OR (status = claimed AND expiresAt < now)`), so exactly one of any number of
   simultaneous taps wins. A claim nobody picks up expires after an hour without any cron job. The app
   has a "Try a double claim" button that proves it live.
4. **Mid-route rerouting.** If a shelter lowers its needs after you've claimed a bundle, your run card
   turns red and offers the best alternative shelters nearby, ranked by unmet need, distance and cold.
5. **People kept warm tonight.** A live impact meter: every delivered piece is one person warmer.

## Architecture

```mermaid
flowchart LR
  U[Volunteers, shelters,<br/>collection points,<br/>Garam Call in browser] -->|HTTPS| CF[Amazon CloudFront]
  P[Phone caller] -.->|toll-free number| AC[Amazon Connect] -.-> CL[AWS Lambda<br/>Garam Call agent]
  CL --> DDB
  CL --> BR
  CF -->|/ static| S3[(Amazon S3<br/>web app)]
  CF -->|/api/*| APIGW[Amazon API Gateway<br/>HTTP API]
  APIGW --> L[AWS Lambda<br/>Node.js 22, arm64]
  L -->|conditional writes| DDB[(Amazon DynamoDB<br/>single table + GSI)]
  L -->|Converse API, tool use| BR[Amazon Bedrock<br/>Amazon Nova Lite]
  EB[Amazon EventBridge<br/>Scheduler, every 3h] --> W[AWS Lambda<br/>weather refresh]
  W -->|forecast lows| OM[Open-Meteo]
  W --> DDB
```

| AWS service | Why it's there |
| --- | --- |
| **AWS Lambda** | The whole API and the scheduled weather job. Same code runs locally. |
| **Amazon API Gateway (HTTP API)** | Routes `/api/*` to Lambda. |
| **Amazon DynamoDB** | One table (`pk` + `byType` GSI). Conditional writes for claims, optimistic locking (`version`) for shelter needs, TTL to expire the activity feed. |
| **Amazon Bedrock** | Understands caretakers' messages (`record_needs` tool) and Garam Call callers turn by turn (`call_update` tool), via the Converse API. |
| **Amazon Connect** (ready) | `ConnectFunction` + invoke permission are deployed; point a Connect contact flow at it for a real phone number. |
| **Amazon EventBridge Scheduler** | Refreshes tonight's forecast lows every 3 hours for Cold Night Priority. |
| **Amazon S3 + Amazon CloudFront** | Hosts the web app and puts the API on the same HTTPS origin (no CORS). |
| **AWS SAM** | Infrastructure as code: `template.yaml` deploys all of the above with one command. |
| **AWS X-Ray** | Tracing is on for both functions. |

### The hard part, and how it's solved

The brief's hard part for this idea: *keeping stock accurate when two volunteers claim the same bundle or
a shelter's needs change mid-route.*

- **Same bundle, two volunteers.** `src/store/dynamo.js → claim()` is one `UpdateItem` with a
  `ConditionExpression`. DynamoDB evaluates the condition and the write atomically, so there is no
  read-then-write race. The losing volunteer gets a 409 and a friendly "someone just claimed that one".
- **Abandoned claims.** Claims carry `expiresAt`. The same condition lets a new volunteer take a bundle
  whose hold has expired, so stock never gets stuck and no sweeper job is needed.
- **Pickup / deliver / hand back** are conditional on `claimedBy = you`, so nobody can complete someone
  else's run, and a delivery can't be counted twice.
- **Needs changing mid-route.** Shelter needs carry a `version`. Each claim records the version it saw.
  The route check (`src/core.js → checkRoute()`) recomputes unmet need excluding your own bundle and
  flags `needsChangedSinceClaim`, then ranks alternatives. Deliveries and needs edits update the shelter
  with optimistic locking and retry, so neither overwrites the other.
- **People on the street come first, without wasting stock.** `suggestRuns()` first matches every open
  street request to the bundle that serves it best and takes only the pieces needed; on claim, the
  service splits the bundle (the claim itself stays one atomic write; the split is done by the claimer only).
- **Suggestions don't pile onto one shelter.** `suggestRuns()` is greedy: each suggested bundle is
  counted as pledged before the next is placed, and in-flight runs are subtracted from every shelter's need.

## Run it locally (no AWS account needed)

```bash
npm install
npm start          # http://localhost:3000, in-memory store, demo data for a Delhi winter night
npm test           # 42 tests, incl. 20 volunteers racing for one bundle against the real DynamoDB code
```

Open two browser windows side by side (one as a volunteer, one as a shelter) to see changes flow live.
Voice input uses the browser's speech recognition (best in Chrome, language set to Hindi, India).

Locally, message intake uses the offline Hinglish parser. To use Bedrock locally, set
`INTAKE_MODE=bedrock` and `BEDROCK_MODEL_ID=apac.amazon.nova-lite-v1:0` with AWS credentials in your shell.
To run against real DynamoDB (or DynamoDB Local / LocalStack), set `TABLE_NAME` and optionally
`DYNAMODB_ENDPOINT`.

The DynamoDB tests use [dynalite](https://github.com/architect/dynalite), an in-process DynamoDB
implementation, so the conditional-write logic is tested against real DynamoDB semantics with no account.

## Deploy to AWS

Needs the AWS CLI (configured), the AWS SAM CLI and Node.js 20+. Everything fits in the free tier and
the $200 new-account credits.

```bash
./scripts/deploy.sh        # first run asks a few questions; defaults to ap-south-1 (Mumbai)
```

The script builds and deploys the SAM stack, uploads the web app to S3, invalidates CloudFront, loads
the demo data and fetches tonight's real forecast. It prints your public URL at the end.

If Bedrock returns an access error, open the Amazon Bedrock console in your region and make sure
Amazon Nova Lite is available to your account. Until it is, intake quietly falls back to the offline parser.

Configuration (SAM parameters): `BedrockModelId`, `IntakeMode` (`bedrock` or `rules`), `AllowDemoReset`.

## API

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/state` | Hubs, shelters (with pledged and unmet need), bundles, suggested runs, impact, activity |
| POST | `/api/bundles` | Log a donation `{ hubId, items, note }` |
| POST | `/api/bundles/:id/claim` | `{ volunteer, shelterId }`, 409 if already claimed |
| POST | `/api/bundles/:id/pickup` · `/deliver` · `/release` | `{ volunteer }` |
| POST | `/api/bundles/:id/redirect` | `{ volunteer, shelterId }` |
| GET | `/api/bundles/:id/check` | Is this bundle still needed where it's going? Alternatives if not |
| PUT | `/api/shelters/:id/needs` | `{ needs }` |
| POST | `/api/shelters/:id/understand` | `{ text }` → parsed needs (Bedrock or offline parser) |
| POST | `/api/call/turn` | Garam Call: `{ callId?, text?, lat?, lng? }` → what to say next, slots, and the street request once confirmed |
| POST | `/api/weather/refresh` | Refresh tonight's forecast lows |
| POST | `/api/demo/reset` | Reload demo data (only when `AllowDemoReset=true`) |

## Project layout

```
src/core.js           domain rules: matching, cold priority, route check (pure, tested)
src/service.js        use cases composed from atomic store operations
src/store/dynamo.js   DynamoDB single-table store with conditional writes
src/store/memory.js   same semantics in memory, for local runs and tests
src/intake.js         Bedrock Converse + offline Hinglish parser
src/callagent.js      Garam Call voice agent (slot filling, landmarks, Bedrock + rules)
src/weather.js        Open-Meteo forecast lows
src/lambda.js         Lambda handlers (API, scheduled weather, Amazon Connect)
server.js             local dev server
web/                  the web app (plain HTML/CSS/JS, Leaflet map)
template.yaml         AWS SAM template
```

## What's next

- Amazon Cognito sign-in for volunteers and shelter caretakers (today a volunteer is a name on the device).
- Switch on the Garam Call phone number with Amazon Connect (toll-free numbers in India need business KYC,
  which is why the demo runs in the browser), plus SMS confirmations with the reference number.
- Amazon Location Service for geocoding any landmark and for road routing.
- WhatsApp intake for shelter caretakers.
- Multi-city: Lucknow, Patna, Chandigarh, Srinagar.

## Notes

Demo data uses real Delhi neighbourhoods, but the collection points, shelters and counts are made up.
Map tiles © OpenStreetMap contributors © CARTO. Weather from Open-Meteo.
