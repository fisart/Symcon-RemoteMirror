# RemoteSync 1.24.0 administration

## Install and open the dashboard

1. Confirm the approved release on GitHub. Use **Symcon Module Control** to update the existing `fisart/Symcon-RemoteMirror` library from `main` on sender and receiver systems. Verify the version, build and instance status after updating. Keep the existing instances, object IDs, configuration and history storage. [Release 1.24.0, build 0](https://github.com/fisart/Symcon-RemoteMirror/commit/4d522d4714173b3034b56fb6d8a64dfa62595ebf)
2. In the sender’s Symcon configuration, select the existing Secrets and main Portal instances and enable web administration. Register the page with **Add to Main Portal** if needed. Sign in with the existing Portal passkey on the same HTTPS origin. Open RemoteSync from the Portal and use **Main Portal** to return.
3. Choose a verified server connection from Password Manager’s **Symcon Systems Access Data**. **Own domain** and **IPMagic** use HTTPS with certificate and hostname verification. IPMagic may use `ipmagic.de` or `symcon.link`. Existing routes can retain their legacy Password Manager key names.

## Add a route

1. Open **Connections → Open setup → Add route**. Name the route and select the destination server.
2. In **Receiver setup**, select the remote category or instance where the wizard will place the RemoteSync Receiver. The wizard creates or reuses the companion during apply. Configure remote Secrets only if the route needs reverse actions.
3. In **Folder pair**, select the local source and remote destination. The receiver folder houses the companion. The destination folder receives the mirrored objects. **New folder** creates a category on the indicated server and selects it immediately. Choose the parent before creating it.
4. In **Variables**, select the variables to mirror. Filter by name or object ID. **Show object IDs** controls display, and ID search works with the numbers hidden.
5. In **Review**, resolve anything listed under **Problem / What to do**, then click **Apply route** once. An enabled sender stays enabled and schedules the initial value delivery automatically. A paused sender stays paused. The automatic start applies to **Add route**. Applying a separate staged configuration edit or restoring a backup still requires drained delivery and paused capture.

The explorer loads branches as needed and reuses loaded data. Use **Show object IDs** for the optional ID column. Exact-ID search reveals the matching object's path. Switching destination servers clears the remote folder selection and preserves the local source and selected variables.

## Maintain a route

Under **Connections → Open setup**, select the saved route. **Status** shows the route and receiver details. **Folder pairs** uses the explorer layout for both trees, including search, optional IDs and **New folder**. Click a matching folder row to select it, then stage the folder pair. Moving a root pair changes the destination for all its selected variables.

Open **Variables** and select the saved source folder to use the same per-variable flags as the Symcon form.

| Option | Effect |
| --- | --- |
| Sync | Mirrors the variable to the selected destination. |
| Full History | Retains each accepted update, including repeated values, until the receiver acknowledges it. |
| Immediate | Sends without the configured batching delay. Use it with Full History when both low latency and retention matter. |
| Reverse Action | Forwards an authorized action back to the source. It requires reverse access configured for the route. |
| Delete Remote | Stages removal of an owned remote mirror. Review the target before applying the draft. |

## Understand health and save blockers

**Last acknowledged delivery** records accepted delivery. **Last receiver check** records a separate sender-side probe. The sender probes when enabled and the route has been idle for the configured interval. The default is 60 seconds. Set 0 to disable probes or choose 30–3600 seconds.

From 1.25.0, a recent acknowledgement is evidence of reachability. A newer receiver failure or an active delivery retry takes priority. The sender also probes verified receivers that have no delivery lane. **Synchronization** reports an acknowledged variable count, unacknowledged items or a retry, independently of reachability. **Last synchronized variables** shows the time and a sample of source names and IDs from the last batch that carried accepted values. A successful receiver probe by itself provides no evidence of variable delivery.

The visible **Connections** page refreshes recorded status every 10 seconds. Opening, refreshing or leaving the dashboard open reads stored status from the sender. The dashboard never starts a receiver probe. Browsing a remote object tree is a separate, deliberate metadata request.

| Review result | What to do |
| --- | --- |
| Ordinary or Full History delivery is pending | Wait for both queues to drain, then use **Check again**. |
| Settings changed while the wizard was open | Apply or discard pending console changes as appropriate. Reopen the wizard when the saved configuration changed. |
| Receiver or destination folder cannot be found | Return to the named wizard step and choose the folder on the verified destination server. Object IDs are local to each installation. |
| The receiver cannot validate mappings | Update RemoteSync on the destination through Symcon Module Control, then use **Check again**. An older receiver can still accept ordinary deliveries while lacking the wizard capability. |

## Verify a route after an update

1. Use a dedicated test destination and one harmless source variable. Record its current value and confirm that the destination is empty. Confirm the sender is enabled and any explicitly paused routes will stay paused.
2. Apply once. Read the actual mirror value on the destination and match it to the original source value. Confirm **Last acknowledged delivery** advances and capture stays enabled without clicking **Sync** or **Resume capture**.
3. After the route is idle, confirm **Last receiver check** changes independently. To confirm the sender owns the schedule, leave the dashboard closed or observe its automatic status refresh without using any probe action.
4. Remove only temporary test objects and restore the test sender’s original capture state and configuration. Preserve existing receivers and unrelated routes.

For an older installation, see the [1.14.0 migration guide](upgrade-1.14.0.md). If a rollback is needed, verify the approved earlier release and use Symcon Module Control. Preserve the matching configuration export and history directories.
