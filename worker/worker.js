/* ============================================================
   StranMeet backend — Cloudflare Worker + Durable Object
   ------------------------------------------------------------
   - One global "Matchmaker" Durable Object holds the waiting
     queue and relays messages between paired strangers.
   - WebSocket Hibernation API: idle connections cost almost
     nothing, which keeps the site inside the FREE tier.
   - No database writes, no chat history is ever stored.
   ============================================================ */

const MAX_CONNECTIONS_PER_IP = 10; // stops simple connection flooding
const MAX_MESSAGE_LENGTH = 1000;
const MAX_MESSAGES_PER_5S = 6;

// Basic profanity list — matched words are masked with ***.
// Add or remove words here to fit your community.
const PROFANITY = [
  "fuck", "fucking", "shit", "bitch", "asshole", "bastard", "dick",
  "pussy", "whore", "slut", "nigger", "nigga", "faggot", "retard",
  "motherfucker", "cock", "cunt",
];
const PROFANITY_RE = new RegExp("\\b(" + PROFANITY.join("|") + ")\\b", "gi");

const LINK_OR_PHONE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|me|tv|xyz|top|site|online|live|app|chat|bd|in|co)\b|\+?\d[\d\s-]{6,}\d)/i;

function maskProfanity(text) {
  return text.replace(PROFANITY_RE, (word) => "*".repeat(word.length));
}

function sanitizeInterests(raw) {
  if (!Array.isArray(raw)) return [];
  const clean = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const value = item.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 24);
    if (value && !clean.includes(value)) clean.push(value);
    if (clean.length >= 5) break;
  }
  return clean;
}

async function hashIp(ip) {
  // Store only a hash of the IP in memory (never the raw IP, never on disk)
  const data = new TextEncoder().encode("stranmeet:" + ip);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------------- Worker entry point ---------------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected a WebSocket connection.", { status: 426 });
      }
      // Everyone goes to the same Matchmaker so matching is global.
      const id = env.MATCHMAKER.idFromName("global");
      const stub = env.MATCHMAKER.get(id);
      const headers = new Headers(request.headers);
      headers.set("x-stranmeet-country", (request.cf && request.cf.country) || "");
      return stub.fetch(new Request(request, { headers }));
    }

    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "stranmeet-api" });
    }

    if (url.pathname === "/") {
      return new Response("StranMeet API is running. Connect via /ws", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    return new Response("Not found.", { status: 404 });
  },
};

/* ---------------- Matchmaker Durable Object ---------------- */
export class Matchmaker {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sessions = new Map(); // id -> WebSocket (rebuilt after hibernation)
    this.lastOnlineBroadcast = 0;

    // Answer "ping" with "pong" without waking the Durable Object.
    this.state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong")
    );
  }

  /* Rebuild the session map from hibernated sockets when needed */
  ensureSessions() {
    const sockets = this.state.getWebSockets();
    if (this.sessions.size === sockets.length) return;
    this.sessions.clear();
    for (const ws of sockets) {
      const meta = ws.deserializeAttachment();
      if (meta && meta.id) this.sessions.set(meta.id, ws);
    }
  }

  meta(ws) {
    return ws.deserializeAttachment() || {};
  }

  saveMeta(ws, meta) {
    ws.serializeAttachment(meta);
    if (meta.id) this.sessions.set(meta.id, ws);
  }

  send(ws, obj) {
    try {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
    } catch (_) { /* socket already gone */ }
  }

  onlineCount() {
    return this.state.getWebSockets().filter((ws) => ws.readyState === 1).length;
  }

  broadcastOnline(force) {
    const now = Date.now();
    if (!force && now - this.lastOnlineBroadcast < 1000) return;
    this.lastOnlineBroadcast = now;
    const count = this.onlineCount();
    for (const ws of this.state.getWebSockets()) {
      this.send(ws, { type: "online", online: count });
    }
  }

  /* ---------------- New connection ---------------- */
  async fetch(request) {
    this.ensureSessions();

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = await hashIp(ip);

    let sameIp = 0;
    for (const ws of this.state.getWebSockets()) {
      if (this.meta(ws).ipHash === ipHash && ws.readyState === 1) sameIp++;
    }
    if (sameIp >= MAX_CONNECTIONS_PER_IP) {
      return new Response("Too many connections from this network.", { status: 429 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // Hibernation API: Cloudflare can put this object to sleep
    // while keeping the socket open — this is what makes it free.
    this.state.acceptWebSocket(server);

    const meta = {
      id: crypto.randomUUID(),
      ipHash,
      interests: [],
      searching: false,
      widened: false,
      partnerId: null,
      blocked: [],        // ids this user blocked/reported (session only)
      avoidId: null,      // last partner after "Next" (avoid instant rematch)
      avoidUntil: 0,
      reports: 0,         // reports received this session
      msgTimes: [],
      lastText: "",
      lastTextAt: 0,
      lastTypingAt: 0,
      searchSince: 0,
      country: request.headers.get("x-stranmeet-country") || "",
      scope: "worldwide",
      verified: false,
      lastPartnerId: null,
      lastEndedAt: 0,
      talkAgain: false,
      canTalkAgain: false,
      mode: "text",
      room: "",
      countryPref: "",
      language: "",
    };
    this.saveMeta(server, meta);

    // Automatic ban check (hashed IP only, stored in this object)
    try {
      const ban = await this.state.storage.get("ban:" + ipHash);
      if (ban && ban.until > Date.now()) {
        this.send(server, { type: "banned", until: ban.until });
        try { server.close(1008, "Banned"); } catch (_) { /* ignore */ }
      }
    } catch (_) { /* storage unavailable: fail open */ }

    this.send(server, { type: "welcome", online: this.onlineCount() });
    this.broadcastOnline(false);

    return new Response(null, { status: 101, webSocket: client });
  }

  /* ---------------- Matching ---------------- */
  tryMatch(ws) {
    this.ensureSessions();
    const me = this.meta(ws);
    if (!me.searching || me.partnerId) return;

    const now = Date.now();
    let best = null;
    let bestScore = -Infinity;
    let bestCommon = [];

    for (const [id, other] of this.sessions) {
      if (id === me.id || other.readyState !== 1) continue;
      const them = this.meta(other);
      if (!them.searching || them.partnerId) continue;
      if (me.blocked.includes(id) || (them.blocked || []).includes(me.id)) continue;
      if (me.avoidId === id && now < me.avoidUntil) continue;
      if (them.avoidId === me.id && now < them.avoidUntil) continue;
      if ((me.mode || "text") !== (them.mode || "text")) continue;
      // Friend invite rooms only match inside the same room
      if ((me.room || "") !== (them.room || "")) continue;
      if (me.room) { /* same room: skip scope/country/language filters */ }
      else {
        if (me.countryPref && them.country !== me.countryPref) continue;
        if (them.countryPref && me.country !== them.countryPref) continue;
      }
      const iAccept = me.scope !== "bd" || them.country === "BD";
      const theyAccept = them.scope !== "bd" || me.country === "BD";
      if (!iAccept || !theyAccept) continue;

      const common = me.interests.filter((i) => them.interests.includes(i));
      const acceptable =
        common.length > 0 ||          // shared interest — perfect
        me.widened || them.widened || // waited long enough — anyone is fine
        me.interests.length === 0 ||  // no interests given — random is fine
        them.interests.length === 0;
      if (!acceptable) continue;

      // More shared interests wins; ties go to whoever waited longest.
      const langBonus = me.language && me.language === them.language ? 5e12 : 0;
      const score = common.length * 1e13 + langBonus - (them.searchSince || 0);
      if (score > bestScore) {
        best = other;
        bestScore = score;
        bestCommon = common;
      }
    }

    if (!best) {
      this.send(ws, { type: "searching", online: this.onlineCount() });
      // If we are only waiting because of the short "avoid last partner"
      // window, retry once it expires.
      if (me.avoidId && now < me.avoidUntil) {
        setTimeout(() => {
          const current = this.meta(ws);
          if (current.searching && !current.partnerId) this.tryMatch(ws);
        }, me.avoidUntil - now + 150);
      }
      return;
    }

    const them = this.meta(best);
    me.partnerId = them.id;
    me.searching = false;
    me.widened = false;
    them.partnerId = me.id;
    them.searching = false;
    them.widened = false;
    this.saveMeta(ws, me);
    this.saveMeta(best, them);

    const online = this.onlineCount();
    this.send(ws, { type: "matched", commonInterests: bestCommon, online, initiator: true, mode: me.mode || "text", partnerCountry: them.country || "" });
    this.send(best, { type: "matched", commonInterests: bestCommon, online, initiator: false, mode: me.mode || "text", partnerCountry: me.country || "" });
  }

  /* End the current pairing. Optionally notify the partner. */
  endChat(ws, notifyType) {
    this.ensureSessions();
    const me = this.meta(ws);
    const partnerId = me.partnerId;
    me.partnerId = null;
    me.searching = false;
    me.widened = false;
    if (partnerId) {
      me.lastPartnerId = partnerId;
      me.lastEndedAt = Date.now();
      me.talkAgain = false;
      me.canTalkAgain = notifyType === "partner_disconnected";
    }
    this.saveMeta(ws, me);

    if (!partnerId) return null;
    const partner = this.sessions.get(partnerId);
    if (partner) {
      const them = this.meta(partner);
      them.partnerId = null;
      them.searching = false;
      them.widened = false;
      them.lastPartnerId = me.id;
      them.lastEndedAt = Date.now();
      them.talkAgain = false;
      them.canTalkAgain = notifyType === "partner_disconnected";
      this.saveMeta(partner, them);
      if (notifyType) this.send(partner, { type: notifyType });
    }
    return partner || null;
  }

  startSearching(ws, interests) {
    const me = this.meta(ws);
    if (interests) me.interests = interests;
    me.searching = true;
    me.widened = false;
    me.partnerId = null;
    me.searchSince = Date.now();
    this.saveMeta(ws, me);
    this.tryMatch(ws);
  }

  /* ---------------- Incoming messages ---------------- */
  async webSocketMessage(ws, rawMessage) {
    if (typeof rawMessage !== "string" || rawMessage.length > 30000) return;
    let data;
    try { data = JSON.parse(rawMessage); } catch (_) { return; }
    if (!data || typeof data.type !== "string") return;

    this.ensureSessions();
    const me = this.meta(ws);
    const now = Date.now();

    switch (data.type) {
      case "search": {
        if (!me.verified && this.env.TURNSTILE_SECRET) {
          const token = typeof data.turnstile === "string" ? data.turnstile : "";
          let ok = false;
          if (token) {
            try {
              const form = new FormData();
              form.append("secret", this.env.TURNSTILE_SECRET);
              form.append("response", token);
              const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
              const verdict = await res.json();
              ok = verdict && verdict.success === true;
            } catch (_) { ok = false; }
          }
          if (!ok) {
            this.send(ws, { type: "verify_failed" });
            return;
          }
          me.verified = true;
        }
        me.scope = data.scope === "bd" ? "bd" : "worldwide";
        me.mode = data.mode === "video" ? "video" : "text";
        me.room = typeof data.room === "string" ? data.room.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16) : "";
        me.countryPref = typeof data.countryPref === "string" ? data.countryPref.slice(0, 2).toUpperCase() : "";
        me.language = typeof data.language === "string" ? data.language.slice(0, 5).toLowerCase() : "";
        this.saveMeta(ws, me);
        if (me.partnerId) this.endChat(ws, "partner_disconnected");
        this.startSearching(ws, sanitizeInterests(data.interests));
        break;
      }

      case "widen": {
        if (me.searching && !me.partnerId) {
          me.widened = true;
          this.saveMeta(ws, me);
          this.tryMatch(ws);
        }
        break;
      }

      case "message": {
        if (!me.partnerId) return;
        const text = typeof data.text === "string"
          ? data.text.trim().slice(0, MAX_MESSAGE_LENGTH)
          : "";
        if (!text) return;

        // Anti-spam: rate limit + no identical repeats
        me.msgTimes = (me.msgTimes || []).filter((t) => now - t < 5000);
        if (me.msgTimes.length >= MAX_MESSAGES_PER_5S) {
          this.saveMeta(ws, me);
          this.send(ws, { type: "notice", text: "You are sending messages too fast. Please slow down." });
          return;
        }
        if (text === me.lastText && now - me.lastTextAt < 3000) {
          this.send(ws, { type: "notice", text: "Please do not repeat the same message." });
          return;
        }
        if (LINK_OR_PHONE.test(text)) {
          this.send(ws, { type: "notice", text: "Links and phone numbers are not allowed on StranMeet. Your message was not sent." });
          return;
        }
        me.msgTimes.push(now);
        me.lastText = text;
        me.lastTextAt = now;
        this.saveMeta(ws, me);

        const partner = this.sessions.get(me.partnerId);
        if (partner) {
          this.send(partner, { type: "message", text: maskProfanity(text), at: now });
        }
        break;
      }

      case "rtc_offer":
      case "rtc_answer":
      case "rtc_ice":
      case "video_reveal": {
        if (!me.partnerId) return;
        const partner = this.sessions.get(me.partnerId);
        if (partner) this.send(partner, data);
        break;
      }

      case "seen": {
        if (!me.partnerId) return;
        const partner = this.sessions.get(me.partnerId);
        if (partner) this.send(partner, { type: "seen" });
        break;
      }

      case "talk_again": {
        const partnerId = me.lastPartnerId;
        const fresh = Date.now() - (me.lastEndedAt || 0) < 60000;
        const partner = partnerId ? this.sessions.get(partnerId) : null;
        if (!me.canTalkAgain || !fresh || !partner || partner.readyState !== 1) {
          this.send(ws, { type: "talk_again_unavailable" });
          return;
        }
        const them = this.meta(partner);
        if (them.partnerId || them.lastPartnerId !== me.id || !them.canTalkAgain) {
          this.send(ws, { type: "talk_again_unavailable" });
          return;
        }
        me.talkAgain = true;
        me.searching = false;
        this.saveMeta(ws, me);
        if (them.talkAgain) {
          me.partnerId = them.id;
          me.talkAgain = false;
          me.canTalkAgain = false;
          them.partnerId = me.id;
          them.searching = false;
          them.talkAgain = false;
          them.canTalkAgain = false;
          this.saveMeta(ws, me);
          this.saveMeta(partner, them);
          const online = this.onlineCount();
          this.send(ws, { type: "matched", commonInterests: [], online, talkAgain: true, initiator: true, mode: me.mode || "text" });
          this.send(partner, { type: "matched", commonInterests: [], online, talkAgain: true, initiator: false, mode: me.mode || "text" });
        } else {
          this.send(ws, { type: "talk_again_waiting" });
          this.send(partner, { type: "talk_again_requested" });
        }
        break;
      }

      case "typing": {
        if (!me.partnerId) return;
        if (now - (me.lastTypingAt || 0) < 1000) return; // throttle
        me.lastTypingAt = now;
        this.saveMeta(ws, me);
        const partner = this.sessions.get(me.partnerId);
        if (partner) this.send(partner, { type: "typing" });
        break;
      }

      case "next": {
        const partnerId = me.partnerId;
        this.endChat(ws, "partner_disconnected");
        const fresh = this.meta(ws);
        fresh.avoidId = partnerId;
        fresh.avoidUntil = now + 4000; // do not instantly rematch the same person
        this.saveMeta(ws, fresh);
        // The client immediately sends "search" after this via beginSearch,
        // but search again here too so the flow works even without it.
        this.startSearching(ws, null);
        break;
      }

      case "stop": {
        this.endChat(ws, "partner_disconnected");
        this.send(ws, { type: "stopped" });
        break;
      }

      case "report":
      case "block": {
        const partnerId = me.partnerId;
        if (!partnerId) return;
        const partner = this.endChat(ws, "chat_ended");

        const fresh = this.meta(ws);
        if (!fresh.blocked.includes(partnerId)) fresh.blocked.push(partnerId);
        fresh.blocked = fresh.blocked.slice(-50);
        this.saveMeta(ws, fresh);

        if (data.type === "report" && partner) {
          const them = this.meta(partner);
          them.reports = (them.reports || 0) + 1;
          this.saveMeta(partner, them);
          // Persistent auto-ban: 3+ reports from different people in 24h.
          // Only a hashed IP + timestamps are stored, never messages/video.
          try {
            const key = "ban:" + them.ipHash;
            const rec = (await this.state.storage.get(key)) || { reports: [], banCount: 0, until: 0 };
            rec.reports = (rec.reports || []).filter((r) => now - r.at < 24 * 3600 * 1000);
            if (!rec.reports.some((r) => r.by === me.ipHash)) {
              rec.reports.push({ at: now, by: me.ipHash, reason: typeof data.reason === "string" ? data.reason.slice(0, 20) : "other" });
            }
            if (rec.reports.length >= 3 && rec.until <= now) {
              rec.banCount = (rec.banCount || 0) + 1;
              const days = Math.min(7, Math.pow(2, rec.banCount - 1));
              rec.until = now + days * 24 * 3600 * 1000;
              rec.reports = [];
              this.send(partner, { type: "banned", until: rec.until });
              try { partner.close(1008, "Banned after multiple reports"); } catch (_) { /* ignore */ }
            }
            await this.state.storage.put(key, rec);
          } catch (_) { /* storage unavailable: session report still counted */ }
        }

        this.startSearching(ws, null);
        break;
      }
    }
  }

  /* ---------------- Disconnects ---------------- */
  webSocketClose(ws) {
    this.cleanup(ws);
  }

  webSocketError(ws) {
    this.cleanup(ws);
  }

  cleanup(ws) {
    this.ensureSessions();
    const me = this.meta(ws);
    if (me.partnerId) this.endChat(ws, "partner_disconnected");
    if (me.id) this.sessions.delete(me.id);
    this.broadcastOnline(true);
  }
}
