# RemoteSync connection controls

This page describes the 1.16-era controls. See the [RemoteSync 1.24.0 administration guide](administration-1.24.0.md#maintain-a-route) for the current Folder pairs and Variables views.

Open **Connections → Manage targets, folders and selections**. Starting with 1.17.0, **Manage route** also opens that editor for the selected route shown in the map and matrix. Connections is the single place to edit targets, root pairs and variable selections. The Connections summary and idle receiver check schedule remain independent of the editor.

1. Add or edit the remote target using the folder name, existing Secrets key, remote script root ID and remote Secrets ID. Stage the target, drain and pause, then save. **Verify saved companion** uses the existing console setup operation and can create the receiver on the saved target. It runs only when explicitly requested.
2. Use **Browse installation**, **Browse remote folders**, or search by object name or exact ID. The picker can find an object before it belongs to a mapping. Select **Use as source** and **Use as target**, then stage the folder pair. These controls select existing Symcon objects. Use the Symcon console to create categories or instances. Existing numeric IDs can also be entered directly.
3. Choose a source root to list its eligible variables. Filter by name, ID or selection flag. The editor has Sync, Full History, Immediate, Reverse Action and Delete Remote, plus the console's all/none controls for Sync, Full History, Reverse Action and Delete Remote. Batch commands apply to the selected root, including rows hidden by the filter. Save all staged changes after reviewing the draft.

Remote search and browsing require a configured receiver running 1.16.0 for installation-wide picker access. Existing senders and receivers can continue ordinary mirroring during a staggered update. The receiver still checks ownership when it receives a delivery. Use separate saves for changes to a connection and to its destination paths. The web editor rejects a target rename while roots are assigned because target names are part of mirror identity.

Verify the feature on a test route first. On a fresh Connections page, confirm that no remote request is made until browsing, searching, verifying a companion or saving changed paths. Check that a folder outside the mapped roots can be found by ID. Save a harmless test mapping and confirm the console and HTML show the same root IDs and flags. Leave production routes in their previous state.

Publish approved changes to GitHub and update through **Symcon Module Control**. See the [administration guide](administration-1.15.0.md) for Portal setup, passkey verification and rollback.
