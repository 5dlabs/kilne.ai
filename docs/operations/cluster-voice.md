# Shared Gemini voice worker

The deployment in `apps/livekit-agent/deploy/cluster-worker.yaml` runs a single LiveKit agent
for one Omarchy environment and one configured project Superbot. Desktop, phone and headset
clients use the same authenticated voice route. They do not host a worker. Clients must support
Kilne Connect owner tickets, LiveKit audio, and the handoff event. A paired bearer session,
a Tailscale route alone and an unverified proxy cannot start cluster voice.

## Before rollout

Use a reviewed Linux image digest with the repository and its locked production dependencies at
`/app`, including the matching native LiveKit libraries and Node version. The example image
intentionally cannot be pulled. The worker registers outbound with LiveKit. There is no public
worker listener or Kubernetes Service.

Verify the persisted environment ID and the project's Superbot thread ID from the target server.
Configure the following resources through the approved deployment system. Keep secrets out of Git.

- The `kilne-voice-target` ConfigMap contains `T3_DEV_NAMED_TALK_ENVIRONMENT_ID`,
  `T3_CLUSTER_VOICE_THREAD_ID` and `T3_CLUSTER_VOICE_HOST` (private DNS name of the VM).
  `T3_CLUSTER_VOICE_PORT` defaults to 9443.
- The `kilne-voice-provider` Secret supplies `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET`, `T3_GOOGLE_SPEECH_API_KEY` and `T3_DEV_NAMED_TALK_WORKER_KEY`.
  Use a dedicated service identity, a matching LiveKit project, and the environment's existing
  64-character lowercase hexadecimal worker key. Do not provide a general Kilne access token.
- Mount `ca.crt`, `tls.crt` and `tls.key` from `kilne-voice-worker-tls`. Use a dedicated
  trust root and separate TLS identities. The worker certificate must cover `kilne-voice-worker`
  and the server certificate must cover the configured private DNS name.
- On the standalone server set `T3_STANDALONE_NAMED_TALK_ENVIRONMENT_ID` to its own ID,
  the same `T3_CLUSTER_VOICE_THREAD_ID`, `T3_DEV_NAMED_TALK_SPEECH_MODE=gemini-live`, the matching `T3_DEV_NAMED_TALK_WORKER_KEY`,
  `T3_DEV_NAMED_TALK_SOCKET_DIR` to its private TLS mount with the same three filenames, and
  `T3_CLUSTER_VOICE_BIND_IP` to its dedicated RFC 1918 address. Verify that only the worker can
  reach TCP 9443. Confirm verified Cloudflare ingress and owner sign-in before enabling metered
  speech. The server keeps its LiveKit project settings. The worker uses its own Gemini key.

## Acceptance and rollback

Confirm a single registered `kilne-cluster-<environment-id>` agent. From two signed-in devices
start Talk on the same project in sequence while the first call is live. Confirm one dispatch,
one room, the first microphone releasing, and one spoken answer and one thread turn per request.
Confirm wrong-thread, wrong-owner and stale resume attempts fail. Stop Talk on the active device
and verify room deletion. Check registration separately from actual audio and transcript delivery.

The lease is in memory on one environment server. Simultaneous starts during provisioning return
busy. Handoff reuses the active LiveKit participant identity and rotates the control lease.
A disconnected or restarted server does not preserve the room. For rollback, drain active calls,
revert the server and worker together using the prior deployment configuration, and verify the
previous voice route. Do not leave a cluster TLS mount configured as a local socket directory.
