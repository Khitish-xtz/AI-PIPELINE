# ClipsAI — Cloud Daily AI Cartoon Shorts (Hindi + English)

Generates **AI cartoon story-animation YouTube Shorts** on trending/interesting topics in **Hindi and English** and uploads them daily via **GitHub Actions** — your PC does no rendering.

## What each daily run does (on GitHub's servers)

1. Fetches trending signals (Google Trends IN, Hindi Wikipedia, Hacker News) and picks non-repeating topics using committed `data/history.json`.
2. Uses **Gemini API** to write a 40–60s cartoon story/explainer (hook, 12–16 scenes, characters, emotions, actions, popups, SFX, CTA) in Hindi and English.
3. Generates voiceover with **free Edge TTS** (`hi-IN-MadhurNeural` / `en-IN-PrabhatNeural`) + word-level timings for captions and lip-sync.
4. Renders **1080×1920 cartoon videos** with **Remotion** (SVG characters, lip-sync, actions, scene backgrounds, camera moves, popups, procedural music/SFX, word-by-word captions).
5. Optionally uploads both to **YouTube** via the YouTube Data API v3 (OAuth), logging results to `data/upload-log.jsonl`.
6. Uploads MP4s as workflow artifacts and commits dedupe history back to the repo.

> Based on the open-source `AI-Shorts-Factory` Remotion cartoon engine, adapted for trending topics, Hindi + English, free TTS, and daily cloud automation.

## Cloud setup (zero local load)

1. Create a GitHub repository and push `D:\CLIPSAI` to it (include `package-lock.json`, `.github/workflows/daily-shorts.yml`, `config/config.json`, `data/history.json`).
2. In repo **Settings → Secrets and variables → Actions**, add:
   - `GEMINI_API_KEY` (required; [Google AI Studio](https://aistudio.google.com/apikey))
   - For YouTube uploads: `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN` (see below)
3. **Settings → Actions → General → Workflow permissions**: set **Read and write permissions**.
4. Optional: add a repository variable `YOUTUBE_PRIVACY_STATUS` = `private` (default) | `unlisted` | `public`.
5. Run **Actions → Daily Cartoon Shorts (Hindi + English) → Run workflow** with `dry_run=true` first, download the MP4 artifacts, and review quality.
6. To enable daily uploads: add the three `YT_*` secrets and set `YOUTUBE_PRIVACY_STATUS` to `public` when ready. The scheduled run (`03:30 UTC` = `09:00 IST` daily) then renders and uploads Hindi + English Shorts automatically. If `YT_*` secrets are missing, scheduled runs safely stay preview-only.

### Getting YouTube OAuth credentials (one time)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project, enable **YouTube Data API v3**, and create an **OAuth client ID** of type **Desktop app**.
2. Locally: `Copy-Item .env.example .env`, put `YT_CLIENT_ID` and `YT_CLIENT_SECRET` in `.env`, then run `npm run auth:youtube` and approve with the channel you want to post to.
3. Save the printed refresh token as GitHub secret `YT_REFRESH_TOKEN`.
4. New/unverified Google Cloud projects may have YouTube upload/audit restrictions; keep videos `private` until reviewed.

## Configuration (`config/config.json`)

- `channel.language`: `both` (default), `hi`, or `en`
- `channel.categories` / `channel.targetSecondsMin` / `targetSecondsMax`: topics and 40–60s Shorts length
- `tts.edgeVoiceHi` / `tts.edgeVoiceEn`: free Edge TTS voices
- `publish.enabled`: `false` by default; GitHub Actions uses `PUBLISH_ENABLED=true` only in publish mode
- `publish.youtube.privacyStatus`: `private` by default (override via `YOUTUBE_PRIVACY_STATUS`)
- `trends.sources`: `google_trends`, `hindi_wikipedia`, `hacker_news`

## Local runs (optional, only for testing)

```powershell
cd D:\CLIPSAI
npm install
python -m pip install edge-tts
Copy-Item .env.example .env   # set GEMINI_API_KEY for real scripts

# No API keys, no render (wiring test)
node scripts/run.mjs --mock --no-render --language en
node scripts/run.mjs --mock --no-render --language hi

# Real preview (renders locally; use GitHub Actions instead for daily runs)
node scripts/run.mjs --mode=preview --language both
```

Outputs: `out/*.mp4` + `.json`. Diagnostics: `npm run doctor`. YouTube auth helper: `npm run auth:youtube`.

## Notes

- This is **cartoon animation** (Remotion SVG characters/scenes), not a stock-footage slideshow.
- Review generated videos before making them public: trend relevance and factual accuracy depend on the LLM, and YouTube requires disclosure of synthetic/AI-generated content (`disclosedSyntheticMedia: true` is set).
- GitHub-hosted runners get monthly free minutes (private repos: 2,000 min/month; public repos: unlimited), enough for two ~50s Shorts per day.
