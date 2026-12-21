# Private phone backups

JBLD can back up a single primary phone to a private host. The phone remains usable offline. Each successful upload creates a verified, compressed version of the JSON export. The first verified export supplies the personal library for other devices. The public website never contains that library, any backup or the pairing key.

A **baseline** is the exact original phone export pinned by the host. Future backups contain edits made after that export. They do not change the baseline. There is no live two-way merge, automatic pruning or deletion from the phone.

## First copy

1. Open the existing JBLD installation in the usual phone browser profile. Confirm your history, one edited algorithm and a familiar memo word. Resolve any unsaved or missing history warning first.
2. Use **Menu → Backup → Export backup**. Keep that JSON on your phone. A workbook alone omits solve history and settings.
3. Transfer a copy privately to a directory outside the checkout. On the host, run the verifier with Node 22 and the website dependencies installed. The commands below assume the repository root and a private directory.

```bash
umask 077
export JBLD_HOME="$HOME/homelab/jbld"
mkdir -p "$JBLD_HOME"
node website/scripts/verify-phone-backup.cjs "$JBLD_HOME/phone.json"
node homelab/phone.cjs pin "$JBLD_HOME" "$JBLD_HOME/phone.json"
node homelab/phone.cjs status "$JBLD_HOME"
```

The verifier restores into an isolated in-memory PGlite database, checks solve and practice identities, compares every authored library field and ordered alternate, checks memo and drill data and simulates a seed refresh. It prints counts and a digest. Review the number of differences from the shipped library. A file identical to the defaults, an incomplete export or a failed restore cannot silently initialise the archive. Retain the original for investigation if verification fails.

Only the local command can pin the first copy. The receiver cannot replace the pin. It accepts full version 4 JSON files up to 192 MiB, stores private gzip files with SHA-256 names, verifies them before acknowledging, and rejects uploads when the free-space reserve or storage budget would be exceeded. The default reserve and budget are each 2 GiB. File permissions and the private network protect access. Compression does not encrypt the archive. Use a private POSIX filesystem with hard links and directory sync, conventional disk encryption where appropriate, and another independent backup of the archive.

## Private receiver

Use [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) to route private HTTPS traffic to a loopback-only receiver. Only the configured Tailscale login, app origin and a valid device key can access the API. Keep port 8743 on loopback, use Serve inside the tailnet and leave public sharing disabled. The SSL hostname must match the configured host, including any custom port.

On a new host with Tailscale running, create a private configuration once. Never commit this file or paste its contents into chat. These commands assume the owner of the host is also the phone user.

```bash
node - <<'NODE'
const { execFileSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const { join } = require("node:path");
const status = JSON.parse(execFileSync("tailscale", ["status", "--json"]));
const config = {
  login: status.User[status.Self.UserID].LoginName,
  host: status.Self.DNSName.replace(/\.$/, "") + ":8743",
  origin: "https://joshtomlin.github.io",
  token: randomBytes(32).toString("base64url"), port: 8743
};
writeFileSync(join(process.env.JBLD_HOME, "receiver.json"), JSON.stringify(config), { flag: "wx", mode: 0o600 });
NODE
node homelab/receiver.cjs "$JBLD_HOME"
```

Keep that process running under a service manager. From an authorised shell on the host, enable the private route.

```bash
sudo tailscale serve --bg --https=8743 http://127.0.0.1:8743
tailscale serve status
```

## Pairing

Open the private HTTPS address shown by Serve in the phone browser. Copy the pairing line into **JBLD → Backup → Homelab**. The line contains a credential. Paste it directly in JBLD and never open it as a URL.

- **Enable phone backups** checks for a matching library, sufficient history and explicit consent. A conflicting device cannot replace the phone library. Later edits are stored in additional snapshots.
- **Use phone library only** installs the pinned library on an empty or unchanged bundled installation. It preserves existing solves and refuses to overwrite conflicting edits. It does not enable uploads.
- **Back up now** checks the current data. A verified timestamp appears after the receiver confirms the file digest and byte count. Repeating an unchanged backup skips the upload.
- **Disconnect** stops future automatic uploads. It leaves the protected library and saved files in place. Rotate the private key on the server and restart the receiver to revoke all copies of a pairing key.

The browser coalesces changes while JBLD is open. It waits for active attempts, restores and local saves and retries temporary failures. Browser suspension can delay an upload. Reopening checks for changes. Use the last verified time to decide whether another independent export is needed.

## Recovery

List snapshots under `$JBLD_HOME/snapshots`. Use the desired filename's 64-character digest or the special name `baseline`. Extract to a **new** file.

```bash
node homelab/phone.cjs extract "$JBLD_HOME" baseline "$JBLD_HOME/recovered.json"
node website/scripts/verify-phone-backup.cjs "$JBLD_HOME/recovered.json"
```

Copy the verified JSON to the target device. Export the current state separately before using **Backup → Restore backup**. Restoring replaces session history. A phone-library-only setup is sufficient if you just want algorithms and words on a new device.

### When only a session summary opens

Keep the original browser profile and any existing backups. Leave JBLD idle, avoid resetting or reinstalling, and use **Backup → Save recovery file**. If the installed build cannot start or export, open the site's `recovery.html` page in the same browser and profile. Choose **Prepare copy → Save recovery file**. Check Downloads before closing anything.

The private recovery file contains JBLD browser records and a read-only copy of the available database files. It can contain deleted rows and pairing credentials. Keep it off public file shares and out of Git. No automatic upload takes place. A copy cannot include changes held only in another window's memory. A warning about missing files means the copy is partial.

Inspect only a trusted personal capture on a private machine with the website dependencies installed. The inspector opens a disposable in-memory database and prints counts. The optional extraction creates a new private file of selected database rows. Keep the original capture for the separate browser records and queues.

```bash
node website/scripts/inspect-recovery.cjs "$CAPTURE"
node website/scripts/inspect-recovery.cjs "$CAPTURE" --extract "$JBLD_HOME/rows.json"
```

Compare the dates and counts before choosing a full backup. **Restore backup** rejects raw recovery files. When the session table is empty and only a summary survived, restore checks the known sessions and solves, asks for confirmation, restores just session history and replays queued edits. Practice history, the library, memo reviews, drills and settings come from the device. Normal full restores still replace the sections in the selected file.


If the phone has only a count and a last timestamp for missing older records, start with the most complete export you have. Save a fresh recovery file and check Downloads before selecting **Restore backup**. JBLD can offer to resume with fewer records when the export matches this device, every populated session has older recordings, and all known solve IDs are accounted for. The confirmation shows the gap and counts queued solves once. Cancel to keep looking for a more complete export. Accepting cannot reconstruct the missing turns.

An old numbered session becomes one or more Sydney-dated sessions after its full data loads. During recovery those dates are a temporary view of the available solves. JBLD keeps the original summary and pending changes for the restore checks. After recovery, reopen JBLD, verify History and the library, then export a new backup. Keep the earlier copies too.
