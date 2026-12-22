// Voice + video calls: WebRTC (peer to peer). Supabase only passes the "hello, here's how to reach me" notes.
(() => {
  const ICE = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] }; // add a TURN server here if calls fail
  let db, room, myId, myName, mic, video, peers = new Map(), joining = false;
  const $ = (id) => document.getElementById(id);

  function tile(id, name, stream, muted) {
    let t = document.querySelector(`[data-peer="${id}"]`);
    if (!t) {
      t = document.createElement("div"); t.className = "tile novideo"; t.dataset.peer = id;
      const v = document.createElement("video"); v.autoplay = true; v.playsInline = true; v.muted = muted;
      const label = document.createElement("span");
      t.append(v, label); $("tiles").append(t);
    }
    t.querySelector("span").textContent = name;
    if (stream) {
      const v = t.querySelector("video");
      const update = () => {
        t.classList.toggle("novideo", !stream.getVideoTracks().length);
        v.srcObject = stream; v.play().catch(() => {});
      };
      stream.onaddtrack = update; stream.onremovetrack = update; update();
    }
  }

  const send = (to, data) =>
    room?.send({ type: "broadcast", event: "signal", payload: { from: myId, name: myName, to, ...data } });

  function peer(id, name) {
    if (peers.has(id)) return peers.get(id);
    const pc = new RTCPeerConnection(ICE);
    const p = { pc, making: false, ignore: false, polite: myId < id, videoSender: null, queue: Promise.resolve() };
    peers.set(id, p);
    tile(id, name, null, false);
    // the browser keeps this stream up to date when the other person turns video on or off
    pc.ontrack = ({ streams: [stream] }) => tile(id, name, stream, false);
    pc.onicecandidate = ({ candidate }) => candidate && send(id, { candidate });
    pc.onnegotiationneeded = async () => {
      try { p.making = true; await pc.setLocalDescription(); send(id, { description: pc.localDescription }); }
      catch (e) { console.error(e); } finally { p.making = false; }
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") pc.restartIce(); };
    mic.getTracks().forEach((t) => pc.addTrack(t, mic));
    if (video) p.videoSender = pc.addTrack(video, mic);
    return p;
  }

  async function onSignal(m) {
    if (m.to !== myId || !room) return;
    const p = peer(m.from, m.name);
    p.queue = p.queue.then(async () => {
      const { pc } = p;
      if (m.description) {
        const collision = m.description.type === "offer" && (p.making || pc.signalingState !== "stable");
        p.ignore = !p.polite && collision;
        if (p.ignore) return;
        await pc.setRemoteDescription(m.description);
        if (m.description.type === "offer") {
          await pc.setLocalDescription();
          send(m.from, { description: pc.localDescription });
        }
      } else if (m.candidate) {
        try { await pc.addIceCandidate(m.candidate); } catch (e) { if (!p.ignore) throw e; }
      }
    }).catch(console.error);
  }

  function drop(id) {
    peers.get(id)?.pc.close(); peers.delete(id);
    document.querySelector(`[data-peer="${id}"]`)?.remove();
  }

  async function join(client, channelId, username) {
    if (joining) return;
    joining = true;
    try {
      leave();
      db = client; myName = username; myId = crypto.randomUUID();
      mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      $("call").hidden = false; $("micBtn").textContent = "🎤 mute";
      tile(myId, `${myName} (you)`, mic, true);
      await db.realtime.setAuth();
      room = db.channel(`call:${channelId}`, { config: { private: true, presence: { key: myId } } });
      room.on("broadcast", { event: "signal" }, ({ payload }) => onSignal(payload))
        .on("presence", { event: "sync" }, () => {
          const here = room.presenceState();
          for (const [id, [info]] of Object.entries(here)) if (id !== myId) peer(id, info.name);
          for (const id of peers.keys()) if (!here[id]) drop(id);
        })
        .subscribe((status) => {
          if (status === "SUBSCRIBED") room.track({ name: myName });
          if (status === "CHANNEL_ERROR") alert("Couldn't connect to the call.");
        });
    } finally { joining = false; }
  }

  function setVideo(track) {
    video?.stop(); video = track;
    for (const p of peers.values()) {
      if (track && p.videoSender) p.videoSender.replaceTrack(track);
      else if (track) p.videoSender = p.pc.addTrack(track, mic);
      else if (p.videoSender) { p.pc.removeTrack(p.videoSender); p.videoSender = null; }
    }
    tile(myId, `${myName} (you)`, new MediaStream(track ? [track] : []), true);
  }

  function leave() {
    if (room) db.removeChannel(room);
    room = null;
    [...peers.keys()].forEach(drop);
    mic?.getTracks().forEach((t) => t.stop()); video?.stop();
    mic = video = null;
    $("tiles").replaceChildren(); $("call").hidden = true;
  }

  async function toggleVideo(kind) {
    if (video && video.kind_ === kind) return setVideo(null);
    try {
      const s = kind === "screen"
        ? await navigator.mediaDevices.getDisplayMedia({ video: true })
        : await navigator.mediaDevices.getUserMedia({ video: true });
      if (!room) return s.getTracks().forEach((t) => t.stop());
      const t = s.getVideoTracks()[0];
      t.kind_ = kind;
      t.onended = () => { if (video === t) setVideo(null); };
      setVideo(t);
    } catch (e) { console.warn(e); }
  }

  $("micBtn").onclick = () => {
    const t = mic?.getAudioTracks()[0]; if (!t) return;
    t.enabled = !t.enabled;
    $("micBtn").textContent = t.enabled ? "🎤 mute" : "🔇 unmute";
  };
  $("camBtn").onclick = () => toggleVideo("camera");
  $("screenBtn").onclick = () => toggleVideo("screen");
  $("leaveBtn").onclick = leave;

  window.Calls = { join, leave };
})();
