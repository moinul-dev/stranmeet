"use strict";
/* ============================================================
   StranMeet frontend
   ------------------------------------------------------------
   IMPORTANT: after deploying the Worker (Step 3 in the guide),
   check that the address below matches YOUR Worker address.
   Example: wss://stranmeet-api.your-subdomain.workers.dev/ws
   ============================================================ */
const WS_URL =
  location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? "ws://127.0.0.1:8787/ws"
    : "wss://stranmeet-api.moinulislammohabbat723.workers.dev/ws";

/* ---------------- DOM helpers ---------------- */
const $ = (id) => document.getElementById(id);
const els = {
  landing: $("landingScreen"),
  chat: $("chatScreen"),
  onlineCount: $("onlineCount"),
  onlineDot: $("onlineDot"),
  soundToggle: $("soundToggle"),
  soundIcon: $("soundIcon"),
  interests: $("interestsInput"),
  interestsToggle: $("interestsToggle"),
  interestsWrap: $("interestsWrap"),
  themeToggle: $("themeToggle"),
  themeIcon: $("themeIcon"),
  startBtn: $("startBtn"),
  startNote: $("startNote"),
  statusText: $("statusText"),
  statusDot: $("statusDot"),
  messages: $("messages"),
  typingRow: $("typingRow"),
  findNewRow: $("findNewRow"),
  findNewBtn: $("findNewBtn"),
  composer: $("composer"),
  messageInput: $("messageInput"),
  sendBtn: $("sendBtn"),
  nextBtn: $("nextBtn"),
  stopBtn: $("stopBtn"),
  reportBtn: $("reportBtn"),
  blockBtn: $("blockBtn"),
  brandHome: $("brandHome"),
  rules: $("rulesScreen"),
  rulesBack: $("rulesBack"),
  rulesStart: $("rulesStartBtn"),
  rulesNote: $("rulesNote"),
  rulesInterests: $("rulesInterests"),
  ageCheck: $("ageCheck"),
  scopeWorld: $("scopeWorld"),
  scopeBd: $("scopeBd"),
  menuBtn: $("menuBtn"),
  chatMenu: $("chatMenu"),
  chatOnline: $("chatOnline"),
  talkAgainBtn: $("talkAgainBtn"),
  talkAgainNote: $("talkAgainNote"),
  endedHomeBtn: $("endedHomeBtn"),
  saveChatBtn: $("saveChatBtn"),
  modeText: $("modeText"),
  modeVideo: $("modeVideo"),
  previewWrap: $("previewWrap"),
  previewVideo: $("previewVideo"),
  videoStage: $("videoStage"),
  remoteVideo: $("remoteVideo"),
  localVideo: $("localVideo"),
  revealBtn: $("revealBtn"),
  blurWait: $("blurWait"),
  micBtn: $("micBtn"),
  camBtn: $("camBtn"),
  flipBtn: $("flipBtn"),
  emojiBtn: $("emojiBtn"),
  emojiPicker: $("emojiPicker"),
  friendBtn: $("friendBtn"),
  friendNote: $("friendNote"),
  shareBtn: $("shareBtn"),
  installBtn: $("installBtn"),
  countrySelect: $("countrySelect"),
  languageSelect: $("languageSelect"),
  chipRow: $("chipRow"),
  reportDialog: $("reportDialog"),
  partnerBar: $("partnerBar"),
  partnerInfo: $("partnerInfo"),
  fullscreenBtn: $("fullscreenBtn"),
  bigNextBtn: $("bigNextBtn"),
  bigStopBtn: $("bigStopBtn"),
};

/* ---------------- State ---------------- */
let ws = null;
let wsReady = false;
let pendingSearch = false;   // user pressed Start before the socket opened
let inChat = false;          // matched with a stranger right now
let searching = false;
let reconnectDelay = 2000;
let reconnectTimer = null;
let heartbeatTimer = null;
let widenTimer = null;       // after 7s, accept any stranger (not only interest matches)
let typingHideTimer = null;
let lastTypingSent = 0;
let lastEscAt = 0;
let scope = "worldwide";
let turnstileToken = "";
let turnstileWidgetId = null;
let nextArmed = false;
let nextArmTimer = null;
let lastOwnRow = null;
let mode = "text";
let localStream = null;
let pc = null;
let iRevealed = false;
let theyRevealed = false;
let reportArmed = false;
let roomCode = new URLSearchParams(location.search).get("room") || "";
let facingMode = "user";
let isBanned = false;
let reportArmTimer = null;
const originalTitle = document.title;

/* Sound preference (only thing stored, and only on this device) */
let soundOn = localStorage.getItem("stranmeet-sound") !== "off";
let audioCtx = null;
function paintSound() {
  els.soundIcon.textContent = soundOn ? "Sound" : "Muted";
  els.soundToggle.setAttribute("aria-pressed", String(soundOn));
}
paintSound();

/* Theme preference (stored only on this device) */
let theme = localStorage.getItem("stranmeet-theme"); if (theme !== "light" && theme !== "dark") theme = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
function paintTheme() {
  document.documentElement.dataset.theme = theme;
  els.themeIcon.textContent = theme === "light" ? "Dark" : "Light";
  els.themeToggle.setAttribute("aria-label", theme === "light" ? "Switch to dark mode" : "Switch to light mode");
}
paintTheme();
els.themeToggle.addEventListener("click", () => {
  theme = theme === "light" ? "dark" : "light";
  localStorage.setItem("stranmeet-theme", theme);
  paintTheme();
});

/* Interests field stays hidden until asked for, keeping the home card clean */
els.interestsToggle.addEventListener("click", () => {
  const opening = els.interestsWrap.classList.contains("hidden");
  els.interestsWrap.classList.toggle("hidden", !opening);
  els.interestsToggle.textContent = opening ? "− Hide interests" : "+ Add interests (optional)";
  if (opening) els.interests.focus();
});

els.soundToggle.addEventListener("click", () => {
  soundOn = !soundOn;
  localStorage.setItem("stranmeet-sound", soundOn ? "on" : "off");
  paintSound();
  if (soundOn) playBeep();
});

function playBeep() {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t = audioCtx.currentTime;
    [880, 1174].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.12, t + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.16);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t + i * 0.12);
      osc.stop(t + i * 0.12 + 0.18);
    });
  } catch (_) { /* sound is optional */ }
}

/* ---------------- Small utilities ---------------- */
function parseInterests() {
  return (els.rulesInterests.value || els.interests.value)
    .split(",")
    .map((s) => s.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 24))
    .filter(Boolean)
    .slice(0, 5);
}

function scrollToBottom() {
  els.messages.scrollTop = els.messages.scrollHeight;
}

function setStatus(text, mode) {
  els.statusText.textContent = text;
  els.statusDot.className = "status-dot" + (mode ? " " + mode : "");
}

function setOnline(count) {
  if (typeof count === "number" && count >= 0) {
    els.onlineCount.innerHTML = "";
    const num = document.createElement("strong");
    num.textContent = count.toLocaleString("en-US");
    els.onlineCount.append(num, document.createTextNode(count === 1 ? " stranger online now" : " strangers online now"));
    els.onlineDot.classList.add("live");
    els.chatOnline.textContent = count.toLocaleString("en-US") + " online";
  }
}

function addSystem(text, kind) {
  const div = document.createElement("div");
  div.className = "system-msg" + (kind ? " " + kind : "");
  div.textContent = text;
  els.messages.appendChild(div);
  scrollToBottom();
}

function addBubble(who, text) {
  const row = document.createElement("div");
  row.className = "msg-row " + who;
  const label = document.createElement("div");
  label.className = "msg-label";
  label.textContent = who === "you" ? "You" : "Stranger";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text; // textContent = no HTML injection possible
  row.append(label, bubble);
  els.messages.appendChild(row);
  if (who === "you") lastOwnRow = row;
  scrollToBottom();
  return row;
}

function setComposerEnabled(enabled) {
  els.messageInput.disabled = !enabled;
  els.sendBtn.disabled = !enabled;
  els.reportBtn.disabled = !enabled;
  els.blockBtn.disabled = !enabled;
  if (enabled) els.messageInput.focus();
}

function hideTyping() {
  els.typingRow.classList.add("hidden");
  clearTimeout(typingHideTimer);
}

function showTyping() {
  els.typingRow.classList.remove("hidden");
  scrollToBottom();
  clearTimeout(typingHideTimer);
  typingHideTimer = setTimeout(hideTyping, 2600);
}

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  return false;
}

/* ---------------- Screen switching ---------------- */
function showChat() {
  els.landing.classList.add("hidden");
  els.rules.classList.add("hidden");
  els.chat.classList.remove("hidden");
}
function showLanding() {
  els.chat.classList.add("hidden");
  els.rules.classList.add("hidden");
  els.landing.classList.remove("hidden");
}
function showRules() {
  els.landing.classList.add("hidden");
  els.chat.classList.add("hidden");
  els.rules.classList.remove("hidden");
  renderTurnstile();
  window.scrollTo(0, 0);
}

/* ---------------- Chat flow ---------------- */
function beginSearch(clearChat, serverAlreadySearching) {
  showChat();
  if (clearChat) els.messages.innerHTML = "";
  els.findNewRow.classList.add("hidden");
  hideTyping();
  inChat = false;
  searching = true;
  setComposerEnabled(false);
  setStatus("Looking for a stranger…");
  addSystem("Looking for a stranger…");

  if (!wsReady) {
    pendingSearch = true;
    connect();
    return;
  }
  // After Next / Report / Block the server already put us back in
  // the queue, so sending "search" again would break a fresh match.
  if (!serverAlreadySearching) {
    send({ type: "search", interests: parseInterests(), scope, mode, turnstile: turnstileToken,
      room: roomCode, countryPref: els.countrySelect.value, language: els.languageSelect.value });
  }

  // Interest match first; after 7 seconds accept anyone.
  clearTimeout(widenTimer);
  widenTimer = setTimeout(() => {
    if (searching && !roomCode) send({ type: "widen" });
  }, 7000);
}

/* ---- Video (WebRTC, peer to peer) ---- */
function closePeer() {
  if (pc) { try { pc.close(); } catch (_) {} pc = null; }
  els.remoteVideo.srcObject = null;
  iRevealed = false;
  theyRevealed = false;
  els.videoStage.classList.remove("revealed");
  els.blurWait.classList.add("hidden");
  els.revealBtn.disabled = false;
  els.revealBtn.textContent = "Show video";
}
function maybeReveal() {
  if (iRevealed && theyRevealed) els.videoStage.classList.add("revealed");
}
async function startPeer(initiator) {
  closePeer();
  pc = new RTCPeerConnection({
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun.cloudflare.com:3478" },
    ],
  });
  if (localStream) localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
  pc.ontrack = (e) => { els.remoteVideo.srcObject = e.streams[0]; };
  pc.onicecandidate = (e) => {
    if (e.candidate) send({ type: "rtc_ice", candidate: e.candidate });
  };
  pc.onconnectionstatechange = () => {
    if (pc && (pc.connectionState === "failed")) {
      addSystem("Video could not connect on this network. Text chat still works.", "bad");
    }
  };
  if (initiator) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: "rtc_offer", sdp: pc.localDescription });
  }
}
els.revealBtn.addEventListener("click", () => {
  iRevealed = true;
  els.revealBtn.disabled = true;
  els.revealBtn.textContent = "You agreed ✓";
  if (!theyRevealed) els.blurWait.classList.remove("hidden");
  send({ type: "video_reveal" });
  maybeReveal();
});
els.micBtn.addEventListener("click", () => {
  if (!localStream) return;
  const track = localStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  els.micBtn.textContent = track.enabled ? "🎤" : "🔇";
  els.micBtn.classList.toggle("off", !track.enabled);
});
els.camBtn.addEventListener("click", () => {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  els.camBtn.textContent = track.enabled ? "📹" : "🚫";
  els.camBtn.classList.toggle("off", !track.enabled);
});

const ICEBREAKERS = [
  "Icebreaker: what is your favourite food?",
  "Icebreaker: beach or mountains?",
  "Icebreaker: what song is stuck in your head?",
  "Icebreaker: tea or coffee?",
  "Icebreaker: what is your dream country to visit?",
  "Icebreaker: cats or dogs?",
  "Icebreaker: what made you smile today?",
  "Icebreaker: morning person or night owl?",
];
function flagEmoji(code) {
  if (!code || code.length !== 2) return "🌍";
  return String.fromCodePoint(...[...code.toUpperCase()].map((ch) => 127397 + ch.charCodeAt(0)));
}
function onMatched(commonInterests, matchedMode, initiator, partnerCountry) {
  searching = false;
  inChat = true;
  clearTimeout(widenTimer);
  hideTyping();
  els.findNewRow.classList.add("hidden");
  setStatus("Chatting with a stranger", "connected");
  if (commonInterests && commonInterests.length) {
    addSystem("Connected! You both like: " + commonInterests.join(", ") + " 🎉 Say hi!", "good");
  addSystem(ICEBREAKERS[Math.floor(Math.random() * ICEBREAKERS.length)]);
  roomCode = "";
  els.partnerBar.classList.remove("hidden");
  els.partnerInfo.textContent = flagEmoji(partnerCountry) + " Stranger" +
    (commonInterests && commonInterests.length ? " · likes " + commonInterests.join(", ") : "");
  } else {
    addSystem("You are now chatting with a stranger. Say hi!", "good");
  }
  setComposerEnabled(true);
  playBeep();
  if (matchedMode === "video") {
    els.videoStage.classList.remove("hidden");
    if (localStream) els.localVideo.srcObject = localStream;
    startPeer(!!initiator).catch(() => addSystem("Video could not start. Text chat still works.", "bad"));
  } else {
    els.videoStage.classList.add("hidden");
  }
}

function onChatEnded(message, kind, title) {
  els.partnerBar.classList.add("hidden");
  const wasActive = inChat || searching;
  inChat = false;
  searching = false;
  clearTimeout(widenTimer);
  hideTyping();
  closePeer();
  disarmNext();
  setComposerEnabled(false);
  setStatus(title || "Chat ended", "ended");
  if (wasActive && message) addSystem(message, kind || "bad");
  els.talkAgainBtn.disabled = false;
  els.talkAgainBtn.innerHTML = "↻&nbsp; Talk again";
  els.talkAgainNote.textContent = "Ended by mistake? If both of you tap it within a minute, you will be reconnected.";
  els.messages.appendChild(els.findNewRow);
  els.findNewRow.classList.remove("hidden");
  scrollToBottom();
}

/* ---------------- WebSocket connection ---------------- */
function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  try {
    ws = new WebSocket(WS_URL);
  } catch (_) {
    scheduleReconnect();
    return;
  }

  ws.addEventListener("open", () => {
    wsReady = true;
    reconnectDelay = 2000;
    clearInterval(heartbeatTimer);
    // "ping" is answered by Cloudflare automatically (hibernation-friendly)
    heartbeatTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping");
    }, 30000);

    if (pendingSearch) {
      pendingSearch = false;
      send({ type: "search", interests: parseInterests(), scope, mode, turnstile: turnstileToken,
      room: roomCode, countryPref: els.countrySelect.value, language: els.languageSelect.value });
      clearTimeout(widenTimer);
      widenTimer = setTimeout(() => {
        if (searching) send({ type: "widen" });
      }, 7000);
    }
  });

  ws.addEventListener("message", (event) => {
    if (event.data === "pong") return;
    let data;
    try { data = JSON.parse(event.data); } catch (_) { return; }

    switch (data.type) {
      case "welcome":
      case "online":
        setOnline(data.online);
        break;
      case "searching":
        setOnline(data.online);
        break;
      case "matched":
        setOnline(data.online);
        onMatched(data.commonInterests, data.mode, data.initiator, data.partnerCountry);
        break;
      case "message":
        hideTyping();
        addBubble("stranger", data.text);
        if (!document.hidden) send({ type: "seen" });
        playBeep();
        if (document.hidden) document.title = "(1) New message — StranMeet";
        break;
      case "rtc_offer":
        if (pc) {
          pc.setRemoteDescription(data.sdp)
            .then(() => pc.createAnswer())
            .then((answer) => pc.setLocalDescription(answer))
            .then(() => send({ type: "rtc_answer", sdp: pc.localDescription }))
            .catch(() => {});
        }
        break;
      case "rtc_answer":
        if (pc) pc.setRemoteDescription(data.sdp).catch(() => {});
        break;
      case "rtc_ice":
        if (pc && data.candidate) pc.addIceCandidate(data.candidate).catch(() => {});
        break;
      case "video_reveal":
        theyRevealed = true;
        els.blurWait.classList.add("hidden");
        maybeReveal();
        break;
      case "seen":
        if (lastOwnRow && !lastOwnRow.querySelector(".seen-label")) {
          const seen = document.createElement("div");
          seen.className = "seen-label";
          seen.textContent = "Seen";
          lastOwnRow.appendChild(seen);
        }
        break;
      case "talk_again_waiting":
        els.talkAgainNote.textContent = "Waiting… if the stranger also taps Talk again within a minute, you will reconnect.";
        break;
      case "talk_again_requested":
        els.talkAgainNote.textContent = "The stranger wants to talk again! Tap Talk again to reconnect.";
        playBeep();
        break;
      case "talk_again_unavailable":
        els.talkAgainBtn.disabled = true;
        els.talkAgainNote.textContent = "Too late — that stranger is gone. Start a new chat below.";
        break;
      case "typing":
        if (inChat) showTyping();
        break;
      case "banned": {
        isBanned = true;
        searching = false;
        inChat = false;
        showRules();
        const when = data.until ? new Date(data.until).toLocaleString() : "";
        els.rulesNote.textContent = "You are banned from StranMeet for breaking the rules" + (when ? " until " + when + "." : ".");
        break;
      }
      case "verify_failed":
        searching = false;
        turnstileToken = "";
        if (window.turnstile && turnstileWidgetId !== null) turnstile.reset(turnstileWidgetId);
        showRules();
        els.rulesNote.textContent = "The robot check did not pass. Please try again.";
        paintRulesStart();
        break;
      case "partner_disconnected":
        onChatEnded("Stranger left the chat.", "bad", "Stranger left");
        break;
      case "chat_ended":
        onChatEnded("This chat has ended.");
        break;
      case "stopped":
        onChatEnded("You stopped the chat.", "");
        break;
      case "notice":
        addSystem(data.text, "bad");
        break;
      case "error":
        addSystem(data.text || "Something went wrong.", "bad");
        break;
    }
  });

  ws.addEventListener("close", () => {
    wsReady = false;
    clearInterval(heartbeatTimer);
    els.onlineDot.classList.remove("live");
    if (inChat || searching) {
      onChatEnded("Connection lost. Reconnecting…");
    } else if (!els.chat.classList.contains("hidden")) {
      setStatus("Reconnecting…", "ended");
    } else {
      els.onlineCount.textContent = "Reconnecting…";
    }
    if (!isBanned) scheduleReconnect();
  });

  ws.addEventListener("error", () => {
    try { ws.close(); } catch (_) { /* already closed */ }
  });
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    connect();
    reconnectDelay = Math.min(reconnectDelay * 1.8, 20000);
  }, reconnectDelay);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) document.title = originalTitle;
});
window.addEventListener("beforeunload", () => {
  try { if (ws) ws.close(); } catch (_) { /* ignore */ }
});

/* ---------------- Buttons ---------------- */
els.startBtn.addEventListener("click", () => {
  els.startNote.textContent = "";
  els.rulesInterests.value = els.interests.value;
  playBeep(); // also unlocks audio on mobile browsers
  showRules();
});

/* ---- Before-you-start page ---- */
function paintRulesStart() {
  els.rulesStart.disabled = !(els.ageCheck.checked && turnstileToken);
}
function renderTurnstile() {
  if (turnstileWidgetId !== null || !window.turnstile) return;
  turnstileWidgetId = turnstile.render("#turnstileWidget", {
    sitekey: "0x4AAAAAAG3x0KKtlIUIccgQ",
    theme: theme === "light" ? "light" : "dark",
    callback: (token) => { turnstileToken = token; els.rulesNote.textContent = ""; paintRulesStart(); },
    "expired-callback": () => { turnstileToken = ""; paintRulesStart(); },
    "error-callback": () => { turnstileToken = ""; paintRulesStart(); },
  });
}
els.rulesBack.addEventListener("click", showLanding);
async function ensureCamera() {
  if (localStream) return true;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
      audio: true,
    });
    els.previewVideo.srcObject = localStream;
    els.localVideo.srcObject = localStream;
    return true;
  } catch (_) {
    els.rulesNote.textContent = "Camera/microphone permission is needed for video chat. Please allow it, or choose Text chat.";
    return false;
  }
}
els.modeText.addEventListener("click", () => {
  mode = "text";
  els.modeText.classList.add("selected");
  els.modeVideo.classList.remove("selected");
  els.previewWrap.classList.add("hidden");
});
els.modeVideo.addEventListener("click", async () => {
  mode = "video";
  els.modeVideo.classList.add("selected");
  els.modeText.classList.remove("selected");
  els.previewWrap.classList.remove("hidden");
  await ensureCamera();
});
els.ageCheck.addEventListener("change", paintRulesStart);
els.scopeWorld.addEventListener("click", () => {
  scope = "worldwide";
  els.scopeWorld.classList.add("selected");
  els.scopeBd.classList.remove("selected");
});
els.scopeBd.addEventListener("click", () => {
  scope = "bd";
  els.scopeBd.classList.add("selected");
  els.scopeWorld.classList.remove("selected");
});
els.rulesStart.addEventListener("click", async () => {
  if (mode === "video" && !(await ensureCamera())) return;
  if (!els.ageCheck.checked) { els.rulesNote.textContent = "Please confirm you are 18 or older first."; return; }
  if (!turnstileToken) { els.rulesNote.textContent = "Please wait for the robot check to finish."; return; }
  els.rulesNote.textContent = "";
  beginSearch(true);
});
$("termsLink2").addEventListener("click", (e) => { e.preventDefault(); openInfoDialog("terms"); });
$("privacyLink2").addEventListener("click", (e) => { e.preventDefault(); openInfoDialog("privacy"); });

/* ---- Chat menu ---- */
els.menuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  els.chatMenu.classList.toggle("hidden");
});
document.addEventListener("click", (e) => {
  if (!els.chatMenu.contains(e.target)) els.chatMenu.classList.add("hidden");
});

els.interests.addEventListener("keydown", (e) => {
  if (e.key === "Enter") els.startBtn.click();
});

function disarmNext() {
  nextArmed = false;
  clearTimeout(nextArmTimer);
  els.nextBtn.textContent = "Next ⏭";
  els.nextBtn.classList.remove("sure");
}
els.nextBtn.addEventListener("click", () => {
  if (!inChat && !searching) { beginSearch(true); return; }
  if (inChat && !nextArmed) {
    nextArmed = true;
    els.nextBtn.textContent = "Sure?";
    els.nextBtn.classList.add("sure");
    addSystem("Really disconnect? Press Sure? again for the next stranger.");
    nextArmTimer = setTimeout(disarmNext, 4000);
    return;
  }
  disarmNext();
  send({ type: "next" });
  beginSearch(true, true);
});

els.stopBtn.addEventListener("click", () => {
  els.chatMenu.classList.add("hidden");
  if (inChat || searching) {
    send({ type: "stop" });
    onChatEnded("You stopped the chat.", "");
  } else {
    showLanding();
  }
});

els.findNewBtn.addEventListener("click", () => beginSearch(true));
els.talkAgainBtn.addEventListener("click", () => {
  els.talkAgainBtn.disabled = true;
  els.talkAgainBtn.textContent = "Waiting for stranger…";
  send({ type: "talk_again" });
});
els.endedHomeBtn.addEventListener("click", () => showLanding());
els.saveChatBtn.addEventListener("click", () => {
  const lines = ["StranMeet chat — " + new Date().toLocaleString(), ""];
  els.messages.querySelectorAll(".msg-row, .system-msg").forEach((node) => {
    if (node.classList.contains("system-msg")) lines.push("— " + node.textContent);
    else {
      const who = node.classList.contains("you") ? "You" : "Stranger";
      lines.push(who + ": " + node.querySelector(".bubble").textContent);
    }
  });
  const blob = new Blob([lines.join("\n")], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "stranmeet-chat.txt";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});

els.brandHome.addEventListener("click", (e) => {
  els.chatMenu.classList.add("hidden");
  e.preventDefault();
  if (inChat || searching) send({ type: "stop" });
  inChat = false;
  searching = false;
  clearTimeout(widenTimer);
  showLanding();
});

/* Report with a reason */
els.reportBtn.addEventListener("click", () => {
  els.chatMenu.classList.add("hidden");
  if (!inChat) return;
  if (els.reportDialog.showModal) els.reportDialog.showModal();
});
els.reportDialog.querySelectorAll("[data-reason]").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.reportDialog.close();
    send({ type: "report", reason: btn.dataset.reason });
    addSystem("Thanks — that stranger was reported and disconnected.", "good");
    beginSearch(false, true);
  });
});

els.blockBtn.addEventListener("click", () => {
  els.chatMenu.classList.add("hidden");
  if (!inChat) return;
  send({ type: "block" });
  addSystem("Blocked. Finding you a new stranger…", "good");
  beginSearch(false, true);
});

/* Esc twice = next stranger (Omegle-style) */
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (els.chat.classList.contains("hidden")) return;
  const now = Date.now();
  if (now - lastEscAt < 900) {
    lastEscAt = 0;
    els.nextBtn.click();
  } else {
    lastEscAt = now;
    if (inChat) setStatus("Press Esc again for the next stranger", "connected");
    setTimeout(() => {
      if (inChat) setStatus("Chatting with a stranger", "connected");
    }, 1200);
  }
});

/* ---------------- Sending messages (with anti-spam limits) ---------------- */
const sendTimes = [];
let lastSentText = "";
let lastSentAt = 0;

els.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = els.messageInput.value.trim().slice(0, 1000);
  if (!text || !inChat) return;

  const now = Date.now();
  while (sendTimes.length && now - sendTimes[0] > 5000) sendTimes.shift();
  if (sendTimes.length >= 6) {
    addSystem("You are sending messages too fast. Please slow down.", "bad");
    return;
  }
  if (text === lastSentText && now - lastSentAt < 3000) {
    addSystem("Please do not repeat the same message.", "bad");
    return;
  }

  if (send({ type: "message", text })) {
    sendTimes.push(now);
    lastSentText = text;
    lastSentAt = now;
    addBubble("you", text);
    els.messageInput.value = "";
    els.messageInput.focus();
  } else {
    addSystem("Connection lost. Reconnecting…", "bad");
  }
});

/* Typing indicator (sent at most once every 1.5 seconds) */
els.messageInput.addEventListener("input", () => {
  if (!inChat) return;
  const now = Date.now();
  if (now - lastTypingSent > 1500) {
    lastTypingSent = now;
    send({ type: "typing" });
  }
});

/* ---------------- Terms / Privacy dialogs ----------------
   Footer links are real <a href="/#about"> anchors (crawlable, shareable);
   JS intercepts them to open the same modals as before, and a shared
   /#about-style URL opens the matching dialog on load. */
const termsDialog = $("termsDialog");
const privacyDialog = $("privacyDialog");
const aboutDialog = $("aboutDialog");
const helpDialog = $("helpDialog");
const infoDialogs = { about: aboutDialog, help: helpDialog, terms: termsDialog, privacy: privacyDialog };
function openInfoDialog(name) {
  const dialog = infoDialogs[name];
  if (!dialog || dialog.open) return;
  dialog.showModal();
  history.replaceState(null, "", "/#" + name);
}
$("termsLink").addEventListener("click", (e) => { e.preventDefault(); openInfoDialog("terms"); });
$("privacyLink").addEventListener("click", (e) => { e.preventDefault(); openInfoDialog("privacy"); });
$("aboutLink").addEventListener("click", (e) => { e.preventDefault(); openInfoDialog("about"); });
$("helpLink").addEventListener("click", (e) => { e.preventDefault(); openInfoDialog("help"); });
document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
  btn.addEventListener("click", () => btn.closest("dialog").close());
});
Object.entries(infoDialogs).forEach(([name, dialog]) => {
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    if (location.hash === "#" + name) history.replaceState(null, "", location.pathname + location.search);
  });
});
function openDialogFromHash() {
  const name = location.hash.replace("#", "");
  if (infoDialogs[name]) openInfoDialog(name);
}
window.addEventListener("hashchange", openDialogFromHash);
openDialogFromHash();

/* ---------------- Start ---------------- */
connect(); // connect immediately so the online counter is live

/* ---------------- Feature pack wiring ---------------- */
// Interest chips
els.chipRow.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    chip.classList.toggle("selected");
    const chosen = [...els.chipRow.querySelectorAll(".chip.selected")].map((c) => c.textContent);
    const typed = els.rulesInterests.value.split(",").map((s) => s.trim()).filter(Boolean)
      .filter((s) => ![...els.chipRow.querySelectorAll(".chip")].some((c) => c.textContent === s));
    els.rulesInterests.value = [...typed, ...chosen].join(", ");
  });
});

// Friend invite link
els.friendBtn.addEventListener("click", async () => {
  if (!roomCode) roomCode = Math.random().toString(36).slice(2, 8).toUpperCase();
  const link = location.origin + "/?room=" + roomCode;
  try {
    await navigator.clipboard.writeText(link);
    els.friendNote.textContent = "Invite link copied! Send it to your friend, then press Start a chat.";
  } catch (_) {
    els.friendNote.textContent = "Your invite link: " + link;
  }
});
if (roomCode) {
  els.friendNote.textContent = "You opened a friend invite. Press Start a chat to connect with your friend.";
}

// Share
els.shareBtn.addEventListener("click", async () => {
  const data = { title: "StranMeet", text: "Talk to a random stranger — free anonymous text & video chat!", url: "https://stranmeet.moinulstudio.xyz" };
  if (navigator.share) { try { await navigator.share(data); } catch (_) {} }
  else {
    try { await navigator.clipboard.writeText(data.url); els.friendNote.textContent = "Link copied — share it anywhere!"; } catch (_) {}
  }
});

// PWA install
let deferredInstall = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); deferredInstall = e; els.installBtn.classList.remove("hidden");
});
els.installBtn.addEventListener("click", async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null; els.installBtn.classList.add("hidden");
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

// Emoji picker
const EMOJIS = ["😀","😂","😍","😎","🤔","😢","😡","👍","👎","🙏","🔥","❤️","🎉","👋","🤣","😴","🥳","💯","👀","🙌"];
EMOJIS.forEach((e) => {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = e;
  b.addEventListener("click", () => { els.messageInput.value += e; els.messageInput.focus(); });
  els.emojiPicker.appendChild(b);
});
els.emojiBtn.addEventListener("click", () => els.emojiPicker.classList.toggle("hidden"));

// Camera flip
els.flipBtn.addEventListener("click", async () => {
  if (!localStream) { addSystem("Turn your camera on first.", "bad"); return; }
  facingMode = facingMode === "user" ? "environment" : "user";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true,
    });
    const old = localStream;
    localStream = stream;
    els.localVideo.srcObject = stream;
    els.previewVideo.srcObject = stream;
    if (pc) {
      const track = stream.getVideoTracks()[0];
      const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
      if (sender && track) await sender.replaceTrack(track);
    }
    if (old) old.getTracks().forEach((t) => t.stop());
  } catch (_) {
    addSystem("Could not flip the camera on this device.", "bad");
  }
});

// Country preference and Bangladesh-only scope must not fight each other
els.countrySelect.addEventListener("change", () => {
  if (els.countrySelect.value) { scope = "worldwide";
    els.scopeWorld.classList.add("selected"); els.scopeBd.classList.remove("selected"); }
});
els.scopeBd.addEventListener("click", () => { els.countrySelect.value = ""; });
// Close emoji picker when sending
els.composer.addEventListener("submit", () => els.emojiPicker.classList.add("hidden"));

// Big OmeTV/Chatroulette-style controls
els.bigNextBtn.addEventListener("click", () => els.nextBtn.click());
els.bigStopBtn.addEventListener("click", () => els.stopBtn.click());
els.fullscreenBtn.addEventListener("click", () => {
  const el = els.videoStage.classList.contains("hidden") ? els.chat : els.videoStage;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
});
