# Submission form text (copy and paste)

**Project name:** WarmRoute

**Tagline (one line):** Every blanket, to the person who needs it tonight: in a shelter, or on the street.

**Track / theme:** Winter and the festive season (grew out of the "Blanket Run" project idea)

**Short description (≈60 words):**
WarmRoute connects winter clothing drives with the people who need them. Anyone sleeping outside can
call Garam Call and simply talk in Hindi; an AI agent on Amazon Bedrock asks where they are and what
they need and puts them at the top of every volunteer's map. Shelters request by voice too. Runs are
ranked by need, distance and tonight's forecast low, and DynamoDB conditional writes make double-claims impossible.

**Who is it for, and why would they use it this season?**
People sleeping on the pavements of North Indian cities in December and January, and the volunteer groups,
RWAs, college NSS units and night shelters trying to reach them. Today drives are coordinated on WhatsApp:
pickups get duplicated, some shelters get too much and others nothing, and people outside any shelter are
missed entirely because they have no smartphone and often can't read. With Garam Call, a phone call is
enough. Volunteers get one screen showing who needs what tonight, ranked by urgency and cold, and who is
already on the way.

**How does it use AWS?**
Fully serverless, deployed with AWS SAM in ap-south-1. Amazon CloudFront + S3 host the app; API Gateway
(HTTP API) + AWS Lambda (Node.js 22, arm64) run the API; Amazon DynamoDB stores everything in one table
with conditional writes (atomic claims and claim expiry), optimistic locking (shelter needs) and TTL.
Amazon Bedrock (Amazon Nova Lite via the Converse API with forced tool use) runs the Garam Call voice agent
and understands shelters' messages. Amazon EventBridge Scheduler triggers a Lambda every 3 hours to fetch
forecast lows for Cold Night Priority. A separate Lambda is deployed with Amazon Connect invoke permission,
so the voice agent can be put behind a real phone number. X-Ray tracing is on. It fits in the free tier.

**What was the hard part?**
Two things. First, a voice conversation with someone who may be cold, distressed and speaking mixed Hindi
and English: the agent fills slots across turns (place, people, needs), maps landmarks to coordinates,
assumes one blanket per person when no number is given, and confirms before filing. It falls back to
an offline Hinglish parser if Bedrock is unreachable. Second, keeping stock correct when two volunteers
claim the same bundle or needs change mid-route: claims are one conditional UpdateItem, so exactly one of
any number of simultaneous claims wins (tested with 20 concurrent claims against real DynamoDB semantics),
claims expire after an hour with no cron, bundles are split so street runs take only what's needed, and
a route check reroutes volunteers when a shelter's needs drop. 42 automated tests cover these paths.

**What's next?**
A real Garam Call number on Amazon Connect (toll-free numbers in India need business verification),
SMS confirmations, Amazon Location Service for any landmark, Cognito sign-in for volunteers, and more cities.

**Links:**
- Repository: <your GitHub URL>
- Live app: <your CloudFront URL>
- Demo video: <your YouTube / Drive link, under 3 minutes>
