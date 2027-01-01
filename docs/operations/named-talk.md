# Named LiveKit Talk (local Dev, Gemini Live)

Named Talk is an opt-in for any loopback-only local Dev backend (`vp run dev` or `vp run dev:desktop`)
and any authorized eligible chat in that environment — no fixed pilot thread is required.
When enabled on a Dev server, **Gemini Live through the named worker (`t3-superbot-local`) is the
only supported path**. The server, worker, and renderer all fail closed rather than falling back to
ElevenLabs (direct or LiveKit bridge), Chirp (`google-split`), or `fixture`.

## Mobile pairing (Cloudflare vs. Tailscale)

For iPhone testing from a local Dev desktop owner session, open **Settings → Connections →
Authorized clients → Create link** and enable **Allow automatic Named Talk enrollment**. To have
Desktop create an HTTPS address for you, select a **Temporary HTTPS route** duration. Desktop must
already have a Cloudflare connector available and permit remote clients. Scan the resulting code
from Kilne mobile (use **Add route** if the environment is already saved). The one-time pairing code
still expires independently of the selected route. Choose **Stop route** in Connections to close
it early. This is a development-only direct route, not Kilne Connect or an Expo bundle tunnel.

To Talk from a phone over Tailscale instead of Cloudflare, run `t3 named-talk-ingress` next to the
Dev server (keep it running, for example from a LaunchAgent). It adds Tailscale Serve handlers on
this node's MagicDNS name, port 443, for only `/api/auth/named-talk/enroll`,
`/api/auth/websocket-ticket/voice-named-talk` and `/ws/voice-realtime`, each pointing at a
loopback hop (`127.0.0.1:13775` by default). Other paths and the existing `/` handler are left
alone. The hop accepts only requests that tailscaled forwarded over HTTPS for the Host
`<node>.ts.net` from the node owner's own devices (`Tailscale-User-Login`). It drops every
forwarding header and adds the attestation recorded in the server's operator-configured proxy
ingress, so the server's normal paired-device, DPoP and grant checks apply unchanged. TLS ends in
tailscaled; the Kilne server keeps its single plain HTTP listener. Pair with
`t3 pair --named-talk --ttl 30m`, then add the environment at `https://<node>.ts.net` with the code. Port
443 is required because Named Talk binds the Host, Origin and DPoP URL to the HTTPS default port.
While this ingress is configured, Desktop's temporary Cloudflare route is unavailable; run
`t3 named-talk-ingress --off` to remove the handlers and the ingress config.

## Security and grants

The named route uses the existing authenticated media WebSocket (`AuthOrchestrationReadScope` +
`AuthOrchestrationOperateScope`). Each Talk attempt mints a fresh single-use room, correlation ID,
and private Unix-socket grant scoped exclusively to the caller’s authorized thread and saved model.
The worker never holds a Kilne bearer token (`T3_AUTH_TOKEN` must remain unset) and cannot cross threads,
models, or concurrent attempts.

## Approved cutover

1. Build the server bundle first if running `dev:desktop` (`vp --filter t3 run build`), because
   Electron’s desktop backend executes `apps/server/dist/bin.mjs`.
2. Create an absolute, short socket directory owned by the Dev user with mode `0700`
   (for example `/tmp/t3-named-talk`), and generate a private 64-character lowercase hex
   `T3_DEV_NAMED_TALK_WORKER_KEY` shared only between the Dev backend and worker (never exposed to
   the renderer).
3. Configure the **Gemini Live API key** directly in **Kilne Settings → Voice → LiveKit Realtime**
   (stored write-only in `ServerSecretStore` on the Dev server, or optionally linked to a
   1Password secret reference in Settings → Secrets). Because the Dev server delivers the key
   per-session over the authenticated `0700`/`0600` Unix-socket grant, launching the worker does
   not require `op run` or `T3_GOOGLE_SPEECH_API_KEY` in the worker environment. Rotating or
   removing the key in Settings → Voice takes effect on the next Talk session without restarting
   the worker.
4. Stop any existing fixture/registration-only `t3-superbot-local` worker before starting the
   replacement so LiveKit never dispatches to a stale worker.
5. Start the named worker with LiveKit credentials (via environment or local LiveKit CLI config
   for the same project as the Dev server), setting:
   - `LIVEKIT_AGENT_NAME=t3-superbot-local`
   - `T3_SPEECH_PROVIDER=gemini-live`
   - `SUPERBOT_ALLOW_METERED_SPEECH=1`
   - `T3_DEV_NAMED_TALK_SOCKET_DIR=<private-0700-dir>`
   - `T3_DEV_NAMED_TALK_WORKER_KEY=<64-hex-key>`
   - `T3_DEV_NAMED_TALK_ENVIRONMENT_ID=<persisted-dev-environment-id>`
   - Ensure `T3_AUTH_TOKEN` is unset (and `T3_GOOGLE_SPEECH_API_KEY` is not needed).
6. Reload/restart only the Dev backend (during a safe window when no active runs would be
   interrupted) with matching `T3_DEV_NAMED_TALK_SOCKET_DIR` and `T3_DEV_NAMED_TALK_WORKER_KEY`
   (and optionally `T3_DEV_NAMED_TALK_SPEECH_MODE=gemini-live`). Confirm
   `/.well-known/t3/environment` reports `capabilities.voiceNamedTalk: true`.

## Verification and rollback

Any authorized, non-archived, non-deleted, regular chat uses its saved model. Selecting an unsaved
model, an ineligible thread (archived, deleted, side chat, or provider subagent), a concurrent
second attempt, a missing/invalid Gemini Live API key, or a worker running in
`fixture`/`google-split`/ElevenLabs mode fails closed with a clear error and never falls back.
Compare the renderer’s attempt ID, route badge (`t3-superbot-local · Gemini 3.8 Live configured`),
and startup stage with the server’s named dispatch, worker authentication, and Kilne run receipts.
Those receipts omit speech and credentials.

To roll back, stop the named worker and remove all `T3_DEV_NAMED_TALK_*` variables from the Dev
backend before its next approved reload.

## Speech pipeline (`gemini-live`)

The `gemini-live` mode uses Gemini Transcribe Live for microphone input and an isolated
`gemini-3.8-live` session to narrate each completed Kilne result using the Gemini Live API key
configured in Kilne Settings and delivered exclusively through the authenticated per-session Unix-socket
grant (never via LiveKit dispatch metadata or browser/remote responses). After the worker accepts an utterance, a separate
tool-free Gemini Live session receives only the fixed acknowledgment request, “I heard you.”
Kilne can start the work while this session runs. Before playing any acknowledgment audio, the
worker checks the full output transcript and sends the same bounded PCM to
`gemini-3.5-transcribe` for an independently computed verbatim transcript. Both must match
the allowed phrase. The opening allows up to 1.5 seconds of audio and a 2.5-second
combined generation and verification budget. Missing or mismatched transcripts and expired or interrupted turns
produce silence for the opening. The recorded PCM loader remains a rollback artifact and
is unused in live mode. Transcript checks reduce the risk of unsupported claims and can
still miss spoken words. Generated narration can alter wording or meaning. The authoritative
answer is in Kilne chat.

## Standalone Gemini Live through Kilne Connect

A standalone web server can opt in for the linked owner through its active, verified Cloudflare
tunnel. Set `T3_STANDALONE_NAMED_TALK_ENVIRONMENT_ID` to the server's persisted environment ID
and `T3_DEV_NAMED_TALK_SPEECH_MODE=gemini-live` on the server. Use the worker setup above with
the same environment ID, private socket directory and shared worker key. Keep the development
URL unset. The owner client must use a proof-bound, single-use voice ticket. A direct connection,
Tailscale ingress, desktop bootstrap or paired session does not qualify. To disable this route,
remove the standalone opt-in and worker variables from the server at the next service rollout.
