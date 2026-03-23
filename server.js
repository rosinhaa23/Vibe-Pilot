const express = require("express");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const { exec } = require("child_process");
const dotenv = require("dotenv");
const OpenAI = require("openai");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const REDIRECT_URI =
  process.env.SPOTIFY_REDIRECT_URI || `http://localhost:${PORT}/api/spotify/callback`;

const sessions = new Map();
const pendingStates = new Map();
const dataDir = path.join(__dirname, "data");
const dataPath = path.join(dataDir, "store.json");
const db = {
  leads: [],
  users: {},
  referrals: {},
  battles: [],
};

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function ensureDataStorage() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dataPath)) {
    fs.writeFileSync(dataPath, JSON.stringify(db, null, 2), "utf-8");
  }
}

function loadDb() {
  ensureDataStorage();
  try {
    const parsed = JSON.parse(fs.readFileSync(dataPath, "utf-8"));
    db.leads = Array.isArray(parsed.leads) ? parsed.leads : [];
    db.users = parsed.users && typeof parsed.users === "object" ? parsed.users : {};
    db.referrals =
      parsed.referrals && typeof parsed.referrals === "object" ? parsed.referrals : {};
    db.battles = Array.isArray(parsed.battles) ? parsed.battles : [];
  } catch {
    fs.writeFileSync(dataPath, JSON.stringify(db, null, 2), "utf-8");
  }
}

function saveDb() {
  ensureDataStorage();
  fs.writeFileSync(dataPath, JSON.stringify(db, null, 2), "utf-8");
}

function getOrCreateUser(sessionId) {
  if (!db.users[sessionId]) {
    const referralCode = crypto.randomBytes(4).toString("hex").toUpperCase();
    db.users[sessionId] = {
      id: sessionId,
      username: `User-${sessionId.slice(0, 4)}`,
      referralCode,
      joinedAt: new Date().toISOString(),
      history: [],
      latestTasteDna: null,
      inviteClicks: 0,
      successfulReferrals: 0,
    };
    db.referrals[referralCode] = sessionId;
    saveDb();
  }
  return db.users[sessionId];
}

function buildReferralLink(user) {
  return `http://localhost:${PORT}/r/${encodeURIComponent(user.referralCode)}`;
}

function safeFileFromPublic(relativePath) {
  const absolute = path.join(__dirname, "public", relativePath);
  return absolute;
}

function getSpotifyAuthUrl(state) {
  const scope = [
    "user-read-private",
    "user-read-email",
    "user-read-playback-state",
    "user-modify-playback-state",
    "playlist-read-private",
    "playlist-read-collaborative",
    "playlist-modify-private",
    "playlist-modify-public",
    "user-library-read",
    "user-top-read",
  ].join(" ");

  const params = new URLSearchParams({
    client_id: process.env.SPOTIFY_CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope,
    state,
    show_dialog: "true",
  });

  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

async function spotifyTokenRequest(body) {
  const creds = Buffer.from(
    `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
  ).toString("base64");

  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${creds}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Spotify token error: ${err}`);
  }

  return response.json();
}

async function spotifyFetch(token, endpoint, options = {}) {
  const response = await fetch(`https://api.spotify.com/v1${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  if (response.status === 204) {
    return null;
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Spotify API error (${response.status}): ${text}`);
  }

  return response.json();
}

function ensureSession(req, res, next) {
  const sessionId = req.header("x-session-id");
  if (!sessionId || !sessions.has(sessionId)) {
    return res.status(401).json({ error: "Not connected to Spotify." });
  }
  req.sessionId = sessionId;
  req.session = sessions.get(sessionId);
  return next();
}

function ensureUserRecord(req, res, next) {
  const user = getOrCreateUser(req.sessionId);
  req.user = user;
  return next();
}

async function refreshTokenIfNeeded(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) {
    throw new Error("Session not found.");
  }

  const now = Date.now();
  if (now < session.expiresAt - 60_000) {
    return session.accessToken;
  }

  const refreshed = await spotifyTokenRequest({
    grant_type: "refresh_token",
    refresh_token: session.refreshToken,
  });

  session.accessToken = refreshed.access_token;
  session.expiresAt = Date.now() + refreshed.expires_in * 1000;
  sessions.set(sessionId, session);
  return session.accessToken;
}

function parseBasicIntent(prompt) {
  const text = prompt.toLowerCase();
  if (text.includes("pause")) return { action: "pause", args: {} };
  if (text.includes("resume") || text.includes("play music")) return { action: "play", args: {} };

  if (
    text.includes("study mode") ||
    text.includes("workout mode") ||
    text.includes("party mode")
  ) {
    const mode = text.includes("study")
      ? "study"
      : text.includes("workout")
      ? "workout"
      : "party";
    return { action: "magic_mix", args: { mode } };
  }

  if (text.includes("playlist") && (text.includes("create") || text.includes("make"))) {
    const afterCreate = prompt.match(/(?:create|make)\s+(?:a\s+)?(?:new\s+)?playlist\s+(?:called|named)?\s*["']?(.+?)["']?$/i);
    const name = afterCreate ? afterCreate[1] : "My VibePilot Playlist";
    return { action: "create_playlist", args: { name } };
  }

  if ((text.includes("add") || text.includes("put")) && text.includes("playlist")) {
    return { action: "add_top_tracks_to_playlist", args: { limit: 10 } };
  }

  return { action: "help", args: {} };
}

async function parseIntent(prompt) {
  if (!openai) {
    return parseBasicIntent(prompt);
  }

  const schema = {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "create_playlist",
          "add_top_tracks_to_playlist",
          "magic_mix",
          "taste_dna",
          "play",
          "pause",
          "help",
        ],
      },
      args: {
        type: "object",
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          limit: { type: "number" },
          mode: { type: "string", enum: ["study", "workout", "party", "chill"] },
        },
        additionalProperties: false,
      },
    },
    required: ["action", "args"],
    additionalProperties: false,
  };

  try {
    const response = await openai.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      input: [
        {
          role: "system",
          content:
            "You extract a Spotify control intent from a user message. Only return valid JSON that matches schema.",
        },
        { role: "user", content: prompt },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "spotify_intent",
          schema,
        },
      },
    });

    const parsed = JSON.parse(response.output_text);
    return parsed;
  } catch (_error) {
    // Reliability fallback: if model parsing fails, use deterministic local parser.
    return parseBasicIntent(prompt);
  }
}

function scoreTrackForMode(track, mode) {
  const p = track.popularity || 50;
  if (mode === "study") return p < 80 ? 3 : 1;
  if (mode === "workout") return p > 55 ? 3 : 1;
  if (mode === "party") return p > 65 ? 3 : 1;
  return 2;
}

function topArtistsFromTracks(tracks, limit = 5) {
  const counts = new Map();
  tracks.forEach((track) => {
    (track.artists || []).forEach((artist) => {
      counts.set(artist.name, (counts.get(artist.name) || 0) + 1);
    });
  });
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map((entry) => entry[0]);
}

async function buildMagicMix(token, mode = "chill") {
  const me = await spotifyFetch(token, "/me");
  const topShort = await spotifyFetch(token, "/me/top/tracks?limit=25&time_range=short_term");
  const topMedium = await spotifyFetch(token, "/me/top/tracks?limit=25&time_range=medium_term");

  const combined = [...(topShort.items || []), ...(topMedium.items || [])];
  const unique = new Map();
  combined.forEach((t) => {
    if (!unique.has(t.id)) unique.set(t.id, t);
  });

  const ranked = [...unique.values()]
    .sort((a, b) => scoreTrackForMode(b, mode) - scoreTrackForMode(a, mode))
    .slice(0, 30);

  if (!ranked.length) {
    throw new Error("No top tracks found to build a Magic Mix yet.");
  }

  const playlistName = `VibePilot ${mode[0].toUpperCase() + mode.slice(1)} Mix`;
  const playlist = await spotifyFetch(token, `/users/${me.id}/playlists`, {
    method: "POST",
    body: JSON.stringify({
      name: playlistName,
      description: `Auto-generated ${mode} playlist by VibePilot`,
      public: false,
    }),
  });

  await spotifyFetch(token, `/playlists/${playlist.id}/tracks`, {
    method: "POST",
    body: JSON.stringify({ uris: ranked.map((t) => t.uri) }),
  });

  const artistHighlights = topArtistsFromTracks(ranked, 4).join(", ");
  return {
    message: `Magic Mix ready: "${playlist.name}" with ${ranked.length} tracks.`,
    playlistUrl: playlist.external_urls.spotify,
    playlistName: playlist.name,
    artistHighlights,
  };
}

async function getTasteDna(token) {
  const topTracks = await spotifyFetch(token, "/me/top/tracks?limit=30&time_range=medium_term");
  const topArtists = await spotifyFetch(token, "/me/top/artists?limit=15&time_range=medium_term");

  const tracks = topTracks.items || [];
  const artists = topArtists.items || [];
  if (!tracks.length && !artists.length) {
    throw new Error("Not enough Spotify listening data yet.");
  }

  const avgPopularity =
    tracks.reduce((acc, track) => acc + (track.popularity || 50), 0) / (tracks.length || 1);

  const profile =
    avgPopularity > 70 ? "Mainstream energy" : avgPopularity > 55 ? "Balanced explorer" : "Deep curator";

  const topGenres = [...new Set(artists.flatMap((a) => a.genres || []))].slice(0, 5);
  const artistNames = artists.slice(0, 5).map((a) => a.name);

  return {
    profile,
    avgPopularity: Math.round(avgPopularity),
    topGenres,
    artistNames,
  };
}

async function createWeeklyDrop(token) {
  const modes = ["study", "workout", "party", "chill"];
  const created = [];
  for (const mode of modes) {
    const result = await buildMagicMix(token, mode);
    created.push({
      mode,
      name: result.playlistName,
      url: result.playlistUrl,
    });
  }
  return created;
}

function mapMoodToCategory(mood) {
  const m = (mood || "party").toLowerCase();
  if (m === "workout") return "workout";
  if (m === "chill") return "chill";
  if (m === "study") return "focus";
  return "party";
}

function normalizeArtist(name) {
  return (name || "").toLowerCase().trim();
}

async function compareFriendTaste(token, friendArtistsRaw) {
  const meData = await getTasteDna(token);
  const mine = new Set((meData.artistNames || []).map(normalizeArtist).filter(Boolean));
  const theirs = new Set(
    (friendArtistsRaw || [])
      .map((n) => normalizeArtist(n))
      .filter(Boolean)
  );

  const overlap = [...mine].filter((artist) => theirs.has(artist));
  const unionCount = new Set([...mine, ...theirs]).size || 1;
  const score = Math.round((overlap.length / unionCount) * 100);

  return {
    score,
    overlap: overlap.map((a) => a.replace(/\b\w/g, (c) => c.toUpperCase())),
    myTopArtists: meData.artistNames || [],
  };
}

async function executeAction(token, action, args) {
  if (action === "create_playlist") {
    const me = await spotifyFetch(token, "/me");
    const playlist = await spotifyFetch(token, `/users/${me.id}/playlists`, {
      method: "POST",
      body: JSON.stringify({
        name: args.name || "My VibePilot Playlist",
        description: args.description || "Created by VibePilot",
        public: false,
      }),
    });
    return `Created playlist "${playlist.name}".`;
  }

  if (action === "add_top_tracks_to_playlist") {
    const me = await spotifyFetch(token, "/me");
    const playlists = await spotifyFetch(token, `/users/${me.id}/playlists?limit=20`);
    if (!playlists.items.length) {
      return "No playlist found. Ask me to create one first.";
    }
    const targetPlaylist = playlists.items[0];
    const topTracks = await spotifyFetch(token, `/me/top/tracks?limit=${args.limit || 10}`);
    if (!topTracks.items.length) {
      return "I could not find top tracks to add.";
    }
    const uris = topTracks.items.map((t) => t.uri);
    await spotifyFetch(token, `/playlists/${targetPlaylist.id}/tracks`, {
      method: "POST",
      body: JSON.stringify({ uris }),
    });
    return `Added ${uris.length} top tracks to "${targetPlaylist.name}".\nOpen: ${targetPlaylist.external_urls.spotify}`;
  }

  if (action === "magic_mix") {
    const result = await buildMagicMix(token, args.mode || "chill");
    return `${result.message}\nTop vibe artists: ${result.artistHighlights}\nOpen: ${result.playlistUrl}`;
  }

  if (action === "taste_dna") {
    const dna = await getTasteDna(token);
    return [
      `Your Taste DNA: ${dna.profile}`,
      `Average popularity score: ${dna.avgPopularity}/100`,
      `Top artists: ${dna.artistNames.join(", ") || "N/A"}`,
      `Top genres: ${dna.topGenres.join(", ") || "N/A"}`,
    ].join("\n");
  }

  if (action === "pause") {
    await spotifyFetch(token, "/me/player/pause", { method: "PUT" });
    return "Paused playback.";
  }

  if (action === "play") {
    await spotifyFetch(token, "/me/player/play", { method: "PUT" });
    return "Resumed playback.";
  }

  return 'Try: "study mode", "workout mode", "party mode", "taste dna", "create playlist Night Drive", "pause", "play", or "add songs to playlist".';
}

app.get("/api/spotify/login", (req, res) => {
  if (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) {
    return res.status(500).json({ error: "Missing Spotify credentials in .env." });
  }

  const state = crypto.randomBytes(16).toString("hex");
  pendingStates.set(state, Date.now());
  const url = getSpotifyAuthUrl(state);
  return res.json({ url });
});

app.get("/api/spotify/callback", async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || !state || !pendingStates.has(state)) {
      return res.status(400).send("Invalid OAuth state.");
    }
    pendingStates.delete(state);

    const tokenData = await spotifyTokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
    });

    const sessionId = crypto.randomBytes(20).toString("hex");
    sessions.set(sessionId, {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: Date.now() + tokenData.expires_in * 1000,
    });

    return res.redirect(`/?connected=true&sessionId=${sessionId}`);
  } catch (error) {
    return res.status(500).send(`Spotify callback error: ${error.message}`);
  }
});

app.get("/api/spotify/me", ensureSession, async (req, res) => {
  try {
    const token = await refreshTokenIfNeeded(req.sessionId);
    const me = await spotifyFetch(token, "/me");
    return res.json({ id: me.id, displayName: me.display_name, email: me.email });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get("/api/spotify/player", ensureSession, async (req, res) => {
  try {
    const token = await refreshTokenIfNeeded(req.sessionId);
    const player = await spotifyFetch(token, "/me/player");
    if (!player) {
      return res.json({ isPlaying: false, hasDevice: false, track: null, artist: null });
    }
    const item = player.item || null;
    return res.json({
      isPlaying: !!player.is_playing,
      hasDevice: !!player.device,
      track: item?.name || null,
      artist: item?.artists?.map((a) => a.name).join(", ") || null,
      device: player.device?.name || null,
    });
  } catch (_error) {
    return res.json({ isPlaying: false, hasDevice: false, track: null, artist: null });
  }
});

app.post("/api/ai/command", ensureSession, ensureUserRecord, async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "Prompt is required." });
    }

    const intent = await parseIntent(prompt);
    const token = await refreshTokenIfNeeded(req.sessionId);
    const result = await executeAction(token, intent.action, intent.args || {});
    req.user.history.push({
      type: "command",
      prompt,
      result,
      action: intent.action,
      createdAt: new Date().toISOString(),
    });
    req.user.history = req.user.history.slice(-100);
    saveDb();

    return res.json({ intent, result });
  } catch (error) {
    return res.status(500).json({
      error: error.message,
      hint: "Playback commands need an active Spotify device.",
    });
  }
});

app.post("/api/ai/magic-mix", ensureSession, ensureUserRecord, async (req, res) => {
  try {
    const { mode } = req.body;
    const safeMode = ["study", "workout", "party", "chill"].includes(mode) ? mode : "chill";
    const token = await refreshTokenIfNeeded(req.sessionId);
    const result = await buildMagicMix(token, safeMode);
    req.user.history.push({
      type: "magic_mix",
      mode: safeMode,
      result,
      createdAt: new Date().toISOString(),
    });
    req.user.history = req.user.history.slice(-100);
    saveDb();
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get("/api/ai/taste-dna", ensureSession, ensureUserRecord, async (req, res) => {
  try {
    const token = await refreshTokenIfNeeded(req.sessionId);
    const dna = await getTasteDna(token);
    req.user.latestTasteDna = dna;
    req.user.history.push({
      type: "taste_dna",
      dna,
      createdAt: new Date().toISOString(),
    });
    req.user.history = req.user.history.slice(-100);
    saveDb();
    return res.json(dna);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/ai/weekly-drop", ensureSession, ensureUserRecord, async (req, res) => {
  try {
    const token = await refreshTokenIfNeeded(req.sessionId);
    const created = await createWeeklyDrop(token);
    req.user.history.push({
      type: "weekly_drop",
      created,
      createdAt: new Date().toISOString(),
    });
    req.user.history = req.user.history.slice(-100);
    saveDb();
    return res.json({ created });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get("/api/spotify/trending", ensureSession, async (req, res) => {
  try {
    const token = await refreshTokenIfNeeded(req.sessionId);
    const country = (req.query.country || "US").toString().toUpperCase();
    const mood = (req.query.mood || "party").toString().toLowerCase();
    const categoryId = mapMoodToCategory(mood);
    const payload = await spotifyFetch(
      token,
      `/browse/categories/${categoryId}/playlists?country=${encodeURIComponent(country)}&limit=8`
    );
    const items = (payload.playlists?.items || []).map((p) => ({
      name: p.name,
      url: p.external_urls?.spotify,
      owner: p.owner?.display_name || p.owner?.id,
    }));
    return res.json({ categoryId, country, items });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/ai/friend-battle", ensureSession, ensureUserRecord, async (req, res) => {
  try {
    const friendArtists = Array.isArray(req.body.friendArtists) ? req.body.friendArtists : [];
    const token = await refreshTokenIfNeeded(req.sessionId);
    const result = await compareFriendTaste(token, friendArtists);
    db.battles.push({
      userId: req.user.id,
      username: req.user.username,
      score: result.score,
      overlap: result.overlap,
      createdAt: new Date().toISOString(),
    });
    db.battles = db.battles.slice(-500);
    req.user.history.push({
      type: "friend_battle",
      result,
      createdAt: new Date().toISOString(),
    });
    req.user.history = req.user.history.slice(-100);
    saveDb();
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get("/api/profile", ensureSession, ensureUserRecord, (req, res) => {
  return res.json({
    id: req.user.id,
    username: req.user.username,
    referralCode: req.user.referralCode,
    referralLink: buildReferralLink(req.user),
    inviteClicks: req.user.inviteClicks || 0,
    successfulReferrals: req.user.successfulReferrals || 0,
    joinedAt: req.user.joinedAt,
    latestTasteDna: req.user.latestTasteDna,
  });
});

app.put("/api/profile", ensureSession, ensureUserRecord, (req, res) => {
  const username = (req.body.username || "").toString().trim();
  if (!username || username.length < 2 || username.length > 32) {
    return res
      .status(400)
      .json({ error: "Username must be between 2 and 32 characters." });
  }
  req.user.username = username;
  saveDb();
  return res.json({ ok: true, username: req.user.username });
});

app.get("/api/history", ensureSession, ensureUserRecord, (req, res) => {
  const history = [...(req.user.history || [])].reverse().slice(0, 25);
  return res.json({ history });
});

app.get("/api/leaderboard", (_req, res) => {
  const bestByUser = new Map();
  db.battles.forEach((entry) => {
    const prev = bestByUser.get(entry.userId);
    if (!prev || entry.score > prev.score) bestByUser.set(entry.userId, entry);
  });
  const top = [...bestByUser.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 20)
    .map((entry, idx) => ({
      rank: idx + 1,
      username: entry.username,
      score: entry.score,
      overlap: entry.overlap,
      createdAt: entry.createdAt,
    }));
  return res.json({ top });
});

app.post("/api/landing/signup", (req, res) => {
  const name = (req.body.name || "").toString().trim();
  const email = (req.body.email || "").toString().trim().toLowerCase();
  const referralCode = (req.body.referralCode || "").toString().trim().toUpperCase();
  if (!name || !email.includes("@")) {
    return res.status(400).json({ error: "Valid name and email are required." });
  }
  const existing = db.leads.find((lead) => lead.email === email);
  if (existing) {
    return res.json({ ok: true, message: "You are already on the waitlist." });
  }
  db.leads.push({
    id: crypto.randomBytes(6).toString("hex"),
    name,
    email,
    referralCode: referralCode || null,
    createdAt: new Date().toISOString(),
  });
  if (referralCode && db.referrals[referralCode]) {
    const ownerId = db.referrals[referralCode];
    if (db.users[ownerId]) db.users[ownerId].successfulReferrals += 1;
  }
  saveDb();
  return res.json({ ok: true, message: "Welcome to the waitlist." });
});

app.get("/api/ref/:code", (req, res) => {
  const code = (req.params.code || "").toString().trim().toUpperCase();
  const ownerId = db.referrals[code];
  if (ownerId && db.users[ownerId]) {
    db.users[ownerId].inviteClicks += 1;
    saveDb();
  }
  return res.redirect(`/?ref=${encodeURIComponent(code)}`);
});

app.get("/r/:code", (req, res) => {
  const code = (req.params.code || "").toString().trim().toUpperCase();
  const ownerId = db.referrals[code];
  if (ownerId && db.users[ownerId]) {
    db.users[ownerId].inviteClicks += 1;
    saveDb();
  }
  return res.redirect(`/landing?ref=${encodeURIComponent(code)}`);
});

app.get("/landing", (req, res) => {
  return res.sendFile(path.join(__dirname, "public", "landing.html"));
});

app.get("/download/exe", (_req, res) => {
  const exePath = path.join(__dirname, "dist", "VibePilot.exe");
  if (!fs.existsSync(exePath)) {
    return res
      .status(404)
      .json({ error: "EXE not found yet. Run: npm run build:exe" });
  }
  return res.download(exePath, "VibePilot.exe");
});

app.get("/download/source", (_req, res) => {
  const zipPath = safeFileFromPublic(path.join("downloads", "VibePilot-source.zip"));
  if (!fs.existsSync(zipPath)) {
    return res
      .status(404)
      .json({ error: "Source zip not found yet. Build it from project files." });
  }
  return res.download(zipPath, "VibePilot-source.zip");
});

app.get("/api/admin/stats", (_req, res) => {
  return res.json({
    totalLeads: db.leads.length,
    totalUsers: Object.keys(db.users).length,
    totalBattles: db.battles.length,
  });
});

loadDb();
app.listen(PORT, () => {
  Object.values(db.users).forEach((user) => {
    db.referrals[user.referralCode] = user.id;
  });
  saveDb();
  console.log(`VibePilot running on http://localhost:${PORT}`);

  const shouldAutoOpen =
    process.env.AUTO_OPEN_BROWSER === "1" || process.argv.includes("--open") || !!process.pkg;
  if (shouldAutoOpen && process.platform === "win32") {
    exec(`start "" "http://localhost:${PORT}"`);
  }
});
