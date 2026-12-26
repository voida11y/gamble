/* Sound and visual effects. Sounds are generated in the browser, so there are no audio files. */
window.FX = (() => {
  let ctx = null, muted = false;
  try { muted = localStorage.getItem("tienlen.mute") === "1"; } catch {}
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const audio = () => {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx ||= new AC();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  };
  // browsers only allow sound after a tap or key press
  addEventListener("pointerdown", () => audio());
  addEventListener("keydown", () => audio());

  function tone(freq, at, len, type = "sine", vol = .12, end = freq) {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(end, t + len);
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + len);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len + .02);
  }
  function swish(at, len, freq, vol = .18) {          // filtered noise: the sound of a card
    const n = Math.ceil(ctx.sampleRate * len), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; f.type = "bandpass"; f.frequency.value = freq; g.gain.value = vol;
    src.connect(f).connect(g).connect(ctx.destination); src.start(ctx.currentTime + at);
  }
  const clink = (at, f, vol = .05) => { tone(f, at, .07, "sine", vol, f * .98); tone(f * 2.76, at, .04, "sine", vol * .5); };
  const SOUNDS = {
    deal: () => { for (let i = 0; i < 13; i++) { swish(i * .07, .06, 3200, .25); swish(i * .07 + .02, .04, 900, .2); } },
    play: () => { swish(0, .14, 2100, .45); swish(.09, .07, 650, .6); tone(150, .09, .1, "triangle", .16, 70); },
    select: () => tone(700, 0, .05, "sine", .06),
    pass: () => tone(260, 0, .16, "sine", .1, 180),
    turn: () => { tone(660, 0, .14); tone(880, .12, .2); },
    big: () => { tone(140, 0, .45, "sawtooth", .16, 45); swish(0, .35, 500, .6); tone(520, .05, .3, "square", .05, 1040); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * .11, .3, "triangle", .14)),
    lose: () => [392, 330, 262].forEach((f, i) => tone(f, i * .18, .3, "triangle", .12)),
    chips: () => { for (let i = 0; i < 11; i++) clink(i * .055 + Math.random() * .02, 2100 + Math.random() * 1100, .06); }
  };
  function sound(name, delay = 0) {
    if (muted) return;
    setTimeout(() => { if (!muted && audio()) SOUNDS[name](); }, delay);
  }

  function float(text, at, cls) {
    const e = document.createElement("div");
    e.className = cls; e.textContent = text;
    e.style.left = at.x + "px"; e.style.top = at.y + "px";
    document.getElementById("pops").append(e);
    setTimeout(() => e.remove(), 1400);
  }
  function confetti() {
    if (still()) return;
    const box = document.getElementById("pops"), colors = ["#e8b84a", "#ff5d6c", "#57c8ff", "#7ee081", "#fff"];
    for (let i = 0; i < 90; i++) {
      const e = document.createElement("i");
      e.className = "confetti"; e.style.background = colors[i % colors.length];
      box.append(e);
      const x = Math.random() * innerWidth, drift = (Math.random() - .5) * 240;
      e.animate([{ transform: `translate(${x}px,-20px) rotate(0deg)` }, { transform: `translate(${x + drift}px,${innerHeight + 30}px) rotate(${720 * Math.random()}deg)` }],
        { duration: 1600 + Math.random() * 1400, delay: Math.random() * 500, easing: "ease-in", fill: "both" }).onfinish = () => e.remove();
    }
  }
  function shake(node) {
    if (!still()) node.animate([0, -9, 8, -6, 4, 0].map(x => ({ translate: x + "px 0" })), { duration: 420 });
  }
  /* Soft background music, made up as it goes: slow chords, a walking bass and a brushed beat. */
  let music = true, timer = 0, bar = 0, out = null;
  try { music = localStorage.getItem("tienlen.music") !== "0"; } catch {}
  const hz = n => 440 * 2 ** ((n - 69) / 12);
  const CHORDS = [[50, 65, 69, 72, 76], [43, 65, 69, 71, 74], [48, 64, 67, 71, 74], [45, 64, 67, 72, 73]];
  function note(freq, at, len, vol, type) {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(.25, len / 3)); g.gain.exponentialRampToValueAtTime(.0001, t + len);
    o.connect(g).connect(out); o.start(t); o.stop(t + len + .05);
  }
  function playBar() {
    if (!music || document.hidden || !ctx || ctx.state !== "running") return;
    const [root, ...notes] = CHORDS[bar++ % CHORDS.length], beat = .6;
    notes.forEach((n, i) => note(hz(n), i * .03, beat * 3.9, .016, "sine"));
    [0, 7, 9, 11].forEach((step, i) => note(hz(root - 12 + step), i * beat, beat * .9, .05, "triangle"));
    if (Math.random() < .6) note(hz(notes[Math.floor(Math.random() * notes.length)] + 12), beat * (1 + Math.floor(Math.random() * 3)), .7, .018, "triangle");
  }
  function startMusic() {
    if (!music || timer || !audio()) return;
    out = ctx.createGain(); out.gain.value = 1; out.connect(ctx.destination);
    timer = setInterval(playBar, 2400);
    setTimeout(playBar, 100);
  }
  function stopMusic() { clearInterval(timer); timer = 0; out?.disconnect(); out = null; }
  addEventListener("pointerdown", startMusic);
  addEventListener("keydown", startMusic);

  return {
    get music() { return music; },
    toggleMusic() { music = !music; try { localStorage.setItem("tienlen.music", music ? "1" : "0"); } catch {} if (music) startMusic(); else stopMusic(); },
    sound, float, confetti, shake,
    get muted() { return muted; },
    toggle() { muted = !muted; try { localStorage.setItem("tienlen.mute", muted ? "1" : "0"); } catch {} if (!muted) sound("turn"); return muted; }
  };
})();
