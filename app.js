const $ = (id) => document.getElementById(id);
const cfg = window.CAMPFIRE_CONFIG;
const DEFAULT_THEME = { bg: "#1b1230", panel: "#2a1d47", accent: "#ff7a45", text: "#fff4e0" };
const STARTER = `<style>
  body { font-family: "Trebuchet MS"; background: #1b1230; color: #fff4e0; text-align: center; padding: 30px; }
  h1 { font-size: 48px; animation: bob 2s infinite; }
  @keyframes bob { 50% { transform: translateY(-10px); } }
  button { padding: 10px 20px; border-radius: 12px; }
</style>

<h1>🔥 welcome to our camp</h1>
<p>rules: be nice.</p>
<button onclick="this.textContent = 'clicked ' + (++n) + ' times'">poke the fire</button>
<script>let n = 0;<\/script>`;

let db, user, me, server = null, channel = null, feed = null;
let people = new Map(), unread = new Set(), recorder = null, loadId = 0;

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
function toast(msg) {
  $("toast").textContent = msg; $("toast").hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => ($("toast").hidden = true), 3500);
}
function must({ data, error }) {
  if (error) { toast(error.message); throw error; }
  return data;
}

// server-made pages run locked in a box: no access to accounts or messages, no network requests
function pageDoc(code) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; media-src data:">${code || STARTER}`;
}
function applyTheme(theme = {}) {
  for (const [k, fallback] of Object.entries(DEFAULT_THEME)) {
    const v = /^#[0-9a-f]{6}$/i.test(theme[k]) ? theme[k] : fallback;
    document.documentElement.style.setProperty(`--${k}`, v);
  }
}

const NAME_RULE = /^[a-z0-9._-]{3,16}$/;
// picture, or a sticker with their first letter
function picUrl(p) {
  if (p?.avatar_path) return db.storage.from("avatars").getPublicUrl(p.avatar_path).data.publicUrl;
  const letter = (p?.username ?? "?")[0].toUpperCase();
  return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#8be0c4"/><text x="20" y="28" font-size="22" font-family="sans-serif" font-weight="bold" text-anchor="middle" fill="#0e081c">${letter}</text></svg>`);
}
function showMe() {
  people.set(me.id, me);
  $("me").textContent = "@" + me.username;
  $("myPic").src = $("setPic").src = picUrl(me);
}
function showCard(p) {
  $("cardPic").src = picUrl(p);
  $("cardName").textContent = "@" + p.username;
  $("cardAbout").textContent = p.about || "";
  $("card").showModal();
}

// ---------- settings ----------
$("settingsBtn").onclick = () => {
  $("setName").value = me.username; $("setAbout").value = me.about || ""; $("setPass").value = "";
  $("settings").showModal();
};
$("closeSettings").onclick = () => $("settings").close();
// messages inside an open dialog would hide the toast, so use alert here
async function saveMe(fields) {
  const { data, error } = await db.from("profiles").update(fields).eq("id", me.id).select().single();
  if (error) { alert(error.code === "23505" ? "that username is taken" : error.message); return false; }
  me = data; showMe();
  return true;
}
$("saveProfile").onclick = async () => {
  const username = $("setName").value.trim().toLowerCase();
  if (username !== me.username && !NAME_RULE.test(username)) return alert("username: 3-16 of a-z, 0-9, . _ - (no emojis or spaces)");
  const fields = { about: $("setAbout").value.trim() };
  if (username !== me.username) fields.username = username;
  if (await saveMe(fields)) alert("saved!");
};
$("picFile").onchange = async () => {
  const f = $("picFile").files[0];
  $("picFile").value = "";
  if (!f) return;
  if (f.size > 2 * 1024 * 1024) return alert("picture too big (2 MB max)");
  const old = me.avatar_path, path = `${me.id}/${crypto.randomUUID()}.${f.type.split("/")[1]}`;
  const { error } = await db.storage.from("avatars").upload(path, f, { contentType: f.type });
  if (error) return alert(error.message);
  if (await saveMe({ avatar_path: path }) && old) await db.storage.from("avatars").remove([old]);
};
$("picRemove").onclick = async () => {
  const old = me.avatar_path;
  if (old && await saveMe({ avatar_path: null })) await db.storage.from("avatars").remove([old]);
};
$("savePass").onclick = async () => {
  const password = $("setPass").value;
  if (password.length < 6) return alert("at least 6 characters");
  const { error } = await db.auth.updateUser({ password });
  $("setPass").value = "";
  alert(error ? error.message : "password changed");
};

// ---------- welcome bot ----------
const BOT_NAME = "Marschewski";
const BOT_PIC = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#8ecbff"/><circle cx="20" cy="30" r="12" fill="#fff"/><circle cx="20" cy="15" r="9" fill="#fff"/><circle cx="17" cy="13" r="1.6" fill="#0e081c"/><circle cx="23" cy="13" r="1.6" fill="#0e081c"/><path d="M20 16l8 2-8 1z" fill="#ff7a45"/><path d="M12 8h16M15 8V2h10v6" stroke="#0e081c" stroke-width="3" fill="#0e081c"/></svg>`);
const botLines = () => [
  `hey @${me.username}! 👋 I'm ${BOT_NAME}. Welcome to Campfire. Here's how everything works.`,
  "💬 DMs: press the campfire button (top left), then \"+ new DM\" and type your friend's username.",
  "🏕️ Servers: the + button makes one. The ↪ button joins one with an invite code. To invite friends, open your server and press \"copy invite\".",
  "📺 Channels: # is for text, 🔊 is for voice. The server owner can add more with \"+ channel\".",
  "🖼️ Pictures: press the picture button next to the message box.",
  "🎙️ Voice messages: press the mic button to record, press it again to send.",
  "📞 Calls: open a DM or a voice channel and press \"join call\". There you can mute, turn on your camera or share your screen.",
  "🎨 Your own server page: if you own a server, press \"</> code server\" to design it with HTML, CSS and JavaScript and pick the colors.",
  "⚙️ Settings: press your name at the bottom left to change your picture, username, about me or password.",
  "🛡️ Stay safe: only call and share invites with people you know, and never give anyone your password. Have fun! 🔥",
];
function openBot() {
  clearChat();
  channel = { id: "bot", kind: "bot" };
  document.querySelectorAll("#channelList button").forEach((b) => b.classList.toggle("on", b.dataset.channel === "bot"));
  $("chatTitle").textContent = BOT_NAME;
  $("messages").replaceChildren(...botLines().map((line) =>
    el("div", { className: "msg" },
      el("img", { className: "pic", src: BOT_PIC, alt: "" }),
      el("b", { textContent: BOT_NAME }),
      el("span", { className: "badge", textContent: "BOT" }),
      el("p", { textContent: line }))));
  $("messages").scrollTop = 0;
}
function botButton() {
  const b = el("button", {}, el("img", { className: "pic", src: BOT_PIC, alt: "" }), BOT_NAME);
  b.dataset.channel = "bot";
  b.classList.toggle("on", channel?.id === "bot");
  b.onclick = openBot;
  return b;
}

// ---------- login ----------
$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  $("authError").textContent = "";
  const email = $("email").value, password = $("password").value;
  let res;
  if (e.submitter.name === "signup") {
    const username = $("username").value.trim().toLowerCase();
    if (!NAME_RULE.test(username)) return ($("authError").textContent = "pick a username: 3-16 of a-z, 0-9, . _ -");
    const { data: free } = await db.rpc("username_free", { wanted: username });
    if (free === false) return ($("authError").textContent = "that username is taken");
    res = await db.auth.signUp({ email, password, options: { data: { username }, emailRedirectTo: location.href } });
    if (!res.error && !res.data.session) return ($("authError").textContent = "check your email, then log in");
  } else {
    res = await db.auth.signInWithPassword({ email, password });
  }
  if (res.error) return ($("authError").textContent = res.error.message);
  start(res.data.session);
};
$("logout").onclick = async () => { Calls.leave(); await db.auth.signOut(); location.reload(); };

async function start(session) {
  if (!session || user) return;
  user = session.user;
  me = must(await db.from("profiles").select().eq("id", user.id).single());
  showMe();
  $("auth").hidden = true; $("app").hidden = false;

  // one live feed for everything I'm allowed to see
  feed = db.channel("feed")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, async ({ new: m }) => {
      if (m.channel_id === channel?.id) return addMessage(m, channel.id);
      unread.add(m.channel_id);
      document.querySelector(`[data-channel="${m.channel_id}"]`)?.classList.add("unread");
      if (m.author !== me.id) {
        if (!server && !document.querySelector(`[data-channel="${m.channel_id}"]`)) await showDms(true);
        toast("new message!");
      }
    })
    .subscribe();

  await loadServers();
  await showDms();
  // first time on this account: the bot says hi
  if (!user.user_metadata?.welcomed) {
    openBot();
    db.auth.updateUser({ data: { welcomed: true } });
  }
}

// ---------- servers + DMs ----------
async function loadServers() {
  const list = must(await db.from("servers").select().order("name"));
  $("serverList").replaceChildren(...list.map((s) => {
    const b = el("button", { className: "blob", title: s.name, textContent: [...s.name].slice(0, 2).join("") });
    b.dataset.server = s.id;
    b.onclick = () => openServer(s.id);
    return b;
  }));
  markRail();
}
function markRail() {
  document.querySelectorAll("#rail .blob").forEach((b) =>
    b.classList.toggle("on", server ? b.dataset.server === server.id : b.id === "homeBtn"));
}
function clearChat() {
  channel = null; loadId++;
  recorder?.cancel();
  Calls.leave();
  $("messages").replaceChildren(); $("messages").hidden = false;
  $("homeWrap").hidden = true; $("homeFrame").srcdoc = "";
  $("composer").hidden = true; $("callBtn").hidden = true;
  $("chatTitle").textContent = "pick a chat";
}
function channelButton(c, label) {
  const b = el("button", { textContent: label });
  b.dataset.channel = c.id;
  b.classList.toggle("unread", unread.has(c.id));
  b.classList.toggle("on", channel?.id === c.id);
  b.onclick = () => openChannel(c, label);
  return b;
}

async function showDms(keepChat) {
  if (!keepChat) { server = null; applyTheme(); clearChat(); }
  markRail();
  $("sideTitle").textContent = "DMs";
  $("serverTools").hidden = true; $("showHome").hidden = true; $("newDm").hidden = false;
  const rows = must(await db.from("dm_members").select("channel_id, profiles(id, username, avatar_path, about)").neq("user_id", me.id));
  if (server) return;
  $("channelList").replaceChildren(botButton(), ...rows.map((r) => {
    people.set(r.profiles.id, r.profiles);
    const b = channelButton({ id: r.channel_id, kind: "dm" }, "@" + r.profiles.username);
    b.prepend(el("img", { className: "pic", src: picUrl(r.profiles), alt: "" }));
    return b;
  }));
}

async function openServer(id) {
  server = must(await db.from("servers").select().eq("id", id).single());
  clearChat(); applyTheme(server.theme); markRail();
  $("sideTitle").textContent = server.name;
  const mine = server.owner === me.id;
  $("serverTools").hidden = false; $("newDm").hidden = true;
  $("addChannel").hidden = $("editServer").hidden = !mine;
  $("showHome").hidden = false;
  await loadChannels();
  showHome();
}
async function loadChannels() {
  const id = server.id;
  const rows = must(await db.from("channels").select().eq("server_id", id).order("kind").order("name"));
  if (server?.id !== id) return;
  $("channelList").replaceChildren(...rows.map((c) => channelButton(c, (c.kind === "voice" ? "🔊 " : "# ") + c.name)));
}
function showHome() {
  if (!server) return;
  channel = null; loadId++;
  recorder?.cancel();
  document.querySelectorAll("#channelList button").forEach((b) => b.classList.remove("on"));
  $("chatTitle").textContent = server.name;
  $("messages").hidden = true; $("composer").hidden = true; $("callBtn").hidden = true;
  $("homeWrap").hidden = false;
  $("homeFrame").srcdoc = pageDoc(server.code);
}

$("homeBtn").onclick = () => showDms();
$("showHome").onclick = showHome;
$("newServer").onclick = async () => {
  const name = prompt("Name your server:")?.trim();
  if (!name) return;
  const id = must(await db.rpc("create_server", { server_name: name }));
  await loadServers(); openServer(id);
};
$("joinServer").onclick = async () => {
  const code = prompt("Paste the invite code:");
  if (!code) return;
  const id = must(await db.rpc("join_server", { code_in: code }));
  await loadServers(); openServer(id);
};
$("newDm").onclick = async () => {
  const name = prompt("Their username:")?.replace("@", "");
  if (!name) return;
  const id = must(await db.rpc("open_dm", { other_name: name }));
  await showDms();
  document.querySelector(`[data-channel="${id}"]`)?.click();
};
$("copyInvite").onclick = async () => {
  try { await navigator.clipboard.writeText(server.invite); toast("invite copied: " + server.invite); }
  catch { prompt("Invite code:", server.invite); }
};
$("addChannel").onclick = async () => {
  const name = prompt("Channel name:")?.trim();
  if (!name) return;
  const kind = confirm("Make it a VOICE channel?\n(Cancel = text channel)") ? "voice" : "text";
  must(await db.from("channels").insert({ server_id: server.id, kind, name }));
  loadChannels();
};

// ---------- code editor ----------
const preview = () => ($("preview").srcdoc = pageDoc($("code").value));
$("editServer").onclick = () => {
  $("code").value = server.code || STARTER;
  for (const k in DEFAULT_THEME) $("c_" + k).value = server.theme[k] || DEFAULT_THEME[k];
  preview(); $("editor").showModal();
};
let previewTimer;
$("code").oninput = () => { clearTimeout(previewTimer); previewTimer = setTimeout(preview, 500); };
for (const k in DEFAULT_THEME) $("c_" + k).oninput = () =>
  applyTheme(Object.fromEntries(Object.keys(DEFAULT_THEME).map((n) => [n, $("c_" + n).value])));
$("saveCode").onclick = async () => {
  const theme = Object.fromEntries(Object.keys(DEFAULT_THEME).map((k) => [k, $("c_" + k).value]));
  server = must(await db.from("servers").update({ code: $("code").value, theme }).eq("id", server.id).select().single());
  $("editor").close(); showHome(); toast("saved!");
};
$("closeEditor").onclick = () => $("editor").close();
$("editor").onclose = () => { applyTheme(server?.theme); $("preview").srcdoc = ""; };

// ---------- chat ----------
async function openChannel(c, label) {
  clearChat();
  channel = c;
  people = new Map([[me.id, me]]); // reload names + pictures
  const mine = loadId;
  unread.delete(c.id);
  document.querySelectorAll("#channelList button").forEach((b) => {
    b.classList.toggle("on", b.dataset.channel === c.id);
    if (b.dataset.channel === c.id) b.classList.remove("unread");
  });
  $("chatTitle").textContent = label;
  $("composer").hidden = false;
  if (c.kind !== "text") {
    $("callBtn").hidden = false;
    $("callBtn").onclick = async () => {
      try {
        await Calls.join(db, c.id, me.username);
        if (c.kind === "dm") await post({ body: "📞 started a call. Press join call!" }, c.id);
      } catch (e) { toast("call failed: " + e.message); }
    };
  }
  const rows = must(await db.from("messages").select().eq("channel_id", c.id).order("id", { ascending: false }).limit(100));
  for (const m of rows.reverse()) {
    if (mine !== loadId) return;
    await addMessage(m, c.id);
  }
}

let chain = Promise.resolve(); // keeps messages in order
function addMessage(m, channelId) {
  return (chain = chain.then(() => render(m, channelId)).catch(console.error));
}
async function render(m, channelId) {
  if (channel?.id !== channelId || document.querySelector(`[data-msg="${m.id}"]`)) return;
  if (!people.has(m.author)) {
    const { data } = await db.from("profiles").select().eq("id", m.author).single();
    people.set(m.author, data ?? { username: "someone" });
  }
  const who = people.get(m.author);
  let url;
  if (m.media_path) url = (await db.storage.from("media").createSignedUrl(m.media_path, 3600)).data?.signedUrl;
  if (channel?.id !== channelId) return;

  const row = el("div", { className: "msg" },
    el("img", { className: "pic", src: picUrl(who), alt: "", onclick: () => showCard(who) }),
    el("b", { textContent: who.username, onclick: () => showCard(who) }),
    el("time", { textContent: new Date(m.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) }));
  row.dataset.msg = m.id;
  if (m.author === me.id) {
    const del = el("button", { textContent: "delete" });
    del.onclick = async () => { must(await db.from("messages").delete().eq("id", m.id)); row.remove(); };
    row.append(del);
  }
  if (m.body) row.append(el("p", { textContent: m.body }));
  const box = $("messages");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  if (url && m.media_kind === "image") {
    const img = el("img", { src: url, alt: "picture" });
    img.onload = () => { if (atBottom) box.scrollTop = box.scrollHeight; };
    row.append(img);
  }
  if (url && m.media_kind === "audio") row.append(el("audio", { src: url, controls: true }));
  box.append(row);
  if (atBottom) box.scrollTop = box.scrollHeight;
}

async function post(fields, channelId) {
  const m = must(await db.from("messages").insert({ channel_id: channelId, ...fields }).select().single());
  addMessage(m, channelId);
}
async function upload(blob, kind, channelId) {
  if (blob.size > 10 * 1024 * 1024) return toast("too big (10 MB max)");
  const type = blob.type.split(";")[0];
  const path = `${channelId}/${crypto.randomUUID()}.${type.split("/")[1]}`;
  must(await db.storage.from("media").upload(path, blob, { contentType: type }));
  await post({ media_path: path, media_kind: kind }, channelId);
}

$("composer").onsubmit = async (e) => {
  e.preventDefault();
  const body = $("text").value.trim();
  if (!body || !channel) return;
  $("text").value = "";
  try { await post({ body }, channel.id); } catch { $("text").value = body; }
};
$("file").onchange = async () => {
  const f = $("file").files[0];
  $("file").value = "";
  if (f && channel) await upload(f, "image", channel.id);
};
$("recordBtn").onclick = async () => {
  if (recorder) return recorder.send();
  const target = channel.id;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return toast("allow the microphone first"); }
  if (channel?.id !== target || recorder) return stream.getTracks().forEach((t) => t.stop());
  const rec = new MediaRecorder(stream), parts = [];
  let keep = true;
  rec.ondataavailable = (e) => parts.push(e.data);
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    $("recordBtn").classList.remove("recording"); recorder = null;
    if (keep) upload(new Blob(parts, { type: rec.mimeType.split(";")[0] }), "audio", target);
  };
  recorder = { send: () => rec.stop(), cancel: () => { keep = false; rec.stop(); recorder = null; } };
  rec.start();
  $("recordBtn").classList.add("recording");
  toast("recording... press 🎙️ again to send");
};

// ---------- snow ----------
(() => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = el("canvas", { id: "snow" }), ctx = canvas.getContext("2d");
  document.body.prepend(canvas);
  const size = () => { canvas.width = innerWidth; canvas.height = innerHeight; };
  addEventListener("resize", size); size();
  const flakes = Array.from({ length: 130 }, () => ({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 3, drift: Math.random() * 6 }));
  let last = 0;
  requestAnimationFrame(function fall(t) {
    const dt = Math.min(t - last, 50) / 1000; last = t;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#ffffffcc";
    for (const f of flakes) {
      f.y += (dt * (15 + f.r * 14)) / canvas.height;
      if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
      ctx.beginPath();
      ctx.arc(f.x * canvas.width + Math.sin(t / 1500 + f.drift) * 18, f.y * canvas.height, f.r, 0, 7);
      ctx.fill();
    }
    requestAnimationFrame(fall);
  });
})();

// ---------- install as app ----------
(() => {
  const inApp = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  let ask = null;
  const show = (yes) => { $("installBar").hidden = !yes; document.body.classList.toggle("has-install", yes); };
  let hidden = false;
  try { hidden = localStorage.getItem("campfire-no-install") === "1"; } catch {}
  show(!inApp && !hidden);
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); ask = e; });
  addEventListener("appinstalled", () => show(false));
  $("installBtn").onclick = async () => {
    if (ask) {
      const prompt_ = ask; ask = null; // the browser only lets us use it once
      prompt_.prompt();
      if ((await prompt_.userChoice).outcome === "accepted") show(false);
    } else {
      alert("Already installed? Open Campfire from your desktop or start menu.\n\nIf not:\n• Brave: menu ≡ → Save and Share → Install\n• Chrome: menu ⋮ → Cast, save, and share → Install page as app\n• Edge: menu … → Apps → Install this site as an app\n• iPhone: Share button → Add to Home Screen");
    }
  };
  $("installClose").onclick = () => {
    show(false);
    try { localStorage.setItem("campfire-no-install", "1"); } catch {}
  };
})();

// ---------- go ----------
(async () => {
  if (cfg.url.startsWith("PASTE")) {
    $("authError").textContent = "Setup needed: paste your Supabase values into config.js (see README).";
    document.querySelectorAll("#authForm button").forEach((b) => (b.disabled = true));
    return;
  }
  db = window.supabase.createClient(cfg.url, cfg.key);
  start((await db.auth.getSession()).data.session);
})();
