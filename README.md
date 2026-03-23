# VibePilot (Final)

This is a chat-style AI web app that can control Spotify:

- Connect to Spotify with OAuth
- Create playlists
- Add top tracks to a playlist
- One-click Magic Modes (Study, Workout, Party, Chill)
- Taste DNA analysis (profile, artists, genres)
- Weekly Drop (auto-build 4 fresh mode playlists)
- Trending Finder (discover mood playlists by country)
- Friend Battle (compare taste overlap with a friend)
- Share tools (copy last result + downloadable Taste DNA card)
- Profiles (set username + persistent saved history)
- Referral system (invite link, click and signup tracking)
- Leaderboard (top taste match scores)
- Public landing page with waitlist signup
- Smooth onboarding, quick command chips, and live player status
- Reliability fallback if model parsing fails
- Pause/resume playback (requires active Spotify device)
- Parse natural-language commands with OpenAI (optional)

## 1) Setup

```bash
cd "R:\Spotify-AI-Assistant"
copy .env.example .env
```

Open `.env` and fill:

- `SPOTIFY_CLIENT_ID`
- `SPOTIFY_CLIENT_SECRET`
- `SPOTIFY_REDIRECT_URI` (keep `http://localhost:3000/api/spotify/callback`)
- `OPENAI_API_KEY` (optional, but recommended)

## 2) Spotify developer app config

Create an app in Spotify Dashboard and add this Redirect URI:

`http://localhost:3000/api/spotify/callback`

## 3) Run

```bash
npm install
npm run dev
```

Open:

`http://localhost:3000`

Landing page:

`http://localhost:3000/landing`

## Windows EXE

Build launcher executable:

```bash
npm run build:exe
```

Output file:

`dist/VibePilot.exe`

Download endpoints:

- `http://localhost:3000/download/exe`
- `http://localhost:3000/download/source`

## Commands to try

- `create playlist Night Drive`
- `add songs to playlist`
- `study mode`
- `workout mode`
- `party mode`
- `taste dna`
- Use the sidebar for `Weekly Drop`, `Trending Finder`, and `Friend Battle`
- Use sidebar profile tools for username, invite link, leaderboard, and history
- `pause music`
- `play music`

## Notes

- Playback endpoints can fail if there is no active Spotify device.
- Without `OPENAI_API_KEY`, local fallback intent parsing is used.
