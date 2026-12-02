# Published laptop release (automatic updates)

This folder is filled ONLY by `build-signed-release.ps1 -Publish` on the build PC (the PC that holds the
company code-signing certificate). Do not edit, copy or re-save these files by hand: each laptop checks
every file's SHA-256 against `manifest.json` and its signature against the pinned company certificate,
and refuses the update if either does not match. Git treats this folder as binary (`.gitattributes`), so
line endings are never changed.

- `manifest.json`: the release number and the SHA-256 and size of each file.
- The signed `USAIndiaCFO-Setup.ps1`, `UIC-Launch.ps1`, `UIC-ActivityWatch-Bridge.ps1` and
  `trust-company-cert.ps1`, and the signed `USAIndiaCFO-Training-Setup.exe` (the dashboard's download).

Laptops read it through `GET /api/seb/device-release` (lib/deviceRelease.ts). Until a release is published
here, that route answers `{ "version": null }` and laptops keep their installed release.
