// Shared helpers for host and player pages.
const CFG = window.KAHOOT_CONFIG || {};
const SHAPES = ["▲", "◆", "●", "■"];

const $ = (sel) => document.querySelector(sel);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function show(id) {
  document.querySelectorAll(".screen").forEach((el) => { el.hidden = el.id !== id; });
}

function configProblem() {
  if (!CFG.SUPABASE_URL || CFG.SUPABASE_URL.includes("YOUR-PROJECT") ||
      !CFG.SUPABASE_ANON_KEY || CFG.SUPABASE_ANON_KEY.includes("YOUR-ANON")) {
    return "Supabase isn't configured yet. Edit js/config.js with your project URL and anon key (see README).";
  }
  if (!window.supabase) return "Could not load the Supabase library (check your internet connection).";
  return null;
}

let _client = null;
function client() {
  if (!_client) _client = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  return _client;
}

// Open the Realtime channel for a game code. `handlers` maps broadcast event name -> fn(payload).
function openChannel(code, presenceKey, handlers, extra = {}) {
  const ch = client().channel("kahoot-" + code, {
    config: { broadcast: { self: false }, presence: { key: presenceKey } },
  });
  for (const [event, fn] of Object.entries(handlers)) {
    ch.on("broadcast", { event }, ({ payload }) => fn(payload || {}));
  }
  if (extra.onPresenceLeave) {
    ch.on("presence", { event: "leave" }, ({ key }) => extra.onPresenceLeave(key));
  }
  return new Promise((resolve, reject) => {
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") resolve(ch);
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error("Could not connect (" + status + ")"));
    });
  });
}

function send(ch, event, payload) {
  return ch.send({ type: "broadcast", event, payload });
}
