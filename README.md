# NammaDhwani

Voice-first civic issue reporter for Bengaluru. Speak in Kannada, Hindi, Tamil or English, snap a photo, and get a formal BBMP-style complaint ticket, ward-officer details, duplicate clustering and a live map.

## Run (no keys needed)

```bash
docker compose up --build
# open http://localhost:3000
```

With no `GEMINI_API_KEY`, the app runs in **Zero-Key Demo Mode** (a badge shows in the UI): a deterministic keyword analyzer builds the ticket from the live transcript, or a default pothole template if there is none.

## Enable live AI (optional)

```bash
cp .env.example .env      # then set GEMINI_API_KEY=...
docker compose up --build
```

`/api/report` then sends the recorded audio (and photo, if any) as inline base64 to `gemini-2.5-flash` with a JSON response schema. If the Gemini call fails, it falls back to the demo analyzer instead of erroring.

## Try it

1. Tap **Indiranagar 100ft Rd**, then **Create complaint ticket**. The default pothole report lands within 100 m of seeded ticket `BBMP-2026-1042`, so it merges (`reportCount` goes up and a "merged" alert appears).
2. Tap **Koramangala 4th Block**, record or allow the live transcript to say "garbage", and it merges into `BBMP-2026-2317`.
3. Switch language to hear the confirmation in `kn-IN` / `hi-IN` / `ta-IN` (needs an OS/browser voice for that language; otherwise the browser default speaks it).

## Notes

- Tickets persist in `data/tickets.json` (seeded with 3 issues in Indiranagar, Koramangala, Jayanagar). `docker-compose.yml` mounts a named volume so they survive restarts; run `docker compose down -v` to reset to the seed.
- `data/wards.json` is illustrative demo data. Ward numbers, zones and officer contacts are placeholders. Replace with official BBMP data before real use.
- Microphone, camera capture and GPS need a secure context: `localhost` works, other hosts need HTTPS.
- Reverse geocoding uses the public OpenStreetMap Nominatim service, so keep usage light.
- Local dev: `npm install && npm run dev`. Check: `npm run build` (type + lint).

## Layout

```
app/page.tsx            single-screen UI
app/api/report/route.ts POST FormData -> Gemini or fallback -> ward match -> 100 m dedupe
app/api/tickets/route.ts GET all tickets
components/MapView.tsx  Leaflet map (client-only)
lib/analyze.ts          Gemini + deterministic analyzer
lib/store.ts, geo.ts    JSON store, ward lookup, haversine
data/                   tickets.json, wards.json
```
