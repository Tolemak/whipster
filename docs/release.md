# Release

[Polska wersja](release.pl.md) · [↑ README](../README.md)

A tag that starts with `v` runs the [release workflow](../.github/workflows/release.yml). It builds the installers and makes a draft release. The tag is public at once, the installers only after you publish the draft.

The examples use version `0.2.0`.

## Before the tag

1. Set the same version in `package.json`, `package-lock.json`, `electron/usage.ts` and `bridge/whipster-mcp.mjs`. File names come from `package.json`, the release title from the tag. The workflow does not compare them.
2. In [CHANGELOG.md](../CHANGELOG.md) change "Unreleased" to the version and date.
3. Run the checks. The release workflow does not run lint or tests.

   ```sh
   npm ci
   npm run lint
   npm run typecheck
   npm test
   ```

4. Build the installer for your system and start the app once. On Windows:

   ```sh
   npm run package
   node scripts/smoke.mjs release/win-unpacked/Whipster.exe
   ```

   The smoke test uses a temporary data folder. On Windows and macOS the packaged app still sets itself to start with the system, from the `release` folder. Start your installed Whipster afterwards to put its own entry back, or remove the entry in the system settings.

5. Merge to `main` and wait until CI passes there.
6. To check Linux without a release, run the [Linux build](../.github/workflows/linux-build.yml) workflow by hand. It starts the AppImage without a display and with the sandbox on, and keeps the file with its checksum for 7 days.

## Tag

```sh
git switch main
git pull --ff-only
git tag -a v0.2.0 -m "Whipster 0.2.0"
git push origin v0.2.0
```

The workflow builds on Windows, macOS and Linux and starts each app once. On macOS it starts only the Apple silicon build. If one system fails, there is no draft.

For a temporary fault, run the failed jobs again. If the code must change, delete the tag and any draft, fix `main` and tag again. Never move the tag of a published release: make a new version.

## The draft

It should have five files:

| File | For |
| --- | --- |
| `Whipster-0.2.0-win-x64.exe` | Windows x64 |
| `Whipster-0.2.0-mac-arm64.dmg` | macOS, Apple silicon |
| `Whipster-0.2.0-mac-x64.dmg` | macOS, Intel |
| `Whipster-0.2.0-linux-x86_64.AppImage` | Linux x64 |
| `SHA256SUMS.txt` | checksums of the four files above |

GitHub adds the source archives and writes the notes from merged pull requests. Before you publish:

1. Check that `SHA256SUMS.txt` has four lines and does not list itself.
2. Download an installer, [verify it](#verify-a-download), install it and start it.
3. Replace the notes with the section from the changelog. Say which systems you tried on a real computer.
4. Add the warnings below, then publish.

## Warnings on first start

The installers have no signature from a known publisher, so each system reacts in its own way. Verify the file before you go past a warning.

- **Windows**: SmartScreen may stop the installer. Choose **More info**, then **Run anyway**.
- **macOS**: the first start is blocked. Open the app once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**. The app has only an ad-hoc signature, without an Apple developer account.
- **Linux**: there is usually no warning. Make the file executable: `chmod +x Whipster-0.2.0-linux-x86_64.AppImage`. If your system blocks the Chromium sandbox, as newer Ubuntu versions do, the app runs without it: add [an AppArmor profile](headless.md#the-sandbox-on-ubuntu).

## Licences

The app has two licence files in its resources folder: `LICENSE` for Whipster and `licenses.md` for the libraries in the panel, such as React.

- **Windows**: `resources` in the folder where Whipster is installed.
- **macOS**: `Whipster.app/Contents/Resources`. In Finder, right-click the app and choose **Show Package Contents**.
- **Linux**: `resources` inside the AppImage. `./Whipster-0.2.0-linux-x86_64.AppImage --appimage-extract` unpacks it to `squashfs-root/resources`.

## Verify a download

Download the installer and `SHA256SUMS.txt` from the same release into one folder.

Windows, in PowerShell:

```powershell
Get-FileHash .\Whipster-0.2.0-win-x64.exe -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

macOS:

```sh
shasum -a 256 Whipster-0.2.0-mac-arm64.dmg
cat SHA256SUMS.txt
```

Compare the result with the line for your file. Upper and lower case do not matter.

Linux:

```sh
sha256sum --ignore-missing -c SHA256SUMS.txt
```

It should print the file name and `OK`.

If the sums differ, delete the file and download it again. A matching sum means the file is the one from the release. It does not prove who made it, because the sums are on the same page.
