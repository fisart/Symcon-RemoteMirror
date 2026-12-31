# RemoteSync 1.15.0 administration

This page records the original administration release. See the [RemoteSync 1.24.0 administration guide](administration-1.24.0.md) for the current wizard, explorer, and receiver status.

## Install and configure

1. Export the current configuration. Preserve the sender history and receiver data directories according to the existing backup guide. For a test sender connected to a production destination, drain pending work and pause capture before testing an upgrade.
2. Verify the reviewed release on GitHub. Update the existing library via Symcon Module Control. Verify version 1.15.0, build 0, and instance status. Update authorized receivers before testing their new tree and health operations. Older receivers still accept normal mirror deliveries.
3. In the sender’s module form, choose the existing Secrets and main Portal instances and enable web administration. Apply the instance settings. Use **Add to Main Portal** after signing in, or the existing Portal registration action in the module form. The **Main Portal** link uses the configured Portal. Use the same HTTPS origin for the Portal and RemoteSync.
4. Begin staged testing with **Idle receiver check interval** set to 0 if checks should remain off until the rest of the configuration is verified. The default is 60 seconds of idle time. Supported settings are 0 or 30–3600 seconds. The timer checks for due work every five seconds and sends at most one probe per tick.

## Verify

- Verify the RemoteSync entry in the main Portal, direct-link passkey sign-in, return navigation and expired-session handling. Confirm that unauthenticated requests cannot read configuration, tree or status data.
- Open and refresh Connections, switch tabs, then expand a local branch. These actions make zero receiver requests. Click **Browse remote folders** or look up a remote object ID to test an intentional receiver metadata request. Exact-ID results show the path below the configured scope. Name search covers the currently loaded rows.
- Stage selected variables and review Administration. Drain and pause before saving. Choosing a remote target for an existing source root reassigns the whole root pair. Remote validation rejects ambiguous paths and conflicting objects during a move. The receiver continues to enforce ownership during delivery.
- Leave an enabled sender idle with an established route and inspect **Last receiver check** after its idle interval elapses. Repeat with the dashboard closed. Deliver a sample update and verify that **Last acknowledged delivery** changes independently. Starting from an unknown receiver or queue leaves the check unknown.
- If the receiver capability is unavailable, verify that saved configuration and ordinary delivery remain usable. Compare delivery latency and backlog before and after enabling tree browsing and idle checks.

## Recover

If a release needs to be rolled back, pause and drain where possible, verify the approved previous revision on GitHub, and use Symcon Module Control. An older release does not recognize the new `IdleCheckInterval` configuration property. If restoring settings to an older release, use the pre-upgrade configuration export. Keep the existing instances, history journals and mirror identities.
