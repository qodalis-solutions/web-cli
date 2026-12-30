# Messaging

The messaging plugin sends email, SMS, push and chat messages through providers (an SMTP server, a service account and so on), with templates, a delivery log, retries and a suppression list. Reports and flows use it to deliver their output.

## What people ask

- "Send an email to ... saying ...", "text the on-call person".
- Did the message arrive; why did it fail; send it again.
- Which providers are set up; is the provider working.
- Stop sending to an address.

## Looking, in order

1. `messaging_providers` (or `messaging_providers_list`) shows the providers, their channels, failover order and state; secrets are masked. If the channel the person wants has no provider, say so; the setup is done in the Console, and the credentials belong in the vault (topic `connections-and-secrets`).
2. `messaging_providers_test` checks a provider without sending to a person; use it when a provider seems broken.
3. `messaging_templates_list` shows templates by key, and `messaging_templates_preview` renders one with data without sending.
4. `messaging_log` shows the delivery log, newest first; filter by status, channel, recipient or template. Addresses are masked unless the person has the manage permission. `messaging_message` and `messaging_show` read one message with its timeline and error.
5. `messaging_suppress_list` shows addresses the server will not send to.

## Sending

`messaging_send` queues a message. It needs a channel (`email`, `sms`, `push` or `chat`), recipients in `to`, and either a `subject`, `text` and `html`, or a template `key` with `data`. It answers an id and a status; read the result with `messaging_message` after a short time, because sending is queued.

Sending cannot be undone, so it is destructive and always asks for approval. Before you ask:

1. Preview a template with `messaging_templates_preview` and show the person the rendered text.
2. Say who gets it: every recipient address, in full, and the channel.
3. Check `messaging_suppress_list` when the person says an address stopped receiving.
4. For more than a few recipients, say how many, and ask the person to confirm the number.

After sending: read the status and report it. When it failed, `messaging_message` shows the error. `messaging_retry` tries again; it is destructive too, so ask, and do not retry for an address that is suppressed or that the provider rejected for good.

## Suppression

`messaging_suppress_add` adds an address so the server stops sending to it (a change). `messaging_suppress_rm` removes it and allows sending again; it is destructive, and only on the request of the person who owns the decision (for example after the address owner asked to be back).

## What to avoid

- Do not send a test message to real people to "try it". Use a provider test, a template preview or the person's own address, and only when they asked.
- Do not send marketing text or anything the person did not write or approve. Show the final text, then send exactly that.
- Do not put secrets, passwords or personal data of other people in a message.
- Do not send the same message again because a status is still `queued`; wait and read the log.
- Do not guess recipient addresses; use the ones the person gave.
