"use strict";
(function () {
const $ = id => document.getElementById(id);
const CFG = window.CONFIG;
const STORE = "tienlen.bank.v1";
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const cleanName = s => String(s ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 16) || "Player";
const MAX_CHIPS = 1e15;               // only there so the sums stay exact
const amount = v => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_CHIPS) : null; };

const BOTS = ["bot1", "bot2", "bot3"];

/* =================== HOST: owns the cards, the chips and the bank =================== */
let H = null;

/* Gives back the bets of a round that never finished. */
function refund(bank) {
  const p = bank.pending, bets = p.bets || Object.fromEntries(p.ids.map(id => [id, p.ante]));
  for (const [id, v] of Object.entries(bets)) if (bank.accounts[id]) bank.accounts[id].chips += v;
}
function loadBank() {
  const b = read(STORE, null) || { accounts: {}, log: [], pending: null, autoRepay: false };
  if (b.pending) {                      // page was closed mid-round: give the antes back
    refund(b);
    b.pending = null; b.log.unshift(stamp("Unfinished round: antes returned")); write(STORE, b);
  }
  BOTS.forEach((id, i) => { if (b.accounts[id]) b.accounts[id].name = `Player ${i + 2}`; });
  return b;
}
const stamp = text => `${new Date().toLocaleString()} · ${text}`;
function note(text) { H.bank.log.unshift(stamp(text)); H.bank.log.length = Math.min(H.bank.log.length, 200); }
const save = () => write(STORE, H.bank);
function account(id, name) {
  const a = H.bank.accounts[id] ||= { name, chips: CFG.startingChips, debt: 0 };
  if (name) a.name = name;
  return a;
}
const acc = i => H.bank.accounts[H.seats[i].id];
const botSeat = i => { const id = BOTS[i]; account(id, `Player ${i + 2}`); return { id, kind: "bot", conn: null }; };

function createHost(name, size) {
  H = { bank: loadBank(), seats: [], round: null, pot: 0, ante: amount(read("tienlen.ante", 0)) || CFG.antes[0], lastLoser: null, timer: 0, holdUntil: 0,
        events: [], seq: 0, bets: {}, stakes: [], waiting: [], summary: null, roundNo: 0, moves: 0, score: {}, turnKey: "", deadline: 0, peer: null, code: "" };
  account("host", name === "Player" ? "Player 1" : name);
  H.seats.push({ id: "host", kind: "host", conn: null });
  for (let i = 1; i < size; i++) H.seats.push(botSeat(i - 1));
  save();
}

// The host and the bots bet H.ante; each online player chooses their own.
const betOf = i => H.seats[i].kind === "remote" ? H.bets[H.seats[i].id] || CFG.antes[0] : H.ante;
const eligible = () => H.seats.map((_, i) => acc(i).chips >= betOf(i));
const running = () => H.round && !H.round.order;

function startRound() {
  if (!H || running()) return;
  seatWaiting();
  const ok = eligible();
  if (ok.filter(Boolean).length < 2) return broadcast();
  const ids = H.seats.filter((_, i) => ok[i]).map(s => s.id);
  H.stakes = H.seats.map((_, i) => ok[i] ? betOf(i) : 0);
  H.stakes.forEach((v, i) => { acc(i).chips -= v; });
  H.pot = H.stakes.reduce((t, v) => t + v, 0);
  H.bank.pending = { bets: Object.fromEntries(H.seats.map((s, i) => [s.id, H.stakes[i]]).filter(([, v]) => v)) };
  save();
  H.round = TL.newRound(ok, H.lastLoser);
  H.summary = null; H.roundNo++;
  H.events.push({ type: "deal" }, ...H.round.shed.map((x, i) => ({ type: "shed", seat: x.seat, cards: x.cards, i })));
  H.holdUntil = Date.now() + (reduced() ? 300 : 1500 + H.round.shed.length * 800);
  broadcast(); schedule();
}

function finishRound() {
  const r = H.round, shares = TL.sidePayouts(H.stakes, r.order, CFG.secondPlaceShare, r.dead);
  r.order.forEach((seat, place) => {
    const s = H.score[H.seats[seat].id] ||= { wins: 0, games: 0 };
    s.games++; if (place === 0) s.wins++;
  });
  const rows = r.order.map((seat, place) => {
    const a = acc(seat), won = shares[place], bet = H.stakes[seat];
    a.chips += won;
    let repaid = 0;
    if (H.bank.autoRepay && a.debt && won > bet) {
      repaid = Math.min(a.debt, won - bet, a.chips);
      a.chips -= repaid; a.debt -= repaid;
      if (repaid) note(`${a.name} repaid ${repaid} from winnings (owes ${a.debt})`);
    }
    const score = H.score[H.seats[seat].id];
    return { seat, wins: score.wins, games: score.games, name: a.name, bet, won, net: won - bet, repaid, chips: a.chips, debt: a.debt, left: r.hands[seat].length, dead: r.dead.includes(seat) };
  });
  H.lastLoser = r.order[r.order.length - 1];
  H.summary = { no: H.roundNo, rows };
  H.events.push({ type: "award", to: rows.filter(x => x.won).map(x => x.seat) });
  H.bank.pending = null; H.pot = 0; save();
}

function act(seat, msg) {
  if (!running() || Date.now() < H.holdUntil) return;
  let res;
  if (msg.t === "play" && Array.isArray(msg.cards) && msg.cards.length <= 52 && msg.cards.every(Number.isInteger)) res = TL.play(H.round, seat, msg.cards);
  else if (msg.t === "pass") res = TL.pass(H.round, seat);
  else return;
  if (res.error) return;
  H.moves++;
  H.events.push(...res.events);
  if (H.round.order) finishRound();
  broadcast(); schedule();
}

// Bots, and seats whose player has lost connection, are played automatically.
const isAuto = i => H.seats[i].kind === "bot" || (H.seats[i].kind === "remote" && !H.seats[i].conn);
const TURN_MS = 30000;                     // online rooms only
function schedule() {
  clearTimeout(H.timer);
  if (!running()) { H.deadline = 0; return; }
  const wait = Math.max(0, H.holdUntil - Date.now());
  const seat = H.round.turn;
  if (!isAuto(seat)) {
    const key = `${H.roundNo}:${H.moves}:${seat}`;
    if (H.code && key !== H.turnKey) { H.turnKey = key; H.deadline = Date.now() + wait + TURN_MS; broadcast(); }
    if (wait) H.timer = setTimeout(() => { broadcast(); schedule(); }, wait + 20);
    else if (H.code) H.timer = setTimeout(() => {          // time is up: pass, or lead for them
      const move = H.round.table ? null : TL.botMove(H.round, seat);
      act(seat, move ? { t: "play", cards: move } : { t: "pass" });
    }, Math.max(0, H.deadline - Date.now()));
    return;
  }
  H.deadline = 0;
  // think like a person: quick when there is nothing to do, slower when there is a choice
  const choices = TL.allMoves(H.round.hands[seat]).filter(m => !TL.check(H.round, seat, m)).length;
  const pause = choices ? 500 + Math.random() * 600 + Math.min(choices, 8) * 60 : 450;
  H.timer = setTimeout(() => {
    const move = TL.smartMove(H.round, seat);
    act(seat, move ? { t: "play", cards: move } : { t: "pass" });
  }, wait + pause);
}

/* What one seat is allowed to see. Other players' cards are never included. */
function viewFor(seat) {
  const r = H.round, ok = eligible();
  return {
    you: seat, code: H.code, ante: seat >= 0 ? betOf(seat) : CFG.antes[0], pot: H.pot, running: !!running(), dealing: Date.now() < H.holdUntil,
    canDeal: ok.filter(Boolean).length >= 2,
    seats: H.seats.map((s, i) => {
      const a = acc(i), inRound = !!r && r.playing[i];
      return { name: a.name, chips: a.chips, debt: a.debt, kind: s.kind,
        away: s.kind === "remote" && !s.conn, broke: a.chips < betOf(i), inRound, bet: running() ? H.stakes[i] : betOf(i),
        count: inRound ? r.hands[i].length : 0, passed: !!running() && r.passed[i],
        place: r ? r.finished.indexOf(i) + 1 : 0, dead: !!r && r.dead.includes(i), dealer: !!r && r.dealer === i };
    }),
    hand: seat >= 0 && r ? r.hands[seat] : [],
    turn: running() ? r.turn : -1,
    table: r && r.table ? r.table : null, by: r ? r.by : -1,
    round: seat >= 0 && running() ? { n: r.n, playing: r.playing, hands: r.hands.map((h, i) => i === seat ? h : []), turn: r.turn, table: r.table, order: null, finished: r.finished, dead: r.dead } : null,
    timeLeft: H.deadline && running() ? Math.max(0, H.deadline - Math.max(Date.now(), H.holdUntil)) : 0,
    discarded: r ? r.used.length - (r.table ? r.table.len : 0) : 0,
    peek: peeking, hacked: !!r && !!r.hacked, fresh: !!r && r.used.length === r.shed.reduce((n, x) => n + x.cards.length, 0),
    summary: H.summary, roundNo: H.roundNo, shed: r ? r.shed : []
  };
}

function broadcast() {
  if (!H) return;
  const events = H.events.splice(0);
  H.seats.forEach((s, i) => { if (s.conn) send(s.conn, { t: "view", view: viewFor(i), events }); });
  for (const w of H.waiting) send(w.conn, { t: "view", view: viewFor(-1), events });
  show(viewFor(0), events);
  renderPeek();
  if (bankOpen) renderBank();
}

/* ---------- online: host side ---------- */
const send = (conn, data) => { if (conn?.open) conn.send(data); };

function seatWaiting() {
  H.waiting = H.waiting.filter(w => {
    const i = H.seats.findIndex(s => s.kind === "bot");
    if (i < 0) return true;
    H.seats[i] = { id: w.id, kind: "remote", conn: w.conn };
    const a = H.bank.accounts[w.id];
    if (/^Player( \d)?$/.test(a.name)) a.name = `Player ${i + 1}`;
    return false;
  });
}

function onGuest(conn) {
  conn.lastSeen = Date.now();
  conn.on("data", m => {
    if (!H || !m || typeof m !== "object") return;
    conn.lastSeen = Date.now();
    if (m.t === "join") {
      if (typeof m.token !== "string" || !/^[a-z0-9]{8,40}$/.test(m.token)) return conn.close();
      const id = "g:" + m.token, name = cleanName(m.name);
      const mine = H.seats.find(s => s.id === id);
      if (mine) { if (mine.conn && mine.conn !== conn) mine.conn.close(); mine.conn = conn; account(id, name === "Player" ? "" : name); }
      else {
        const humans = H.seats.filter(s => s.kind !== "bot").length + H.waiting.filter(w => w.id !== id).length;
        if (humans >= H.seats.length) { send(conn, { t: "full" }); return; }
        account(id, name);
        H.waiting = H.waiting.filter(w => w.id !== id);
        H.waiting.push({ id, conn });
        if (!running()) seatWaiting();
      }
      save(); broadcast(); schedule();
    } else if (m.t === "bet") {
      const mine = H.seats.find(s => s.conn === conn) , waiting = H.waiting.find(w => w.conn === conn);
      const id = (mine || waiting)?.id, v = amount(m.amount);
      if (id && v > 0) { H.bets[id] = v; broadcast(); }
    } else if (m.t === "play" || m.t === "pass") {
      const seat = H.seats.findIndex(s => s.conn === conn);
      if (seat >= 0) act(seat, m);
    }
  });
  const gone = () => dropGuest(conn);
  conn.on("close", gone);
}
function dropGuest(conn) {
  if (!H) return;
  let changed = false;
  for (const s of H.seats) if (s.conn === conn) { s.conn = null; changed = true; }
  const before = H.waiting.length;
  H.waiting = H.waiting.filter(w => w.conn !== conn);
  if (changed || before !== H.waiting.length) { broadcast(); schedule(); }
}
setInterval(() => {
  if (H) for (const c of [...H.seats.map(s => s.conn), ...H.waiting.map(w => w.conn)]) {
    if (!c) continue;
    if (Date.now() - c.lastSeen > 45000) { c.close(); dropGuest(c); } else send(c, { t: "ping" });
  }
  if (guest) {
    send(guest.conn, { t: "ping" });
    if (guest.seen && Date.now() - guest.seen > 45000) leave("Lost connection to the host.");
  }
}, 5000);

let opening = false;
async function openRoom() {
  if (opening) return;
  if (!window.mqtt || !crypto.subtle) return lobbyMsg("Online rooms need the https:// address and all game files uploaded.");
  opening = true; lobbyMsg("Creating room…");
  try {
    const room = await NET.host(CFG.relays, c => { c.lastSeen = Date.now(); onGuest(c); });
    if (H || guest) return room.destroy();          // the player started something else meanwhile
    createHost(myName(), Number($("seats").value));
    H.peer = room; H.code = room.code;
    enterGame(); broadcast();
  } catch { lobbyMsg("Couldn't reach the message servers. Check your internet, or play against bots."); }
  finally { opening = false; }
}

/* =================== GUEST =================== */
let guest = null;
function joinRoom() {
  const code = $("code").value.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) return lobbyMsg("Enter the 6-character room code.");
  if (H) return;
  if (!window.mqtt || !crypto.subtle) return lobbyMsg("Online rooms need the https:// address and all game files uploaded.");
  let token = read("tienlen.token", null);
  if (!token) { token = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(36).padStart(2, "0")).join(""); write("tienlen.token", token); }
  if (guest) return;
  lobbyMsg("Connecting…");
  const g = guest = { conn: null, seen: 0, code };
  g.fail = setTimeout(() => leave("No answer from the room. Check the code and that the host's page is open."), 25000);
  NET.join(CFG.relays, code).then(conn => {
    if (guest !== g) return conn.destroy();
    g.conn = conn;
    conn.on("data", m => {
      if (guest !== g) return;
      if (!g.seen) { clearTimeout(g.fail); enterGame(); }
      g.seen = Date.now();
      if (m.t === "view") show(m.view, m.events);
      else if (m.t === "full") leave("That room is full.");
    });
    conn.on("close", () => { if (guest === g) leave("The host closed the room."); });
    send(conn, { t: "join", token, name: myName() });
    const bet = amount(read("tienlen.ante", 0));
    if (bet) send(conn, { t: "bet", amount: bet });
  }).catch(e => { if (guest === g) leave(e.message === "noroom" ? "No room answered to that code." : "Couldn't reach the message server."); });
}

/* =================== SCREENS =================== */
const myName = () => { const n = cleanName($("name").value); write("tienlen.name", n); return n; };
const lobbyMsg = t => { $("lobbyMsg").textContent = t; };
function enterGame() {
  $("lobby").hidden = true; $("game").hidden = false; $("leaveBtn").hidden = false; $("bankBtn").hidden = !H;
  lobbyMsg(""); V = null; selected.clear(); shownSummary = 0;
}
function leave(message = "") {
  peeking = false; $("peek").hidden = true;
  if (H) {
    clearTimeout(H.timer);
    if (running()) { refund(H.bank); H.bank.pending = null; save(); }
    H.peer?.destroy(); H = null;
  }
  if (guest) { const g = guest; guest = null; clearTimeout(g.fail); g.conn?.destroy(); }
  V = null; bankOpen = false;
  $("bank").close(); $("summary").close(); $("fx").replaceChildren();
  $("game").hidden = true; $("lobby").hidden = false; $("leaveBtn").hidden = true; $("bankBtn").hidden = true; $("roomTag").hidden = true;
  lobbyMsg(message);
}

/* =================== TABLE VIEW =================== */
let V = null, sortMode = "rank", shownSummary = 0, handKey = "";
const selected = new Set();

function cardEl(c) {
  const e = el("div", { className: "card" });
  e.style.backgroundPosition = `${TL.rank(c) / 12 * 100}% ${TL.suit(c) / 3 * 100}%`;
  e.setAttribute("role", "img");
  e.setAttribute("aria-label", TL.RANKS[TL.rank(c)] + TL.SUITS[TL.suit(c)]);
  e.dataset.c = c;
  return e;
}
const badge = debt => debt ? el("span", { className: "debt" }, `-${debt} debt`) : null;
const chipText = s => el("div", { className: "chips" }, CHIPS.chip(CHIPS.split(s.chips)[0]?.[0] || 1), el("span", {}, String(s.chips)), badge(s.debt));
let custom = [];                       // the player's own card order, used when sortMode is "manual"
const sortHand = h => [...h].sort((a, b) => sortMode === "manual" ? custom.indexOf(a) - custom.indexOf(b)
  : sortMode === "rank" ? a - b : TL.suit(a) - TL.suit(b) || a - b);
const rel = seat => (seat - Math.max(0, V.you) + V.seats.length) % V.seats.length;
const POS = { 2: [[50, 91], [50, 13]], 3: [[50, 91], [13, 34], [87, 34]], 4: [[50, 91], [10, 32], [50, 12], [90, 32]] };
const seatPoint = seat => {
  if (seat === V.you) return centerOf($("hand"));
  const node = document.querySelector(`.seat[data-i="${seat}"]`);
  return node ? centerOf(node) : centerOf($("pot"));
};
const centerOf = node => { const b = node.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; };

function fly(node, from, to, ms, delay = 0, arc = 40) {
  if (reduced()) return;
  $("fx").append(node);
  const w = node.offsetWidth / 2, h = node.offsetHeight / 2;
  const at = (p, lift) => `translate(${p.x - w}px,${p.y - h - lift}px)`;
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const a = node.animate([
    { transform: `${at(from, 0)} rotate(-18deg) scale(1)`, opacity: 1 },
    { transform: `${at(mid, arc)} rotate(-4deg) scale(1.22)`, opacity: 1, offset: .5 },
    { transform: `${at(to, 0)} rotate(0deg) scale(1)`, opacity: .95 }
  ], { duration: ms, delay, easing: "cubic-bezier(.3,.6,.35,1)", fill: "both" });
  a.onfinish = () => node.remove();
  setTimeout(() => node.remove(), ms + delay + 200);
}

/* Cards travel from the middle into your hand and turn face up. */
function dealHand() {
  if (reduced()) return;
  const from = centerOf($("center"));
  [...$("hand").children].forEach((node, i) => {
    const b = node.getBoundingClientRect(), delay = i * 70;
    node.classList.add("back");
    node.animate([
      { translate: `${from.x - b.left - b.width / 2}px ${from.y - b.top - b.height / 2}px`, scale: "1 1", opacity: 0 },
      { opacity: 1, offset: .1 },
      { translate: "0 -14px", scale: "0.04 1.06", offset: .65 },
      { translate: "0 0", scale: "1 1", opacity: 1 }
    ], { duration: 480, delay, fill: "backwards", easing: "ease-out" });
    setTimeout(() => node.classList.remove("back"), delay + 312);
  });
}

function spotlight() {
  const spot = $("spot");
  spot.classList.toggle("on", V.running && !V.dealing);
  if (!V.running || V.dealing) return;
  const table = $("table").getBoundingClientRect(), seat = document.querySelector(`.seat[data-i="${V.turn}"]`);
  const p = seat ? centerOf(seat) : { x: table.left + table.width / 2, y: table.bottom - 20 };
  spot.style.transform = `translate(${p.x - table.left}px,${p.y - table.top}px)`;
}

function discardPile() {
  const box = $("discard"), n = V.discarded || 0;
  box.hidden = !n;
  box.replaceChildren(...Array.from({ length: Math.min(9, Math.ceil(n / 3)) }, (_, i) => {
    const c = el("i", {});
    c.style.transform = `translate(${(i * 7 % 5) - 2}px,${-i * 1.5}px) rotate(${i * 47 % 50 - 25}deg)`;
    return c;
  }), el("span", {}, String(n)));
}

let clock = null;
function turnClock() {
  const bar = $("timer");
  clock?.cancel();
  bar.hidden = !(V.running && V.timeLeft);
  if (bar.hidden) return;
  bar.classList.toggle("mine", V.turn === V.you);
  clock = bar.firstElementChild.animate([{ transform: `scaleX(${Math.min(1, V.timeLeft / 30000)})` }, { transform: "scaleX(0)" }], { duration: V.timeLeft, fill: "forwards" });
}

function party(text) {
  const box = el("div", { className: "party", role: "status" }, el("div", { className: "rays" }), el("b", {}, text));
  $("pops").append(box);
  setTimeout(() => box.remove(), 2100);
}

function flyChips(amount, from, to, delay) {
  CHIPS.split(amount).flatMap(([v, n]) => Array(Math.min(n, 10)).fill(v)).slice(0, 10)
    .forEach((v, i) => fly(CHIPS.chip(v), from, to, 650, delay + i * 70));
}

function show(view, events = []) {
  // remember where things are before the table is redrawn
  const oldPile = [...$("pile").children].map(n => ({ n: n.cloneNode(true), p: centerOf(n) }));
  const wasMine = isMyTurn();
  V = view;
  if (events.some(e => e.type === "deal")) { selected.clear(); if (sortMode === "manual") sortMode = "rank"; $("summary").close(); }
  for (const c of [...selected]) if (!V.hand.includes(c)) selected.delete(c);
  render();
  discardPile(); spotlight(); turnClock();
  if (events.some(e => e.type === "deal")) dealHand();
  let delay = 0;
  for (const e of events) {
    if (e.type === "deal") {
      FX.sound("deal");
      const from = centerOf($("center")); let k = 0;
      V.seats.forEach((s, i) => { if (s.inRound) for (let n = 0; n < 13; n++) fly(el("div", { className: "card back" }), from, seatPoint(i), 320, k++ * 22); });
      V.seats.forEach((s, i) => { if (s.inRound) flyChips(s.bet, seatPoint(i), centerOf($("pot")), 0); });
    } else if (e.type === "shed") {
      const at = reduced() ? 0 : 1300 + e.i * 800, from = seatPoint(e.seat), to = centerOf($("pile"));
      const text = `${V.seats[e.seat].name} sheds ${e.cards.map(c => TL.label(c)).join(" ")}`;
      setTimeout(() => FX.float(text, { x: to.x, y: to.y - 50 - e.i * 30 }, "bubble"), at);
      e.cards.forEach((c, i) => fly(cardEl(c), from, { x: to.x + (i - (e.cards.length - 1) / 2) * 30, y: to.y }, 650, at));
      FX.sound("play", at);
    } else if (e.type === "play") {
      const twos = e.cards.filter(c => TL.rank(c) === 12).length, quad = TL.classify(e.cards)?.type === "quad";
      if (twos || quad || e.chop) {
        FX.sound("big", 250); FX.float(e.chop ? "Chop!" : quad ? "Four of a kind!" : twos > 1 ? `${twos} × 2!` : "2!", centerOf($("pot")), "banner"); FX.shake($("table"));
      } else FX.sound("play", 200);
      const from = seatPoint(e.seat);
      e.cards.forEach((c, i) => fly(cardEl(c), from, { x: centerOf($("pile")).x + (i - (e.cards.length - 1) / 2) * 30, y: centerOf($("pile")).y }, 380, i * 25, 70));
      if (!reduced() && V.table) $("pile").animate([{ opacity: 0 }, { opacity: 0, offset: .9 }, { opacity: 1 }], 360);
      delay = 420;
    } else if (e.type === "dead") {
      FX.sound("lose", 300); FX.float("Leftover 2s!", centerOf($("pot")), "banner"); FX.shake($("table"));
    } else if (e.type === "pass") {
      FX.sound("pass"); FX.float("Pass", seatPoint(e.seat), "bubble");
    } else if (e.type === "clear") {
      const to = V.discarded ? centerOf($("discard")) : centerOf($("pot"));
      oldPile.forEach((o, i) => { o.n.classList.add("back"); o.n.style.rotate = "0deg"; fly(o.n, o.p, to, 480, delay + i * 30, 20); });
    } else if (e.type === "award") {
      FX.sound("chips", delay);
      const from = centerOf($("pot"));
      e.to.forEach(seat => flyChips(V.summary?.rows.find(r => r.seat === seat)?.won || 0, from, seatPoint(seat), delay));
    }
  }
  if (!wasMine && isMyTurn()) { FX.sound("turn", delay); navigator.vibrate?.(80); }
  if (V.summary && !V.running && V.summary.no !== shownSummary) {
    shownSummary = V.summary.no;
    const no = shownSummary;
    setTimeout(() => {
      if (!V || V.running || V.summary?.no !== no) return;
      const rows = V.summary.rows, mine = rows.findIndex(r => r.seat === V.you);
      if (mine === 0) { FX.sound("win"); FX.confetti(); } else if (mine === rows.length - 1) FX.sound("lose");
      party(mine === 0 ? "You win!" : `${rows[0].name} wins`);
      setTimeout(() => { if (V && !V.running && V.summary?.no === no) openSummary(); }, reduced() ? 0 : 1900);
    }, reduced() ? 100 : 900);
  }
}

function render() {
  const n = V.seats.length, me = V.seats[V.you];
  $("roomTag").hidden = !V.code; $("roomTag").textContent = V.code ? `Room ${V.code} · invite` : "";

  $("seatsBox").replaceChildren(...V.seats.map((s, i) => {
    if (i === V.you) return "";
    const [x, y] = POS[n][rel(i)];
    const state = s.dead ? "Out: leftover 2s" : s.place ? `Finished #${s.place}` : !s.inRound && V.running ? "Sitting out" : s.passed ? "Passed" : s.broke && !V.running ? "Not enough chips" : s.away ? "Away (auto)" : "";
    const d = el("div", { className: "seat" + (V.turn === i ? " turn" : "") + (s.passed || s.dead || (V.running && !s.inRound) ? " out" : "") },
      el("div", { className: "row13", role: "img", "aria-label": `${s.count} cards` }, ...Array.from({ length: s.count }, () => el("i", {}))),
      CHIPS.stacks(s.chips),
      el("div", { className: "tag" }, state || (s.bet !== V.ante && (s.kind === "remote" || s.inRound) ? `Bet ${s.bet}` : "")));
    d.dataset.i = i; d.title = s.name; d.setAttribute("aria-label", s.name); d.style.left = `clamp(58px, ${x}%, 100% - 58px)`; d.style.top = y + "%";
    return d;
  }).filter(Boolean));

  $("pot").replaceChildren(CHIPS.stacks(V.pot), el("span", { className: "potLabel" }, `Pot ${V.pot}`));
  $("pile").replaceChildren(...(V.table ? V.table.cards.map(c => {
    const node = cardEl(c);
    node.style.rotate = (c * 7 % 9 - 4) + "deg";        // lands a little askew, the same way on every screen
    return node;
  }) : []));

  $("myInfo").className = V.turn === V.you && V.you >= 0 ? "turn" : "";
  $("myInfo").replaceChildren(...(me ? [
    CHIPS.stacks(me.chips),
    el("span", { className: "nm" }, me.dealer ? el("span", { className: "dealer" }, "D") : null, me.name, el("span", { className: "bal" }, ` ${me.chips}`), badge(me.debt)),
    el("span", { className: "tag" }, me.dead ? "Out: leftover 2s" : me.place ? `Finished #${me.place}` : me.passed ? "Passed" : me.inRound ? `Bet ${me.bet}` : "")
  ] : [el("span", {}, "You'll join at the next round")]));

  let status = "";
  if (V.dealing) status = V.shed.length ? "Dealing and shedding 3s…" : "Dealing…";
  else if (V.running) {
    const who = V.turn === V.you ? "Your turn" : `${V.seats[V.turn].name}'s turn`;
    status = who + (V.table ? ` · beat ${V.seats[V.by].name}'s ${TL.describe(V.table)}` : " · new trick");
    if (!V.table && V.fresh && V.shed[0]?.seat === V.turn) status = `${who} · lowest 3 leads`;
    if (isMyTurn() && V.table && !canBeat()) status = "No card can beat this. Press Pass.";
  } else if (!V.canDeal) status = `Not enough players can cover their bets. ${H ? "Add or lend chips in the Bank, or bet less." : "Waiting for the banker."}`;
  else if (me?.broke) status = "You can't cover your bet. Pick a smaller one. " + (H ? "Use the Bank to add or lend chips." : "Ask the banker.");
  else if (!H) status = "Choose your bet, then wait for the deal";
  $("status").textContent = status;
  $("peekNote").hidden = !V.peek && !V.hacked;
  $("peekNote").textContent = V.hacked ? "The host added cards this round (debug)" : "The host is peeking at cards (debug)";
  $("me").classList.toggle("myTurn", isMyTurn());
  $("dealBox").hidden = V.running || V.you < 0;
  $("deal").hidden = !H;
  $("deal").textContent = `Deal · you bet ${V.ante.toLocaleString()}`; $("deal").disabled = !V.canDeal;
  for (const b of $("antes").children) b.setAttribute("aria-pressed", String(Number(b.value) === V.ante));

  renderHand();
  renderButtons();
}

function renderHand() {
  const cards = sortHand(V.hand), key = cards.join() + "|" + innerWidth;
  const box = $("hand");
  if (key !== handKey || box.children.length !== cards.length) {
    handKey = key;
    box.replaceChildren(...cards.map(cardEl));
    const probe = box.firstChild?.offsetWidth || 60;
    const overlap = cards.length > 1 ? Math.min(-8, (Math.min(innerWidth - 76, 860) - probe) / (cards.length - 1) - probe) : 0;
    box.style.setProperty("--ov", overlap + "px");
    [...box.children].forEach((node, i) => {
      const t = i - (cards.length - 1) / 2;
      const curve = innerHeight < 500 ? .3 : .62;
      node.style.transform = `translateY(${t * t * curve - 6}px) rotate(${t * 2.3}deg)`;
    });
  }
  for (const node of box.children) node.classList.toggle("sel", selected.has(Number(node.dataset.c)));
  box.style.visibility = "visible";
}

const isMyTurn = () => !!V && V.running && !V.dealing && V.turn === V.you && !!V.round;
const canBeat = () => TL.allMoves(V.hand).some(m => !TL.check(V.round, V.you, m));

/* Suggests a play using only what this player can see: their own cards and how many the others hold. */
function hint() {
  if (!isMyTurn()) return;
  const hands = V.seats.map((s, i) => i === V.you ? [...V.hand] : Array(s.count).fill(-1));
  const r = { ...V.round, hands, passed: V.seats.map(s => s.passed) };
  const move = TL.botMove(r, V.you);
  selected.clear();
  if (move) { move.forEach(c => selected.add(c)); FX.sound("select"); }
  else FX.float("Hint: pass", centerOf($("hand")), "bubble");
  renderHand(); renderButtons();
}

function renderButtons() {
  const myTurn = isMyTurn();
  let why = "Wait for your turn";
  if (myTurn) why = TL.check(V.round, V.you, [...selected]);
  $("play").disabled = !!why;
  $("pass").disabled = !myTurn || !V.table;
  $("hint").disabled = !myTurn;
  $("pass").classList.toggle("urge", myTurn && !!V.table && !canBeat());
  $("clearSel").disabled = !selected.size;
  $("sort").textContent = `Sort Hand (${sortMode === "manual" ? "yours" : sortMode})`;
  $("play").title = why;
  const fatal = !why && TL.onlyTwos(V.hand.filter(c => !selected.has(c)));
  $("tip").textContent = why || (fatal ? "Careful: this leaves only 2s, so you're out" : "Drag to the table to play");
  $("tip").classList.toggle("good", !why && !fatal);
  $("tip").hidden = !selected.size || !V.running;
}

/* ---------- round summary ---------- */
function openSummary() {
  if (bankOpen) return;
  const d = $("summary"), places = ["1st", "2nd", "3rd", "4th"];
  const rows = V.summary.rows.map((r, i) => el("tr", { className: i === 0 ? "winner" : "" },
    el("td", {}, r.dead ? "Out (2s)" : i === V.summary.rows.length - 1 ? "Loser" : places[i]),
    el("td", {}, r.name), el("td", {}, String(r.bet)), el("td", {}, `${r.net >= 0 ? "+" : ""}${r.net}${r.won ? ` (won ${r.won})` : ""}`),
    el("td", {}, String(r.chips)),
    el("td", {}, r.debt ? `${r.debt}` : "–", r.repaid ? ` (repaid ${r.repaid})` : ""),
    el("td", {}, `${r.wins}/${r.games}`)));
  const next = el("button", { className: "primary" }, H ? "Play Next Round" : "Waiting for host…");
  next.disabled = !H || !V.canDeal;
  next.onclick = () => { d.close(); startRound(); };
  const close = el("button", {}, "Close"); close.onclick = () => d.close();
  d.replaceChildren(el("h2", {}, `Round ${V.summary.no}`),
    el("table", {}, el("tr", {}, ...["Place", "Player", "Bet", "Chips ±", "Balance", "Debt", "Wins"].map(t => el("th", {}, t))), ...rows),
    el("div", { className: "row" }, next, close));
  if (!d.open) d.showModal();
}

/* =================== BANK (host only, PIN locked) =================== */
let bankOpen = false, tries = 0, lockedUntil = 0;
const DEBUG_PIN_HASH = "6a1d156899f9d5307e32ad8031ada0d4c2872263f26e92959a64b645b3f072b8";
async function pinHash(pin) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("tienlen-bank"), iterations: 200000 }, key, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, "0")).join("");
}
window.makePinHash = pinHash;

/* A number pad, so nobody has to type the PIN. A keyboard works too. */
function pinPad(title, expected, onOk) {
  const d = $("bank");
  let pin = "";
  const dots = el("div", { className: "dots" }), msg = el("p", { className: "padMsg", role: "status" });
  const draw = () => { dots.textContent = pin ? "●".repeat(pin.length) : "Enter PIN"; };
  const press = k => { if (k === "del") pin = pin.slice(0, -1); else if (pin.length < 12) pin += k; msg.textContent = ""; draw(); };
  async function submit() {
    if (!pin) return;
    if (Date.now() < lockedUntil) return void (msg.textContent = "Too many tries. Wait 30 seconds.");
    if (!crypto.subtle) return void (msg.textContent = "This browser can't check the PIN here. Open the https:// address.");
    const entered = pin; pin = ""; msg.textContent = "Checking…";
    if (await pinHash(entered) === expected) { tries = 0; onOk(); }
    else { msg.textContent = "Wrong PIN."; draw(); if (++tries >= 5) { tries = 0; lockedUntil = Date.now() + 30000; } }
  }
  const key = (label, fn, cls = "") => el("button", { type: "button", className: cls, onclick: () => { FX.sound("select"); fn(); } }, label);
  const pad = el("div", { className: "pad", tabIndex: -1 }, ...["1","2","3","4","5","6","7","8","9"].map(k => key(k, () => press(k))),
    key("Delete", () => press("del"), "small"), key("0", () => press("0")), key("OK", submit, "primary"));
  d.replaceChildren(el("h2", {}, title), dots, pad, msg, key("Cancel", () => d.close(), "wide"));
  d.onkeydown = e => {
    if (!d.querySelector(".pad")) return;
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === "Backspace") press("del");
    else if (e.key === "Enter") { e.preventDefault(); submit(); }
  };
  d.classList.add("padBox");
  draw(); d.showModal(); pad.focus();
}
function askPin() {
  if (H) pinPad("Banker PIN", CFG.pinHash, () => { bankOpen = true; $("bank").classList.remove("padBox"); renderBank(); });
}

/* ---------- debug peek (host only; everyone is told while it is on) ---------- */
let peeking = false;
function askDebugPin() {
  if (H) pinPad("Debug PIN", CFG.debugPinHash || DEBUG_PIN_HASH, () => { $("bank").close(); peeking = true; broadcast(); });
}
function renderPeek() {
  const box = $("peek");
  box.hidden = !(H && peeking);
  if (box.hidden) return;
  const r = H.round, row = (title, cards) => el("div", { className: "peekRow" }, el("b", {}, `${title} (${cards.length})`), el("div", { className: "mini" }, ...cards.map(cardEl)));
  const close = el("button", { onclick: () => { peeking = false; broadcast(); } }, "Close peek");
  box.replaceChildren(el("div", { className: "peekHead" }, el("b", {}, "Debug tools"), close),
    ...(r && running() ? [addCards(r)] : []),
    ...(r ? [...H.seats.map((_, i) => i && r.playing[i] ? row(acc(i).name, r.hands[i]) : "").filter(Boolean), row("Used pile", r.used)] : [el("p", {}, "Deal a round to see cards.")]));
}
/* Tap any card to put it in your own hand. */
let addOpen = false;
function addCards(r) {
  const toggle = el("button", { onclick: () => { addOpen = !addOpen; renderPeek(); } }, addOpen ? "Hide cards" : "Add cards to my hand");
  const msg = el("span", { className: "tag", role: "status" });
  if (!addOpen) return el("div", { className: "row" }, toggle);
  const grid = el("div", { className: "mini pick" }, ...[0, 1, 2, 3].flatMap(s => Array.from({ length: 13 }, (_, k) => k * 4 + s)).map(c => {
    const node = cardEl(c);
    if (r.hands[0].includes(c)) node.classList.add("mine");
    node.onclick = () => {
      const why = TL.give(H.round, 0, c);
      if (why) return void (msg.textContent = why);
      FX.sound("play"); broadcast();
    };
    return node;
  }));
  return el("div", {}, el("div", { className: "row" }, toggle, msg), grid);
}
let bankTaps = 0, bankTimer = 0;
/* One tap opens the bank; three quick taps ask for the debug PIN. */
function tapBank() {
  clearTimeout(bankTimer);
  if (++bankTaps >= 3) { bankTaps = 0; return askDebugPin(); }
  bankTimer = setTimeout(() => { bankTaps = 0; askPin(); }, 400);
}

function bankChange(fn) { fn(); save(); broadcast(); }

function renderBank() {
  const d = $("bank");
  // don't rebuild while the banker is typing
  if (d.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
  const seated = new Set(H.seats.map(s => s.id));
  const accounts = Object.entries(H.bank.accounts).sort(([a], [b]) => seated.has(b) - seated.has(a));

  const cards = accounts.map(([id, a]) => {
    const input = el("input", { type: "number", min: "0", step: "1", placeholder: "Amount" });
    const msg = el("span", { className: "tag" });
    const button = (label, fn, needsAmount = true) => el("button", { onclick: () => {
      const x = amount(input.value);
      if (needsAmount && (x === null || input.value === "")) return void (msg.textContent = "Enter an amount first.");
      document.activeElement.blur();
      bankChange(() => fn(x));
    } }, label);
    const quick = el("div", { className: "quick" }, ...[10, 50, 100, 500, 1000].map(v => el("button", { type: "button", onclick: () => { input.value = v; } }, CHIPS.chip(v))));
    return el("div", { className: "acct" },
      el("div", {}, el("b", {}, a.name), seated.has(id) ? "" : " (not seated)", ` · ● ${a.chips} · owes ${a.debt}`),
      quick,
      el("div", { className: "row" }, input,
        button("Add chips", x => { a.chips += x; note(`Added ${x} to ${a.name}`); }),
        button("Lend", x => { a.chips += x; a.debt += x; note(`Lent ${x} to ${a.name} (owes ${a.debt})`); }),
        button("Repay", x => { const p = Math.min(x, a.chips, a.debt); a.chips -= p; a.debt -= p; note(`${a.name} repaid ${p} (owes ${a.debt})`); }),
        button("Set balance", x => { a.chips = x; note(`Set ${a.name}'s balance to ${x}`); }),
        button("Set debt", x => { a.debt = x; note(`Set ${a.name}'s debt to ${x}`); }),
        button("Clear debt", () => { a.debt = 0; note(`Cleared ${a.name}'s debt`); }, false), msg));
  });

  const debtors = accounts.filter(([, a]) => a.debt > 0);
  const ledger = debtors.length
    ? el("table", {}, el("tr", {}, el("th", {}, "Player"), el("th", {}, "Owes")), ...debtors.map(([, a]) => el("tr", {}, el("td", {}, a.name), el("td", {}, String(a.debt)))),
        el("tr", {}, el("th", {}, "Total"), el("th", {}, String(debtors.reduce((t, [, a]) => t + a.debt, 0)))))
    : el("p", { className: "tag" }, "Nobody owes anything.");

  const auto = el("input", { type: "checkbox", checked: H.bank.autoRepay, onchange: e => { e.target.blur(); bankChange(() => { H.bank.autoRepay = e.target.checked; }); } });
  const file = el("input", { type: "file", accept: "application/json", hidden: true, onchange: async e => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const clean = {};
      for (const [id, a] of Object.entries(data.accounts)) {
        const chips = amount(a.chips), debt = amount(a.debt);
        if (!/^(host|bot[1-3]|g:[a-z0-9]{8,40})$/.test(id) || chips === null || debt === null) throw new Error();
        clean[id] = { name: cleanName(a.name), chips, debt };
      }
      if (running()) return alert("Wait until the round ends before importing.");
      for (const s of H.seats) clean[s.id] ||= H.bank.accounts[s.id];
      bankChange(() => { H.bank.accounts = clean; H.bank.autoRepay = !!data.autoRepay; note("Imported a backup"); });
    } catch { alert("That file isn't a valid backup."); }
  } });
  const exportBtn = el("button", { onclick: () => {
    const blob = new Blob([JSON.stringify({ accounts: H.bank.accounts, autoRepay: H.bank.autoRepay }, null, 2)], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: "tienlen-chips.json" });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } }, "Export backup");

  const scroll = d.scrollTop;
  d.replaceChildren(el("h2", {}, "Bank control panel"), ...cards,
    el("h3", {}, "Debt ledger"), ledger,
    el("label", { className: "row" }, auto, " Repay debts automatically from winnings"),
    el("h3", {}, "History"), el("div", { className: "log" }, ...H.bank.log.map(t => el("div", {}, t))),
    el("div", { className: "row" }, exportBtn, el("button", { onclick: () => file.click() }, "Import backup"), file,
      el("button", { className: "primary", onclick: () => d.close() }, "Lock and close")));
  if (!d.open) d.showModal();
  d.scrollTop = scroll;
}

/* =================== CONTROLS =================== */
$("name").value = read("tienlen.name", "");
const savedSeats = String(read("tienlen.seats", 4));
if (["2", "3", "4"].includes(savedSeats)) $("seats").value = savedSeats;
$("seats").onchange = () => write("tienlen.seats", Number($("seats").value));
$("solo").onclick = () => { if (guest) return; createHost(myName(), Number($("seats").value)); enterGame(); broadcast(); };
$("host").onclick = openRoom;
$("join").onclick = joinRoom;
$("code").onkeydown = e => { if (e.key === "Enter") joinRoom(); };
$("leaveBtn").onclick = () => leave();
$("bankBtn").onclick = tapBank;
$("hint").onclick = hint;
const soundLabel = () => { $("soundBtn").textContent = `Sound: ${FX.muted ? "off" : "on"}`; $("musicBtn").textContent = `Music: ${FX.music ? "on" : "off"}`; };
$("musicBtn").onclick = () => { FX.toggleMusic(); soundLabel(); };
/* ---------- add to home screen ---------- */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
let installPrompt = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; $("installBtn").hidden = false; });
$("installBtn").onclick = async () => { $("installBtn").hidden = true; await installPrompt?.prompt(); installPrompt = null; };
if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !navigator.standalone) $("iosHint").hidden = false;
$("soundBtn").onclick = () => { FX.toggle(); soundLabel(); };
soundLabel();
addEventListener("keydown", e => {
  if (!V || $("game").hidden || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if ($("summary").open || $("bank").open || e.target.matches("input,select,textarea")) return;
  if (e.key === "Enter" && e.target.matches("button:focus-visible")) return;   // Tab + Enter still presses that button
  const id = { enter: "play", p: "pass", h: "hint", escape: "clearSel" }[e.key.toLowerCase()];
  if (!id) return;
  e.preventDefault();
  if (!$(id).disabled) $(id).click();
});
$("bank").addEventListener("close", () => { bankOpen = false; $("bank").classList.remove("padBox"); $("bank").replaceChildren(); });
function setAnte(v) {
  if (!V || V.running || !(v > 0)) return;
  write("tienlen.ante", amount(v));
  if (H) { H.ante = amount(v); broadcast(); }
  else if (guest) send(guest.conn, { t: "bet", amount: amount(v) });
}
/* Any ante at all, typed on a number pad. */
function antePad() {
  const d = $("bank");
  let digits = "";
  const shown = el("div", { className: "dots" });
  const draw = () => { shown.textContent = digits ? Number(digits).toLocaleString() : "Any amount"; };
  const press = k => { if (k === "del") digits = digits.slice(0, -1); else if (digits.length < 15 && (digits || k !== "0")) digits += k; draw(); };
  const ok = () => { if (digits) { d.close(); setAnte(Number(digits)); } };
  const key = (label, fn, cls = "") => el("button", { type: "button", className: cls, onclick: () => { FX.sound("select"); fn(); } }, label);
  const pad = el("div", { className: "pad", tabIndex: -1 }, ...["1","2","3","4","5","6","7","8","9"].map(k => key(k, () => press(k))),
    key("Delete", () => press("del"), "small"), key("0", () => press("0")), key("OK", ok, "primary"));
  d.replaceChildren(el("h2", {}, "Your bet"), shown, pad, key("Cancel", () => d.close(), "wide"));
  d.onkeydown = e => {
    if (!d.querySelector(".pad")) return;
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === "Backspace") press("del");
    else if (e.key === "Enter") { e.preventDefault(); ok(); }
  };
  d.classList.add("padBox");
  draw(); d.showModal(); pad.focus();
}
const chipButton = v => el("button", { type: "button", value: v, title: `Bet ${v}`, onclick: () => { FX.sound("select"); setAnte(v); } }, CHIPS.chip(v));
$("antes").replaceChildren(...[...new Set([...CFG.antes, 500, 1000])].map(chipButton),
  el("button", { type: "button", id: "anteOther", className: "other", onclick: antePad }, "Other"));
$("deal").onclick = startRound;
/* Drag the selected cards onto the table to play them. A tap still selects. */
let drag = null, dragged = false;
const overHand = e => { const b = $("hand").getBoundingClientRect(); return e.clientY >= b.top - 30 && e.clientY <= b.bottom + 40; };
const movingCards = () => new Set(drag.wasSel ? selected : [drag.c]);
/* Where dragged cards would land if let go at this x position. */
function dropSlot(x) {
  const moving = movingCards(), rest = [...$("hand").children].filter(n => !moving.has(Number(n.dataset.c)));
  const i = rest.filter(n => { const b = n.getBoundingClientRect(); return b.left + 14 < x; }).length;
  return { moving, rest, i };
}
function reorder(x) {
  const order = sortHand(V.hand), { moving, rest, i } = dropSlot(x);
  const ids = rest.map(n => Number(n.dataset.c));
  ids.splice(i, 0, ...order.filter(c => moving.has(c)));
  custom = ids; sortMode = "manual";
  if (!drag.wasSel) selected.delete(drag.c);
}
const overTable = e => { const b = $("table").getBoundingClientRect(); return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom; };
function endDrag() {
  drag?.ghost?.remove(); drag = null;
  $("table").classList.remove("drop", "good", "over");
  for (const n of $("hand").children) n.classList.remove("lifted", "gapBefore", "gapAfter");
}
$("hand").addEventListener("pointerdown", e => {
  dragged = false;
  const node = e.target.closest(".card");
  if (node && V && e.button === 0 && !drag) drag = { id: e.pointerId, c: Number(node.dataset.c), x: e.clientX, y: e.clientY, ghost: null, wasSel: selected.has(Number(node.dataset.c)) };
});
addEventListener("pointermove", e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 10) return;
    selected.add(drag.c); dragged = true;
    drag.ghost = el("div", { className: "ghost-cards" }, ...sortHand([...selected]).map(cardEl));
    $("fx").append(drag.ghost);
    renderHand(); renderButtons(); FX.sound("select");
  }
  for (const n of $("hand").children) n.classList.toggle("lifted", selected.has(Number(n.dataset.c)));
  drag.tilt = Math.max(-18, Math.min(18, (drag.tilt || 0) * .7 + (e.clientX - (drag.lastX ?? e.clientX)) * .9));
  drag.lastX = e.clientX;
  drag.ghost.style.transform = `translate(${e.clientX}px,${e.clientY}px) rotate(${drag.tilt}deg)`;
  $("table").classList.add("drop");
  $("table").classList.toggle("over", overTable(e));
  $("table").classList.toggle("good", isMyTurn() && !TL.check(V.round, V.you, [...selected]));
  for (const n of $("hand").children) n.classList.remove("gapBefore", "gapAfter");
  if (overHand(e)) {
    const { rest, i } = dropSlot(e.clientX);
    if (rest[i]) rest[i].classList.add("gapBefore"); else rest.at(-1)?.classList.add("gapAfter");
  }
});
addEventListener("pointerup", e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dropped = drag.ghost && overTable(e);
  setTimeout(() => { dragged = false; });
  if (drag.ghost && !dropped && overHand(e)) { reorder(e.clientX); endDrag(); renderHand(); renderButtons(); return; }
  endDrag();
  if (!dropped) return;
  const why = isMyTurn() ? TL.check(V.round, V.you, [...selected]) : "Wait for your turn";
  if (why) FX.float(why, { x: Math.min(Math.max(e.clientX, 150), innerWidth - 150), y: e.clientY }, "bubble");
  else myMove({ t: "play", cards: [...selected] });
});
addEventListener("pointercancel", endDrag);
$("hand").onclick = e => {
  if (dragged) { dragged = false; return; }
  const node = e.target.closest(".card"); if (!node || !V) return;
  const c = Number(node.dataset.c);
  selected.has(c) ? selected.delete(c) : selected.add(c);
  FX.sound("select");
  renderHand(); renderButtons();
};
$("sort").onclick = () => { sortMode = sortMode === "rank" ? "suit" : "rank"; if (V) { renderHand(); renderButtons(); } };
$("clearSel").onclick = () => { selected.clear(); renderHand(); renderButtons(); };
const myMove = msg => { if (H) act(0, msg); else if (guest) send(guest.conn, msg); };
$("play").onclick = () => { myMove({ t: "play", cards: [...selected] }); };
$("pass").onclick = () => { selected.clear(); myMove({ t: "pass" }); };
$("roomTag").onclick = async () => {
  const link = location.href.split("#")[0] + "#" + V.code;
  try { await navigator.clipboard.writeText(link); $("roomTag").textContent = "Invite link copied"; }
  catch { prompt("Copy this invite link:", link); }
};
addEventListener("resize", () => { if (V) render(); });
addEventListener("pagehide", () => { H?.peer?.destroy(); guest?.conn?.close(); });
addEventListener("beforeunload", e => { if (H && running()) e.preventDefault(); });
const invite = location.hash.slice(1).toUpperCase();
if (/^[A-Z0-9]{6}$/.test(invite)) { $("code").value = invite; lobbyMsg("Enter your name, then press Join."); }
})();
