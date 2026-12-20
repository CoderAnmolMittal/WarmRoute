# Submission form text (copy and paste)

**Project name:** WarmRoute

**Tagline:** Warm clothes, to the people who need them tonight, with every handover verified.

**Short description:**
WarmRoute connects donors, volunteers and night shelters for winter clothing drives. Donors post a
pickup and get a private code; a nearby volunteer, matched by need, distance and tonight's temperature,
can only collect with that code; the shelter confirms delivery with its own code, and the donor sees
the whole journey. People sleeping outside can call Garam Call and ask for help in Hindi.

**Who is it for, and why this season?**
Donors, RWAs and college groups running blanket drives in December–January, the volunteers who carry
them, the night shelters that need them, and people sleeping on the street who are missed today. It
replaces WhatsApp coordination with one screen per role and verified handovers, so donations reach
the coldest places first and donors can trust they arrived.

**How does it use AWS?**
Deployed with AWS SAM in ap-south-1. Amazon Cognito for sign-up, sign-in and password reset; API
Gateway (throttled) and AWS Lambda for the API; Amazon DynamoDB with conditional writes for claims
and handovers, optimistic locking and TTL; Amazon Bedrock (Nova Lite, Converse API with tool use) to
understand shelters' Hindi messages and run the Garam Call voice agent; Amazon Location Service to
geocode any place in India; EventBridge Scheduler for forecast lows; API Gateway serving the app and API on one HTTPS origin;
a Lambda ready for Amazon Connect; X-Ray tracing.

**What was the hard part?**
Trust. Two volunteers must never take the same pickup (one conditional write; tested with 20 at
once), abandoned claims must free themselves (expiry inside the same condition), and every handover
must be provable (donor code at pickup, shelter code or confirmation at delivery), without exposing
anyone's address or phone beyond the people on that run. Plus a Hindi voice conversation that works for
someone cold and in a hurry. 60 automated tests cover these paths.

**What's next?**
A toll-free Garam Call number on Amazon Connect, SMS updates for donors, more cities.

**Links:**
- Repository: https://github.com/CoderAnmolMittal/WarmRoute
- Live app: <your AppUrl from the deploy>
- Demo video: <your link, under 3 minutes>
