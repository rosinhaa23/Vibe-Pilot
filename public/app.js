const connectBtn = document.getElementById("connectBtn");
const statusEl = document.getElementById("status");
const messagesEl = document.getElementById("messages");
const form = document.getElementById("chatForm");
const input = document.getElementById("promptInput");
const tasteBtn = document.getElementById("tasteBtn");
const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));
const weeklyBtn = document.getElementById("weeklyBtn");
const trendingBtn = document.getElementById("trendingBtn");
const battleBtn = document.getElementById("battleBtn");
const copyBtn = document.getElementById("copyBtn");
const cardBtn = document.getElementById("cardBtn");
const downloadCardLink = document.getElementById("downloadCardLink");
const countrySelect = document.getElementById("countrySelect");
const moodSelect = document.getElementById("moodSelect");
const friendArtistsInput = document.getElementById("friendArtistsInput");
const usernameInput = document.getElementById("usernameInput");
const saveProfileBtn = document.getElementById("saveProfileBtn");
const inviteBtn = document.getElementById("inviteBtn");
const inviteStats = document.getElementById("inviteStats");
const leaderboardBtn = document.getElementById("leaderboardBtn");
const historyBtn = document.getElementById("historyBtn");
const playerStatus = document.getElementById("playerStatus");
const typingIndicator = document.getElementById("typingIndicator");
const chipButtons = Array.from(document.querySelectorAll(".chip-btn"));
const welcomeModal = document.getElementById("welcomeModal");
const startNowBtn = document.getElementById("startNowBtn");

const query = new URLSearchParams(window.location.search);
const returnedSession = query.get("sessionId");
const wasConnected = query.get("connected");
let sessionId = localStorage.getItem("vibepilot_session") || null;
let lastBotMessage = "";
let lastTasteDna = null;
let isBusy = false;

if (returnedSession && wasConnected) {
  sessionId = returnedSession;
  localStorage.setItem("vibepilot_session", sessionId);
  window.history.replaceState({}, document.title, "/");
}

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  if (role === "bot") lastBotMessage = text;
}

function setBusy(value) {
  isBusy = value;
  typingIndicator.classList.toggle("hidden", !value);
  form.querySelector("button").disabled = value;
}

async function loadMe() {
  if (!sessionId) {
    statusEl.textContent = "Not connected";
    return;
  }
  try {
    const response = await fetch("/api/spotify/me", {
      headers: { "x-session-id": sessionId },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Auth failed");
    statusEl.textContent = `Connected as ${data.displayName || data.id}`;
  } catch (error) {
    statusEl.textContent = "Session expired. Reconnect Spotify.";
    localStorage.removeItem("vibepilot_session");
    sessionId = null;
  }
}

async function loadProfile() {
  if (!sessionId) return;
  try {
    const data = await safeJsonFetch("/api/profile", {
      headers: { "x-session-id": sessionId },
    });
    usernameInput.value = data.username || "";
    inviteStats.textContent = `Invite clicks: ${data.inviteClicks || 0} | Referrals: ${data.successfulReferrals || 0}`;
  } catch (_error) {}
}

async function loadPlayerStatus() {
  if (!sessionId) {
    playerStatus.textContent = "No active playback device";
    return;
  }
  try {
    const data = await safeJsonFetch("/api/spotify/player", {
      headers: { "x-session-id": sessionId },
    });
    if (!data.hasDevice) {
      playerStatus.textContent = "No active playback device";
      return;
    }
    if (data.track) {
      playerStatus.textContent = `${data.isPlaying ? "Playing" : "Paused"}: ${data.track} - ${data.artist} (${data.device})`;
    } else {
      playerStatus.textContent = `Connected device: ${data.device}`;
    }
  } catch (_error) {
    playerStatus.textContent = "Player status unavailable";
  }
}

function requireSessionOrWarn() {
  if (!sessionId) {
    addMessage("bot", "Connect Spotify first.");
    return false;
  }
  return true;
}

async function safeJsonFetch(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

connectBtn.addEventListener("click", async () => {
  try {
    const response = await fetch("/api/spotify/login");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not connect Spotify.");
    window.location.href = data.url;
  } catch (error) {
    addMessage("bot", `Connection error: ${error.message}`);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prompt = input.value.trim();
  if (!prompt) return;

  if (!requireSessionOrWarn()) return;

  addMessage("user", prompt);
  input.value = "";
  setBusy(true);

  try {
    const data = await safeJsonFetch("/api/ai/command", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-session-id": sessionId,
      },
      body: JSON.stringify({ prompt }),
    });
    addMessage("bot", data.result);
    await loadPlayerStatus();
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  } finally {
    setBusy(false);
  }
});

modeButtons.forEach((button) => {
  button.addEventListener("click", async () => {
    if (!requireSessionOrWarn()) return;
    if (isBusy) return;
    const mode = button.dataset.mode;
    addMessage("user", `${mode} mode`);
    setBusy(true);
    try {
      const data = await safeJsonFetch("/api/ai/magic-mix", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-id": sessionId,
        },
        body: JSON.stringify({ mode }),
      });
      addMessage(
        "bot",
        `${data.message}\nTop vibe artists: ${data.artistHighlights}\nOpen: ${data.playlistUrl}`
      );
      await loadPlayerStatus();
    } catch (error) {
      addMessage("bot", `Error: ${error.message}`);
    } finally {
      setBusy(false);
    }
  });
});

tasteBtn.addEventListener("click", async () => {
  if (!requireSessionOrWarn()) return;
  if (isBusy) return;
  addMessage("user", "analyze my taste dna");
  setBusy(true);
  try {
    const data = await safeJsonFetch("/api/ai/taste-dna", {
      headers: { "x-session-id": sessionId },
    });
    lastTasteDna = data;
    addMessage(
      "bot",
      [
        `Your Taste DNA: ${data.profile}`,
        `Average popularity score: ${data.avgPopularity}/100`,
        `Top artists: ${(data.artistNames || []).join(", ") || "N/A"}`,
        `Top genres: ${(data.topGenres || []).join(", ") || "N/A"}`,
      ].join("\n")
    );
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  } finally {
    setBusy(false);
  }
});

weeklyBtn.addEventListener("click", async () => {
  if (!requireSessionOrWarn()) return;
  if (isBusy) return;
  addMessage("user", "build weekly drop");
  setBusy(true);
  try {
    const data = await safeJsonFetch("/api/ai/weekly-drop", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": sessionId },
      body: JSON.stringify({}),
    });
    const lines = (data.created || []).map((item) => `- ${item.mode}: ${item.name} -> ${item.url}`);
    addMessage("bot", `Weekly Drop created.\n${lines.join("\n")}`);
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  } finally {
    setBusy(false);
  }
});

trendingBtn.addEventListener("click", async () => {
  if (!requireSessionOrWarn()) return;
  if (isBusy) return;
  const country = countrySelect.value;
  const mood = moodSelect.value;
  addMessage("user", `find trending ${mood} playlists in ${country}`);
  setBusy(true);
  try {
    const data = await safeJsonFetch(
      `/api/spotify/trending?country=${encodeURIComponent(country)}&mood=${encodeURIComponent(mood)}`,
      { headers: { "x-session-id": sessionId } }
    );
    const top = (data.items || []).slice(0, 5).map((item) => `- ${item.name} (${item.owner})\n  ${item.url}`);
    addMessage("bot", `Trending ${mood} playlists for ${data.country}:\n${top.join("\n")}`);
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  } finally {
    setBusy(false);
  }
});

battleBtn.addEventListener("click", async () => {
  if (!requireSessionOrWarn()) return;
  if (isBusy) return;
  const friendArtists = friendArtistsInput.value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!friendArtists.length) {
    addMessage("bot", "Paste at least 3 friend artists, separated by comma.");
    return;
  }
  addMessage("user", "compare my taste with friend");
  setBusy(true);
  try {
    const data = await safeJsonFetch("/api/ai/friend-battle", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": sessionId },
      body: JSON.stringify({ friendArtists }),
    });
    addMessage(
      "bot",
      [
        `Taste Match Score: ${data.score}%`,
        `Shared artists: ${(data.overlap || []).join(", ") || "none yet"}`,
        `Your top artists: ${(data.myTopArtists || []).join(", ") || "N/A"}`,
      ].join("\n")
    );
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  } finally {
    setBusy(false);
  }
});

copyBtn.addEventListener("click", async () => {
  if (!lastBotMessage) {
    addMessage("bot", "No result yet to copy.");
    return;
  }
  try {
    await navigator.clipboard.writeText(lastBotMessage);
    addMessage("bot", "Copied last result to clipboard.");
  } catch (error) {
    addMessage("bot", "Clipboard copy failed in this browser.");
  }
});

saveProfileBtn.addEventListener("click", async () => {
  if (!requireSessionOrWarn()) return;
  try {
    const data = await safeJsonFetch("/api/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-session-id": sessionId },
      body: JSON.stringify({ username: usernameInput.value.trim() }),
    });
    addMessage("bot", `Profile updated. Username is now ${data.username}.`);
    await loadProfile();
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  }
});

inviteBtn.addEventListener("click", async () => {
  if (!requireSessionOrWarn()) return;
  try {
    const data = await safeJsonFetch("/api/profile", {
      headers: { "x-session-id": sessionId },
    });
    await navigator.clipboard.writeText(data.referralLink);
    addMessage("bot", `Invite link copied:\n${data.referralLink}`);
    await loadProfile();
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  }
});

leaderboardBtn.addEventListener("click", async () => {
  try {
    const data = await safeJsonFetch("/api/leaderboard");
    if (!data.top.length) {
      addMessage("bot", "Leaderboard is empty. Run Friend Battle to appear.");
      return;
    }
    const lines = data.top
      .slice(0, 10)
      .map((row) => `#${row.rank} ${row.username} - ${row.score}%`);
    addMessage("bot", `Top Taste Match Leaderboard:\n${lines.join("\n")}`);
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  }
});

historyBtn.addEventListener("click", async () => {
  if (!requireSessionOrWarn()) return;
  try {
    const data = await safeJsonFetch("/api/history", {
      headers: { "x-session-id": sessionId },
    });
    const items = data.history || [];
    if (!items.length) {
      addMessage("bot", "No history yet. Start using commands and modes.");
      return;
    }
    const lines = items
      .slice(0, 12)
      .map((item) => `- ${item.type} (${new Date(item.createdAt).toLocaleString()})`);
    addMessage("bot", `Your recent history:\n${lines.join("\n")}`);
  } catch (error) {
    addMessage("bot", `Error: ${error.message}`);
  }
});

cardBtn.addEventListener("click", () => {
  if (!lastTasteDna) {
    addMessage("bot", "Run Taste DNA first, then generate the share card.");
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    addMessage("bot", "Could not generate share card.");
    return;
  }

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, "#111b34");
  grad.addColorStop(1, "#0b0f16");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#1db954";
  ctx.font = "bold 52px Inter, Arial";
  ctx.fillText("VibePilot - Taste DNA", 60, 100);

  ctx.fillStyle = "#f6f7fb";
  ctx.font = "bold 42px Inter, Arial";
  ctx.fillText(lastTasteDna.profile || "Music Profile", 60, 190);
  ctx.font = "28px Inter, Arial";
  ctx.fillText(`Popularity Score: ${lastTasteDna.avgPopularity || 0}/100`, 60, 250);
  ctx.fillText(`Top Artists: ${(lastTasteDna.artistNames || []).join(", ")}`, 60, 315);
  ctx.fillText(`Top Genres: ${(lastTasteDna.topGenres || []).join(", ")}`, 60, 380);

  ctx.fillStyle = "#9ca7be";
  ctx.font = "22px Inter, Arial";
  ctx.fillText("Generated with VibePilot", 60, 560);

  const dataUrl = canvas.toDataURL("image/png");
  downloadCardLink.href = dataUrl;
  downloadCardLink.classList.remove("hidden");
  addMessage("bot", "Share card generated. Click 'Download Card'.");
});

chipButtons.forEach((chip) => {
  chip.addEventListener("click", () => {
    if (isBusy) return;
    input.value = chip.dataset.chip || "";
    form.requestSubmit();
  });
});

function maybeShowWelcomeModal() {
  const seen = localStorage.getItem("vibepilot_seen");
  if (!seen) welcomeModal.classList.remove("hidden");
}

startNowBtn.addEventListener("click", () => {
  localStorage.setItem("vibepilot_seen", "1");
  welcomeModal.classList.add("hidden");
});

addMessage(
  "bot",
  "Welcome.\nUse quick chips, Magic Modes, and Taste DNA to start."
);
loadMe();
loadProfile();
loadPlayerStatus();
setInterval(loadPlayerStatus, 20000);
maybeShowWelcomeModal();
