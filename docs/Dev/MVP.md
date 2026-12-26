<style> pre { background-color: #f6f8fa; border-radius: 0.375rem; padding: 1rem; overflow: auto; } code { font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace; font-size: 0.875rem; } .hljs-keyword { color: #d73a49; } .hljs-string { color: #032f62; } .hljs-comment { color: #6a737d; } .hljs-function { color: #6f42c1; } .hljs-number { color: #005cc5; } .hljs-operator { color: #d73a49; } .hljs-class { color: #6f42c1; } .hljs-title { color: #6f42c1; } .hljs-params { color: #24292e; } .hljs-built_in { color: #005cc5; } blockquote { border-left: 4px solid #dfe2e5; padding-left: 1rem; color: #6a737d; margin-left: 0; margin-right: 0; } table { border-collapse: collapse; width: 100%; margin-bottom: 1rem; } table, th, td { border: 1px solid #dfe2e5; } th, td { padding: 0.5rem 0.75rem; } th { background-color: #f6f8fa; } </style>

Notesnook Android Fork: MVP Architecture
========================================

Objective
---------

Retain the Notesnook Android interface and rich-text editor while making the app **local-first, usable without an account, and independent of any network storage provider**. Add optional encrypted remote sync that preserves note history without requiring real-time collaboration or automatic conflict merging. The first transport set is WebDAV, FTP, SFTP, and FTPS.

This document defines architectural boundaries and expected behavior. It does not prescribe changes to specific classes, files, or existing Notesnook internals.

1. Local-first storage

----------------------

* **Use the local vault as the app’s primary data store.** The editor, note list, search, and version history read from and write to the local vault. They do not call a remote storage provider directly.

* **Make local-only mode the default.** On first launch, users can continue straight into the local vault and create, edit, search, and restore notes without signing in, configuring storage, or having an internet connection. The welcome screen offers optional remote-storage setup and never requires a Notesnook cloud account.

* **Make sync opt-in and reversible.** Users can connect an existing local vault to remote storage later. Disabling sync or losing connectivity must not block editing or remove locally available notes.

* **Separate sync logic from storage transport.** A sync coordinator exchanges versions through a common storage adapter. Support WebDAV, FTP, SFTP, and FTPS in the MVP. Keep room for additional adapters.
2. Version history and sync

---------------------------

Give each note a stable ID. At each committed save—not on every keystroke—create an immutable revision with a unique revision ID, the note ID, a creation timestamp, and a parent revision ID where applicable. A revision also references any attachments it needs.

Sync exchanges missing revisions and attachments rather than overwriting a shared note file. Transfers must be safe to retry, and a revision should not be shown as fully available until its required content and attachments are present.

* **Default view:** Show the newest branch head by timestamp, with a deterministic tie-breaker. A branch head is a revision with no known successor. Device clocks can disagree, so timestamps determine display order, not revision ancestry.

* **Divergent edits:** If two devices edit the same earlier revision offline, keep both branches and indicate that an alternate version exists. Do not merge or silently discard either branch.

* **Restore:** Restore an older version by creating a new revision with its content. Do not rewrite history.

* **Delete:** Sync deletion as a versioned marker, not as immediate removal of remote files. If deletion and editing happen independently, retain both outcomes and surface the divergence. Permanent deletion and history pruning are outside the MVP.
3. End-to-end encryption and remote vault discovery

---------------------------------------------------

When sync is enabled, encrypt revisions, attachments, and sensitive metadata on the device before upload. Keep titles, tags, and other sensitive fields out of plaintext filenames and indexes. Use established cryptographic libraries rather than a custom encryption design.

The remote storage setup detects the flow from the storage location instead of asking the user to choose: after "Check storage location", an existing key file means this device joins that vault, and no key file means a new vault is created here. The two flows remain strictly separated — creation is refused when a key file exists, joining is refused when it does not, and the UI only offers the detected path with an explicit notice. Creating a vault requires entering the vault passphrase twice: after upload, fetch and decrypt the remote key file using the confirmation entry before marking setup successful. Joining fetches the existing key file and verifies the supplied passphrase. Do not silently replace an existing vault.

Store a **passphrase-encrypted vault key file at a fixed path in the configured storage root**, for example `notes-vault-key.json`. A new device authenticates to the selected storage service, fetches the file directly, and prompts for the separate vault passphrase. The passphrase stays on the device; storage credentials only grant access to the remote files.

Use a randomly generated vault data key, protected by a key derived from the vault passphrase using a library implementation of Argon2id. For subsequent use, Android Keystore can hold a device-bound key that protects a locally stored copy of the vault data key.

Treat **creating a new remote vault** and **joining an existing vault** as separate actions. Creating writes the encrypted key file, reads it back, and verifies it with a second passphrase entry before setup succeeds. Joining requires an existing file and verifies its passphrase. If the key file is missing, unreadable, or does not match the expected vault, stop and report the problem rather than silently creating a replacement. Provide a way to back up the encrypted key file independently of the storage provider.

4. QR-based device pairing

--------------------------

Treat QR pairing as an alternative to entering the vault passphrase on a new device, not as a way to share a reusable password. An already unlocked device should transfer **access to the vault key**, not the passphrase itself.

1. The new device displays a short-lived, single-use pairing request as a QR code.
2. The unlocked device scans the request and asks the user to approve the transfer.
3. An authenticated pairing flow delivers the vault key encrypted for that specific receiving device. If pairing must work without network access, use a second QR code to carry the encrypted response rather than requiring a relay.
4. The receiving device protects its local copy of the vault key using Android Keystore. The pairing session is then invalidated.

Do not put a plaintext vault key, vault passphrase, or WebDAV password into a QR code. Configure WebDAV credentials separately on the new device. Pairing does not replace recovery: if no unlocked device remains, the user still needs the vault passphrase and a copy of the encrypted key file.

5. Delivery order and acceptance criteria

-----------------------------------------

Implement the **local vault and version history first**, then the encrypted sync format and WebDAV adapter. Ship passphrase-based setup before adding QR pairing so there is always a standalone setup and recovery path. Provide the same storage setup in the welcome flow and settings. The welcome screen always offers local-only entry. Support WebDAV, FTP, SFTP, and FTPS through the shared storage interface.

The MVP is complete when:

* A fresh install can enter the local app and create, edit, search, and restore notes in airplane mode without any account or remote configuration.
* A user can enable WebDAV, FTP, SFTP, or FTPS later and sync encrypted revisions and attachments between devices without changing how the editor saves notes.
* Independent offline edits survive sync, with one version shown by default and the other accessible in history.
* A new device can unlock the vault using either the separate passphrase or an approved QR pairing session.
* Disabling sync, losing connectivity, or encountering a missing remote key file does not prevent access to notes already available locally.
