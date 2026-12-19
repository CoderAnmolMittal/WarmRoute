# WarmRoute: 3-minute demo video script

Target length: 2:50. Record at 1920×1080 with the deployed CloudFront URL in the address bar.
Use Chrome (voice in and out work best there). Have two windows side by side for the live parts.
Click **Reset demo data** before you hit record. Do one warm-up call off camera so Bedrock is fast.

---

## 0:00 – 0:20 · The problem (who it's for)

**Screen:** WarmRoute home, volunteer view, map visible.

> "Every winter, Delhi runs blanket drives. But the coordination is a WhatsApp group, and the people
> who need it most, those sleeping on the pavement outside any shelter, are invisible to it.
> They don't have smartphones, and many can't read. So we asked: what if they could just call?"

## 0:20 – 1:05 · The X factor: Garam Call

**Screen:** click **📞 Garam Call helpline**, press the green call button. Let the agent speak (Hindi, with
English captions on screen). Answer by voice:
*"Kashmiri Gate metro ke paas hoon"* → *"hum teen log hain"* → *"kambal chahiye, ek bachcha bhi hai"* → *"haan"*.

> "This is Garam Call. Anyone on the street, or anyone walking past, calls and just talks, in Hindi.
> The AI on Amazon Bedrock asks where they are, how many people, and what they need. It knows
> Delhi landmarks, it assumes one blanket per person, and it reads the request back before filing it.
> Here it runs in the browser; the same agent is deployed for Amazon Connect, so it can sit behind
> a toll-free number."

Point at the reference number and the pink pin that appears on the map.

## 1:05 – 1:30 · Volunteers see them first

**Screen:** **I'm a volunteer**. The top card is the street request, with the pink "On the street, no roof" badge.

> "That caller is now the top run for every volunteer, because they have no roof at all. The volunteer
> takes only the three blankets and one kid's sweater needed; the rest of the bundle stays at the
> collection point for the next run. Below that, shelters are ranked by need, distance and tonight's
> forecast low, which an EventBridge schedule pulls every three hours."

Type your name, **Claim run**, **I've picked it up**. The dashed route appears on the map.

## 1:30 – 1:55 · Shelters just say it too

**Screen:** **I run a shelter** → Kashmere Gate. Click the mic and say
*"Bhaiya 60 log hain aaj, 45 razai aur 12 bacchon ke sweater bhej do"*, then **Understand** → **Yes, update**.

> "Shelter caretakers do the same: one sentence, in Hindi, and Bedrock turns it into a request."

## 1:55 – 2:25 · The hard part: change mid-route, and double claims

**Screen:** right window (shelter) sets the shelter you're heading to to 0 blankets and saves.
Left window: the run card turns red with reroute options. Click one, then **Delivered**. The
"people kept warm tonight" meter jumps. Then click **Try a double claim**.

> "If a shelter's needs change while I'm on the road, WarmRoute notices and reroutes me.
> And if two volunteers tap the same bundle at the same instant, a single DynamoDB conditional write
> means exactly one wins. We test it with twenty at once."

## 2:25 – 2:50 · Where AWS fits

**Screen:** the architecture diagram from the README.

> "It's all serverless on AWS: CloudFront and S3 for the app, API Gateway and Lambda for the API,
> DynamoDB for stock that stays correct, Bedrock for understanding Hindi, EventBridge for the weather,
> and a Lambda ready for Amazon Connect. One SAM command deploys it, inside the free tier.
> WarmRoute: every blanket, to the person who needs it tonight."

---

### Recording tips

- If the browser has no Hindi voice installed, the agent speaks the English line; the Hindi text still shows.
  On Windows, add the Hindi language pack for a Hindi voice; on Android Chrome it is built in.
- If voice recognition misbehaves on camera, use the quick-reply chips under the call; it looks the same.
- Zoom the browser to 110–125% so text is readable.
- Keep it under 3:00. The judges stop watching at three minutes.
