# WarmRoute: 3-minute demo video script

Record at 1920×1080 on your deployed CloudFront URL in Chrome. Open three windows: **donor** (light
mode), **volunteer** (dark mode), **shelter**. Sign each into its demo account with the buttons on the
sign-in page. As admin, press **Reset demo** before recording.

## 0:00 – 0:20 · Who it's for
**Screen:** landing page, then toggle dark mode.
> "Every winter Delhi runs blanket drives on WhatsApp. Pickups get duplicated, donors never learn
> where their blankets went, and people sleeping outside are missed. WarmRoute fixes that, and every
> handover is verified."

## 0:20 – 0:45 · Donor posts a pickup
**Donor window:** add 6 blankets, area "Chandni Chowk", address, **Post pickup**. Point at the code.
> "A donor posts what they have and when. They get a private pickup code, and a live timeline."

## 0:45 – 1:25 · Volunteer: matched, verified pickup
**Volunteer window:** the new run appears. Point at distance and the cold badge. **Take this run**.
Show donor name, phone, address and Directions. Type the donor's code, **Confirm pickup**.
**Donor window:** timeline shows the volunteer's name, then "Collected, verified with your code".
> "Volunteers sign up with their area, vehicle and availability, and only see runs they can reach,
> ranked by need, distance and tonight's temperature from an EventBridge schedule. They can't mark it
> collected without the donor's code."

## 1:25 – 1:50 · Shelter confirms
**Shelter window:** the run is under "On the way". Read the delivery code aloud.
**Volunteer window:** enter it, **Confirm delivery**. **Donor window:** "Delivered to … confirmed by the shelter".
> "The shelter gives its code, so the donor sees exactly where their blankets ended up."

## 1:50 – 2:10 · Bas bol do
**Shelter window:** mic, say "aaj raat 30 kambal aur 10 jacket chahiye", **Update needs**.
> "Caretakers just say what they need in Hindi. Amazon Bedrock fills the form."

## 2:10 – 2:35 · Garam Call
**Any window:** Garam Call, call button, say "Kashmiri Gate ke paas hoon", "teen log", "kambal chahiye", "haan".
Volunteer window: the street request is now the top run.
> "People on the street don't have apps. So they just call and talk. The AI files the request and
> it jumps to the top of every nearby volunteer's list. It's built for Amazon Connect, so a toll-free
> number is a setup step."

## 2:35 – 2:55 · Where AWS fits
**Screen:** README architecture diagram.
> "Cognito for sign-in, Lambda and API Gateway, DynamoDB conditional writes so two volunteers can never
> take the same pickup, Bedrock for Hindi, Location Service for any place in India, EventBridge for
> forecasts, CloudFront and S3. One SAM command deploys it, on the free tier."

Tips: zoom the browser to 110%; if voice misbehaves, use the quick-reply chips; keep it under 3:00.
