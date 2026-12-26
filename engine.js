/* Tien Len rules and bot logic. No page code here, so it can be tested on its own. */
(function (root) {
  "use strict";
  // A card is a number 0..51 = rank * 4 + suit, so a bigger number is a stronger card.
  const RANKS = ["3","4","5","6","7","8","9","10","J","Q","K","A","2"];
  const SUITS = ["♠","♣","♦","♥"];
  const TWO = 12;
  const rank = c => c >> 2, suit = c => c & 3;
  const label = c => RANKS[rank(c)] + SUITS[suit(c)];
  const asc = (a, b) => a - b;

  function classify(cards) {
    if (!cards.length) return null;
    const s = [...cards].sort(asc), n = s.length, r = s.map(rank), high = s[n - 1];
    const make = type => ({ type, len: n, high, cards: s });
    if (r.every(x => x === r[0])) return n <= 4 ? make(["single","pair","triple","quad"][n - 1]) : null;
    if (r[n - 1] === TWO) return null;                       // no 2s in runs
    if (n >= 3 && r.every((x, i) => i === 0 || x === r[i - 1] + 1)) return make("straight");
    if (n >= 6 && n % 2 === 0 && r.every((x, i) => x === r[0] + (i >> 1))) return make("doubleseq");
    return null;
  }
  // A run of 6+ cards, or 3+ pairs in a row, chops a single 2.
  const chops = (a, b) => b.type === "single" && rank(b.high) === TWO && (a.type === "straight" || a.type === "doubleseq") && a.len >= 6;
  const beats = (a, b) => chops(a, b) || (a.type === b.type && a.len === b.len && a.high > b.high);
  const NAMES = { single:"single card", pair:"pair", triple:"triple", quad:"four of a kind", straight:"sequence", doubleseq:"double sequence" };
  const describe = c => (c.type === "straight" || c.type === "doubleseq") ? `${c.len}-card ${NAMES[c.type]}` : NAMES[c.type];

  /* ---------- round ---------- */
  function shuffle(rand) {
    const d = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
  }
  const nextFrom = (seat, n, ok) => { for (let k = 1; k <= n; k++) { const s = (seat + k) % n; if (ok(s)) return s; } return -1; };

  /* playing: array (one per seat) of true/false. lastLoser: seat or null for the first game. */
  function newRound(playing, lastLoser, rand = Math.random) {
    const n = playing.length, deck = shuffle(rand);
    const hands = playing.map(p => p ? deck.splice(0, 13).sort(asc) : []);
    const seats = playing.map((p, i) => p ? i : -1).filter(i => i >= 0);
    // Every 3 is shed before play starts. The lower your 3, the earlier you go.
    const shed = [];
    for (const s of seats) {
      const threes = hands[s].filter(c => rank(c) === 0);
      if (threes.length) { shed.push({ seat: s, cards: threes }); hands[s] = hands[s].filter(c => rank(c) !== 0); }
    }
    shed.sort((a, b) => a.cards[0] - b.cards[0]);
    let dealer, turn;
    if (lastLoser == null) {
      dealer = seats[Math.floor(rand() * seats.length)];
      turn = seats.reduce((best, s) => hands[s][0] < hands[best][0] ? s : best, seats[0]);   // nobody was dealt a 3
    } else {
      dealer = lastLoser;
      turn = nextFrom(dealer, n, s => playing[s]);
    }
    if (shed.length) turn = shed[0].seat;
    return { n, playing: [...playing], hands, dealer, turn, shed, used: shed.flatMap(x => x.cards), dead: [], table: null, by: -1,
             passed: playing.map(() => false), finished: [], order: null };
  }

  const alive = (r, s) => r.playing[s] && !r.finished.includes(s) && !(r.dead || []).includes(s);
  const onlyTwos = hand => hand.length > 0 && hand.every(c => rank(c) === TWO);

  /* Returns "" when the play is allowed, otherwise the reason. */
  function check(r, seat, cards) {
    if (r.order) return "The round is over";
    if (r.turn !== seat) return "Wait for your turn";
    if (!cards.length) return "Select cards to play";
    const hand = r.hands[seat];
    if (new Set(cards).size !== cards.length || cards.some(c => !hand.includes(c))) return "Those cards are not in your hand";
    const combo = classify(cards);
    if (!combo) return "Not a valid combination";
    if (!r.table || chops(combo, r.table)) return "";
    if (combo.type !== r.table.type || combo.len !== r.table.len) return `You need a ${describe(r.table)}`;
    if (!beats(combo, r.table)) return `Not high enough to beat ${label(r.table.high)}`;
    return "";
  }

  // Moves the turn on; clears the table when nobody else can answer.
  function advance(r, from, events) {
    const next = nextFrom(from, r.n, s => alive(r, s) && !r.passed[s] && s !== r.by);
    if (next >= 0) { r.turn = next; return; }
    const winner = r.by;
    r.table = null; r.by = -1; r.passed = r.passed.map(() => false);
    r.turn = alive(r, winner) ? winner : nextFrom(winner, r.n, s => alive(r, s));
    events.push({ type: "clear", seat: winner });
  }

  function play(r, seat, cards) {
    const err = check(r, seat, cards);
    if (err) return { error: err };
    const combo = classify(cards), events = [{ type: "play", seat, cards: combo.cards, chop: !!r.table && chops(combo, r.table) }];
    r.hands[seat] = r.hands[seat].filter(c => !combo.cards.includes(c));
    r.table = combo; r.by = seat;
    r.used.push(...combo.cards);
    if (!r.hands[seat].length) {
      r.finished.push(seat); events.push({ type: "finish", seat, place: r.finished.length });
    } else if (onlyTwos(r.hands[seat])) {          // "leftover 2s": out at once
      r.dead.push(seat); events.push({ type: "dead", seat });
    }
    const left = r.hands.map((_, s) => s).filter(s => alive(r, s));
    // whoever dies first finishes lowest
    if (left.length <= 1) { r.order = [...r.finished, ...left, ...[...r.dead].reverse()]; r.turn = -1; return { events }; }
    advance(r, seat, events);
    return { events };
  }

  function pass(r, seat) {
    if (r.order) return { error: "The round is over" };
    if (r.turn !== seat) return { error: "Wait for your turn" };
    if (!r.table) return { error: "You start this trick, so you must play" };
    r.passed[seat] = true;
    const events = [{ type: "pass", seat }];
    advance(r, seat, events);
    return { events };
  }

  /* 2 players: winner takes all. 3 or 4: second place gets secondShare. */
  /* Debug tool: move any card into a seat's hand, taking it from wherever it is. Returns "" or why not. */
  function give(r, seat, card) {
    if (r.order) return "Deal a round first";
    if (!alive(r, seat)) return "You're already out of this round";
    if (r.hands[seat].includes(card)) return "You already have that card";
    const from = r.hands.findIndex(h => h.includes(card));
    if (from >= 0 && r.hands[from].length === 1) return "That is another player's last card";
    if (from >= 0) r.hands[from] = r.hands[from].filter(c => c !== card);
    r.used = r.used.filter(c => c !== card);
    r.hands[seat] = [...r.hands[seat], card].sort(asc);
    r.hacked = true;                       // everyone at the table is told
    return "";
  }

  function payouts(pot, order, secondShare, dead = []) {
    const out = order.map(() => 0);
    const second = order.length > 2 && !dead.includes(order[1]) ? Math.floor(pot * secondShare) : 0;
    out[0] = pot - second;
    if (second) out[1] = second;
    return out;
  }

  /* Different bets: you can only win from each player as much as you bet yourself.
     stakes is per seat; the result is per finishing place, like payouts(). */
  function sidePayouts(stakes, order, secondShare, dead = []) {
    const out = order.map(() => 0);
    let below = 0;
    for (const level of [...new Set(order.map(s => stakes[s]))].sort(asc)) {
      const inIt = order.filter(s => stakes[s] >= level);          // already in finishing order
      const pot = (level - below) * inIt.length;
      below = level;
      const share = inIt.length === 1 ? [pot] : payouts(pot, inIt, secondShare, dead);   // unmatched money goes back
      share.forEach((v, i) => { out[order.indexOf(inIt[i])] += v; });
    }
    return out;
  }

  /* ---------- bot ---------- */
  const byRank = hand => { const g = RANKS.map(() => []); for (const c of [...hand].sort(asc)) g[rank(c)].push(c); return g; };
  function pick(arr, k) {
    if (k === 0) return [[]];
    if (arr.length < k) return [];
    return [...pick(arr.slice(1), k - 1).map(x => [arr[0], ...x]), ...pick(arr.slice(1), k)];
  }

  function allMoves(hand) {
    const g = byRank(hand), out = [];
    for (const group of g) for (let k = 1; k <= group.length; k++) out.push(...pick(group, k));
    for (const [width, min] of [[1, 3], [2, 3]]) {
      for (let a = 0; a < TWO; a++) {
        const body = [];
        for (let b = a; b < TWO && g[b].length >= width; b++) {
          if (b - a + 1 >= min) for (const top of pick(g[b], width)) out.push([...body, ...top]);
          body.push(...g[b].slice(0, width));
        }
      }
    }
    return out;
  }

  // Rough count of how many turns a hand needs to empty; 3s and low singles make it worse.
  function turnsNeeded(hand) {
    let best = 99;
    for (const runsFirst of [true, false]) {
      const g = byRank(hand); let turns = 0;
      const takeRuns = () => {
        for (;;) {
          let bs = -1, bl = 0;
          for (let a = 0; a < TWO; a++) { let b = a; while (b < TWO && g[b].length) b++; if (b - a > bl) { bs = a; bl = b - a; } }
          if (bl < 3) return;
          for (let i = bs; i < bs + bl; i++) g[i].shift();
          turns++;
        }
      };
      const takeSets = () => { for (let i = 0; i < 13; i++) if (g[i].length > 1) { g[i] = []; turns++; } };
      if (runsFirst) { takeRuns(); takeSets(); } else { takeSets(); takeRuns(); }
      for (let i = 0; i < 13; i++) turns += g[i].length;
      best = Math.min(best, turns);
    }
    return best;
  }

  /* Returns the cards to play, or null to pass. Looks only at its own hand and opponents' card counts. */
  function botMove(r, seat) {
    const hand = r.hands[seat];
    let moves = allMoves(hand).filter(m => !check(r, seat, m));
    if (!moves.length) return null;
    const safe = moves.filter(m => !onlyTwos(hand.filter(c => !m.includes(c))));
    if (!safe.length && r.table) return null;       // pass rather than be left with only 2s
    if (safe.length) moves = safe;
    const out = moves.find(m => m.length === hand.length);
    if (out) return out;
    if (r.table) {                                  // chop a 2 whenever possible
      const chop = moves.find(m => chops(classify(m), r.table));
      if (chop) return chop;
    }
    const danger = Math.min(...r.hands.map((h, s) => s !== seat && alive(r, s) ? h.length : 99));
    let best = null, bestScore = Infinity, bestTurns = 0;
    for (const m of moves) {
      const rest = hand.filter(c => !m.includes(c)), t = turnsNeeded(rest);
      const cost = m.reduce((a, c) => a + (rank(c) === TWO ? 30 : rank(c)), 0) / m.length;
      let score = t * 20 + cost - m.length * 2;
      if (danger <= 2) score = t * 8 - Math.max(...m) - m.length * 6;     // block a player who is nearly out
      if (score < bestScore) { bestScore = score; best = m; bestTurns = t; }
    }
    if (r.table && danger > 3 && hand.length > 5) {
      const wrecks = bestTurns > turnsNeeded(hand);
      const spends = best.some(c => rank(c) === TWO);
      if (wrecks || spends) return null;
    }
    return best;
  }

  /* A stronger bot: imagines many ways the unseen cards could be dealt, plays each one out,
     and keeps the move that does best. It reads only its own hand, the cards already played
     and how many cards each opponent holds - never their actual cards. */
  function smartMove(r, seat, ms = 180, rand = Math.random, maxSamples = 400) {
    const hand = r.hands[seat];
    const legal = allMoves(hand).filter(m => !check(r, seat, m));
    if (!legal.length) return null;
    const usual = botMove(r, seat);
    const out = legal.find(m => m.length === hand.length);
    if (out) return out;
    const key = m => m ? [...m].sort(asc).join() : "pass";
    const ranked = legal.map(m => { const rest = hand.filter(c => !m.includes(c)); return { m, s: turnsNeeded(rest) * 20 + Math.max(...m) / 4 - m.length * 2 + (onlyTwos(rest) ? 999 : 0) }; })
      .sort((a, b) => a.s - b.s).slice(0, 6).map(x => x.m);
    const options = [usual, ...ranked, ...(r.table ? [null] : [])].filter((m, i, all) => all.findIndex(x => key(x) === key(m)) === i);
    if (options.length < 2) return usual;

    const seen = new Set([...hand, ...r.used]), unseen = [];
    for (let c = 4; c < 52; c++) if (!seen.has(c)) unseen.push(c);        // every 3 is already gone
    const others = r.hands.map((h, s) => s !== seat && alive(r, s) ? s : -1).filter(s => s >= 0);
    const score = options.map(() => 0), until = Date.now() + ms;
    let samples = 0;
    while (samples < maxSamples && (samples < 8 || Date.now() < until)) {
      for (let i = unseen.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [unseen[i], unseen[j]] = [unseen[j], unseen[i]]; }
      let at = 0;
      const deal = others.map(s => unseen.slice(at, at += r.hands[s].length).sort(asc));
      options.forEach((m, i) => {
        const x = { ...r, hands: r.hands.map(h => h.slice()), passed: r.passed.slice(), finished: r.finished.slice(), dead: r.dead.slice(), used: r.used.slice() };
        others.forEach((s, k) => { x.hands[s] = deal[k].slice(); });
        if (m) play(x, seat, m); else pass(x, seat);
        for (let step = 0; !x.order && alive(x, seat) && step < 300; step++) {
          const t = x.turn, move = botMove(x, t);
          if (move) play(x, t, move); else pass(x, t);
        }
        const place = x.finished.indexOf(seat);
        const final = place >= 0 ? place : x.order ? x.order.indexOf(seat) : x.n;
        score[i] += x.dead.includes(seat) ? -0.3 : final === 0 ? 1 : final === 1 && x.n > 2 ? 0.35 : 0;
      });
      samples++;
    }
    let best = 0;                               // option 0 is the simple bot's choice; it wins ties
    for (let i = 1; i < options.length; i++) if (score[i] > score[best] + samples * 0.02) best = i;
    return options[best];
  }

  const api = { give, smartMove, RANKS, SUITS, rank, suit, label, classify, beats, chops, onlyTwos, describe, newRound, check, play, pass, payouts, sidePayouts, botMove, turnsNeeded, allMoves, alive };
  if (typeof module !== "undefined") module.exports = api; else root.TL = api;
})(typeof window !== "undefined" ? window : globalThis);
