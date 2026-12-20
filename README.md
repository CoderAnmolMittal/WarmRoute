# WarmRoute

**Warm clothes, to the people who need them tonight.**

Donors post a pickup. A nearby volunteer collects it with a one-time code. The shelter confirms it
arrived. People sleeping outside can just call and ask for help in Hindi. Built for **Winter Hacks ·
Bharat Builds Tour** (WeMakeDevs × AWS Builder Center), December 2026.

| Volunteer on a run | Donor tracking a pickup | Garam Call |
| --- | --- | --- |
| ![Volunteer](docs/screenshots/volunteer-run.png) | ![Donor](docs/screenshots/donor-tracking.png) | ![Garam Call](docs/screenshots/garam-call.png) |

## Why

Winter clothing drives in North Indian cities run on WhatsApp groups. Pickups get duplicated, some
shelters get too much and others nothing, donors never find out where their blankets went, and the
people sleeping on pavements outside any shelter are missed entirely. WarmRoute gives each person
one simple screen, and makes every handover verifiable.

## What it does

**For donors**: post a pickup (items, area, full address, time window). You get a private 4-digit
pickup code and a live timeline: volunteer assigned (with their name and number), collected (verified
with your code), delivered (confirmed by the shelter).

**For volunteers**: onboarding with phone, start area, vehicle (sets your range), availability and a
code of conduct. You see runs near you, ranked by need, distance and tonight's forecast low. Take a
run, call the donor, collect with their code, deliver with the shelter's code. If the shelter's needs
change while you're on the road, you're offered a better destination.

**For night shelters**: register (checked by an admin before volunteers see you), set tonight's needs
by typing or speaking in Hindi/Hinglish ("aaj raat 30 kambal aur 10 jacket chahiye"; Amazon Bedrock fills
the form), show your delivery code to arriving volunteers or tap "Received".

**Garam Call (गरम कॉल)**: a voice helpline for people on the street, no sign-in. The AI asks where you
are, how many people and what you need, in Hindi, then puts you at the top of every nearby volunteer's
list. Places anywhere in India are found with Amazon Location Service. In the browser today; the same
agent is deployed for Amazon Connect, so a real phone number is a setup step ([docs/PHONE_LINE.md](docs/PHONE_LINE.md)).

**For admins**: verify or reject new shelters, refresh forecasts, reload demo data.

Also: light and dark mode, mobile-friendly, privacy by default (pickup locations are shown approximately
until a volunteer takes the run; phone numbers only go to the people on that run).

## Trust and safety, by design

| Risk | How WarmRoute handles it |
| --- | --- |
| Two volunteers take the same pickup | A claim is one DynamoDB conditional write; exactly one wins (tested with 20 at once). |
| Someone claims and never shows up | Claims expire after an hour through the same condition, no cron job. Volunteers can hold at most 2 runs. |
| Fake pickups / items going missing | The volunteer can only mark "collected" with the donor's code (5 tries, then locked). |
| Deliveries that never happened | Shelter deliveries need the shelter's code, or the shelter taps "Received". |
| Fake shelters | New shelters are hidden until an admin verifies them. |
| Personal data | Donor addresses and phone numbers are visible only to the volunteer on that run. Codes never leave their owner. |
| Abuse of the API | API Gateway throttling; Cognito sign-in for everything except Garam Call and the public map. |

## Architecture

```mermaid
flowchart LR
  U[Browser: donors, volunteers,<br/>shelters, Garam Call] -->|HTTPS| APIGW[API Gateway HTTP API<br/>throttled]
  APIGW --> L[AWS Lambda · Node.js 22 arm64]
  L --> COG[Amazon Cognito<br/>user pool]
  L -->|conditional writes| DDB[(Amazon DynamoDB)]
  L --> BR[Amazon Bedrock<br/>Nova Lite]
  L --> LOC[Amazon Location Service<br/>Places Geocode]
  EB[EventBridge Scheduler<br/>every 3 h] --> W[Lambda: forecasts] --> DDB
  P[Phone caller] -.-> AC[Amazon Connect] -.-> CL[Lambda: Garam Call] --> DDB
```

| AWS service | Used for |
| --- | --- |
| Amazon Cognito | Sign-up, sign-in, password reset, token verification (aws-jwt-verify). |
| AWS Lambda + API Gateway | The whole API and the web app on one HTTPS origin; one handler, routes in `src/api.js`. |
| Amazon DynamoDB | Single table + `byType` GSI; conditional writes for claims and handovers, optimistic locking for shelter needs, TTL for calls and activity. |
| Amazon Bedrock | Understands shelters' messages and runs the Garam Call conversation (Converse API, forced tool use). Falls back to an offline Hinglish parser. |
| Amazon Location Service | Geocodes any place a caller or user names (OpenStreetMap as fallback). |
| Amazon EventBridge Scheduler | Refreshes tonight's forecast lows (Open-Meteo) for Cold Night Priority. |
| Amazon S3 + CloudFront (optional) | Deploy with `UseCloudFront=true` to serve the app from a CDN (new AWS accounts need verification first). |
| Amazon Connect (ready) | `ConnectFunction` deployed with invoke permission for a real helpline number. |
| AWS SAM, X-Ray | One-command deploy; tracing on. |

## Run it locally (no AWS account needed)

```bash
npm install
npm start        # http://localhost:3000
npm test         # 60 tests, run against both the in-memory store and real DynamoDB semantics (dynalite)
```

Locally, sign-in uses a built-in provider with the same API as Cognito, and demo data is loaded. Demo accounts
(password `WarmRoute2026`): `volunteer@demo.warmroute.app`, `donor@demo.warmroute.app`,
`shelter@demo.warmroute.app`, `admin@demo.warmroute.app`. The sign-in page has one-click buttons for them.

## Deploy to AWS

Needs the AWS CLI (`aws configure`), the AWS SAM CLI and Node.js 20+. Fits in the free tier.

```powershell
.\scripts\deploy.ps1      # Windows PowerShell
```
```bash
./scripts/deploy.sh       # macOS / Linux
```

The first run asks a few questions (defaults are fine; region `ap-south-1`). **Enter your email for
`AdminEmails`**, then sign up on the site with that email to get the Admin page. The script builds and
deploys everything, uploads the web app, loads demo data and prints your public URL.

Parameters: `AdminEmails`, `AutoConfirmSignups` (default `true`: no email code at sign-up), `AutoVerifyShelters`
(default `false`), `AllowDemoReset` (default `true`; set `false` for real use), `IntakeMode`, `BedrockModelId`.

If Bedrock or Location Service aren't enabled on your account yet, the app keeps working with its offline
parser and OpenStreetMap.

## Project layout

```
src/core.js         domain rules: matching, cold priority, street-first, route check (pure)
src/service.js      every use case with access rules
src/auth.js         Cognito provider + local provider with the same API
src/store/          DynamoDB store (conditional writes) and in-memory store (same semantics)
src/intake.js       "Bas bol do": Bedrock + offline Hinglish parser
src/callagent.js    Garam Call voice agent
src/geocode.js      Amazon Location Service + OpenStreetMap
src/lambda.js       Lambda handlers: API, scheduled forecasts, Amazon Connect
web/                the app: plain HTML/CSS/JS modules, no build step
template.yaml       AWS SAM template
```

## Notes

Demo data uses real Delhi neighbourhoods; shelters, donors and counts are made up. Map tiles ©
OpenStreetMap contributors. Weather from Open-Meteo. MIT licence.
