# Omarchy delivery plan

The first useful release is a developer opening a remote desktop, working alongside an agent, taking control immediately and resuming on another device without losing work. The [spatial design](kiln-spatial-architecture.md) builds on that same session. Each stage below has an independent release decision. Keep the existing desktop transport available throughout.

## 1. Prove the desktop path

- Start with a synthetic H.264 display on Omarchy. Run the native publisher and web viewer with the desktop flag disabled, then enabled with a dedicated test room. Confirm fallback with no credentials, an invalid grant, a missing decoder and a failed room join. Never put a token in a URL or test artifact.
- Compare the existing relay with WebRTC from a separate client over LAN, a remote relay and a forced TURN path. Record signalling, ICE, first painted frame, input to visible response, dropped or repeated frames, freezes and CPU. Compare median and tail latency under the same load. Decode acknowledgements alone cannot measure paint. Choose hosting and codec settings from those measurements.
- Exercise view-only, operator, expiry, revoked access, resize, packet loss and reconnect in web and Electron. Input from a stale session or display must have no effect. Check held keys and drag cancellation. Confirm a slow initial HTTPS descriptor does not displace a healthy relay. Investigate disconnects separately.
- Verify the mobile WebView path independently on iOS and Android. Keep its existing transport until the device matrix passes. Separate transport encryption from a decision about end-to-end encryption and key distribution.

## 2. Make shared control safe

Use one capture with independent viewing and observation grants. Bind observations to session, display geometry, capture time and control generation. Reject stale actions at the final input driver, including MCP and untargeted actions. A slow model must never block viewing.

A deliberate human action starts takeover. Stop further agent events, cancel running actions, release held input and only then deliver human input. Pointer motion alone does not take over. Suppress agent observations during private entry. Require explicit return and a new observation. Invalidate old grants on reconnect and restart. Prove this during a long paste, drag, multi-step action and two competing humans before enabling agent control. Compare task accuracy and observe-to-result timing with the existing screenshot path.

## 3. Resume work safely

Use the private SDK and offline restore points behind explicit project selection. Preview included working files and bounded session context, excluded paths, size and conflicts. Keep credentials, Git internals, caches and dependencies local. Add scoped server commands and shared client state before exposing backup, restore, cancel and disconnect on clients. No automatic uploads by default.

Validate create, list lag, ambiguous replies, revisions and deletion against a disposable drive with synthetic bytes. Restore into a second workspace, preserve competing uncommitted edits, interrupt each phase and compare bytes after recovery. Stage restores before replacement and keep a rollback copy. Reject cleanup when identity or revision is uncertain.

## 4. Complete operator workflows

- Test voice corrections before dispatch, while a worker is running and after a lost reply. Use steering only where the provider supports it. Show queued or uncertain delivery and never retry an uncertain mutation automatically.
- Compare Ankra responses with the typed service in a disposable repository. Check missing and read-only credentials, explicit cancellation, add, reorder, removal and stale queue refresh. Train admission can merge a PR. Keep live mutations separate from validation of read access.
- Require installed CI and client acceptance on the exact revision. Roll back by disabling WebRTC and retaining relay access, stopping new drive operations without deleting restore points, and reverting dependent clients before their server contracts.

## 5. Extend to spatial clients

Validate provision, wake, reconnect and teardown through the Omarchy operator before exposing a one-action launcher. Bring up the Quest floating panel first, then the compact captions and approval HUD, gesture-to-hotkey mappings and explicit input ownership. Test physical devices before promising support for glasses. Evaluate video embodiment before spatial avatars. Keep parked browser controls separate from hands-free voice. Treat high-refresh streaming and alternative transports as experiments until measured on hardware.
