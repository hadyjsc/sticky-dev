# StickyDev {{VERSION}}

Released {{DATE}}

{{NOTES}}

## Installers

| File | Size | SHA-256 |
| --- | --- | --- |
| `{{MSI_NAME}}` | {{MSI_SIZE}} | `{{MSI_SHA256}}` |
| `{{NSIS_NAME}}` | {{NSIS_SIZE}} | `{{NSIS_SHA256}}` |

Verify a download in PowerShell before running it:

```powershell
Get-FileHash .\{{MSI_NAME}} -Algorithm SHA256
Get-FileHash .\{{NSIS_NAME}} -Algorithm SHA256
Get-AuthenticodeSignature .\{{MSI_NAME}} | Format-List Status, SignerCertificate, TimeStamperCertificate
Get-AuthenticodeSignature .\{{NSIS_NAME}} | Format-List Status, SignerCertificate, TimeStamperCertificate
```

Both hashes must match the table above. `SHA256SUMS.txt` in the release assets lists the same hashes. Both Authenticode signatures must show `Valid` with a timestamp countersignature.

## Install and upgrade

- The NSIS setup executable installs for the current user without elevation.
- The MSI package installs for all users and prompts for elevation.
- Installing a newer version over an older one keeps `%APPDATA%\dev.stickydev.desktop\` (database, attachments, and backups). Database schema upgrades run on first launch and save a pre-migration snapshot in `backups\`.
- The installers are signed with the release certificate. SmartScreen reputation depends on the publisher certificate and release history; a new certificate or brand-new release can still show a reputation prompt even when the Authenticode signature is valid.

## Automatic updates

StickyDev checks the published update manifest (`latest.json`) when it starts and from Settings. When a newer signed release is available:

1. Review the version and release notes, then choose **Download update** or **Not now**.
2. StickyDev downloads the installer, checks its updater signature against the public key in the app, and shows progress.
3. Review the ready confirmation and choose **Install and restart** or **Not now**.
4. Before install, StickyDev validates the database and saves a `pre-update` snapshot in `backups\`, then closes and hands off to the installer.
5. On first launch of the new version, the normal pre-migration snapshot and schema migrations run. Settings and data in `%APPDATA%\dev.stickydev.desktop\` stay in place.

Each release publishes `latest.json` and `.sig` files for the MSI and NSIS installers next to the installers and checksums. A build without an updater public key and endpoints shows that updates are not configured and disables the update check.
