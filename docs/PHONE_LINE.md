# Putting Garam Call on a real phone number (Amazon Connect)

The hackathon demo runs Garam Call in the browser, because getting a toll-free number in India takes
business verification. The voice agent itself is already deployed as `ConnectFunction` (see the
`ConnectFunctionArn` stack output), with permission for Amazon Connect to invoke it.

## Steps

1. **Create an Amazon Connect instance** (Amazon Connect console → Add an instance). Region: the same as the stack.
2. **Claim a phone number.** For testing, a DID number in any supported country works immediately.
   An Indian toll-free number needs the regulatory documents Amazon Connect asks for.
3. **Add the Lambda to the instance:** Connect console → your instance → Flows → AWS Lambda → add `ConnectFunction`.
4. **Build the contact flow** (a loop):
   1. *Set voice*: Hindi, voice **Kajal** (neural) or **Aditi**.
   2. *Invoke AWS Lambda function* `ConnectFunction` with parameter `text` = empty. It returns `say`, `done`, `reference`.
   3. *Get customer input* using an **Amazon Lex V2** bot with one free-text slot (or the Connect "Store customer input" block),
      prompting with `$.External.say`.
   4. *Invoke AWS Lambda function* again with `text` = the caller's transcribed words.
   5. *Check contact attributes*: if `$.External.done` = `true`, play `$.External.say` and disconnect.
      Otherwise go back to step 3.
5. **Assign the flow to the phone number** and call it.

The contact id is used as the call id, so the conversation's state lives in DynamoDB across turns, and
the finished request shows up on the volunteers' map exactly like a browser call.

## Cost

Amazon Connect charges per minute of usage plus the number's daily rate; nothing is charged by the
Lambda until it's called. For a city-scale winter helpline, budget a few hundred rupees a night.
