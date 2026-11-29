# BitChord Open Audio Archive addon

A small Node.js 20+ BitChord addon that searches Internet Archive audio items and exposes playable source files only when the item metadata carries one of the allowlisted public-domain / Creative Commons licenses.

## Important rights note

Internet Archive is a hosting and discovery service, not a blanket license. This addon only lists items whose item-level `licenseurl` matches its explicit allowlist (CC0, Public Domain Mark, CC BY, or CC BY-SA versions listed in `server.mjs`). This is a conservative filter, not legal advice; check an item's license and attribution requirements before reuse. Items with missing or unsupported license metadata are excluded. It does not bypass DRM, paywalls, or access controls.

## Run locally

Requires Node.js 20 or newer. No API key or npm dependencies are required.

```sh
npm test
npm start
```

Then check:

- `http://localhost:8080/manifest.json`
- `http://localhost:8080/search?q=mozart`

Use the app's Sources → Add an addon and paste the deployed root URL or `/manifest.json` URL after hosting. `localhost` is only for local testing and will not work from your phone.

## Deploy on Render (free web service, subject to provider limits)

1. Create a GitHub repository and upload these files.
2. In Render, create a **New → Web Service** and connect that repository.
3. Runtime: Node. Build command: `npm install` (there are no external dependencies). Start command: `npm start`.
4. Deploy and wait for the service to become Live.
5. Open `https://YOUR-SERVICE.onrender.com/manifest.json` in a browser. It must show the JSON manifest.
6. Open `https://YOUR-SERVICE.onrender.com/search?q=mozart`. A successful request returns `{ "tracks": [...] }`; zero results can also be valid if no matching item passes the license/audio checks.
7. Paste `https://YOUR-SERVICE.onrender.com` into BitChord → Settings → Sources → Add an addon.

Do not publish secrets in the repository. This project does not need any API keys.

## Routes

- `GET /manifest.json` — BitChord manifest.
- `GET /search?q=...&quality=HIGH|LOW|LOSSLESS` — searches the Internet Archive and filters items by supported license and audio file availability.
- `GET /stream/{id}?quality=...` — rechecks the license and file before returning an absolute HTTPS download URL.

## Testing and limitations

`npm test` runs local contract tests with mocked Internet Archive responses. It verifies JSON shapes, allowlist filtering path, stream URL construction, and invalid IDs. It does **not** prove Internet Archive is currently reachable, guarantee every returned file is playable in every device codec, or test a deployed HTTPS host. Those checks must be run after deployment.

BitChord may request quality tiers. `LOSSLESS` prefers FLAC/WAV, while other tiers choose a common available file. The addon reports the actual file format rather than claiming that a lossy file is lossless.
