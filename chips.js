/* Casino chips drawn with CSS. A balance is shown as the chips that add up to it. */
window.CHIPS = (() => {
  const VALUES = [1000000, 100000, 10000, 5000, 1000, 500, 100, 50, 25, 10, 5, 1];
  const label = v => v >= 1e6 ? v / 1e6 + "M" : v >= 1000 ? v / 1000 + "K" : String(v);
  const kind = v => VALUES.find(d => v >= d) || 1;       // which colour a value gets
  function chip(value) {
    const e = document.createElement("span");
    e.className = "chip c" + kind(value); e.dataset.v = label(value);
    return e;
  }
  function split(amount) {
    const out = [];
    for (const v of VALUES) { const n = Math.floor(amount / v); if (n) out.push([v, n]); amount -= n * v; }
    return out;
  }
  /* Up to `max` piles, biggest value first; a pile is drawn at most 6 chips high. */
  function stacks(amount, max = 4) {
    const box = document.createElement("span");
    box.className = "stacks"; box.setAttribute("aria-hidden", "true");
    for (const [v, n] of split(amount).slice(0, max)) {
      const pile = document.createElement("span");
      pile.className = "stack";
      for (let i = 0; i < Math.min(n, 6); i++) pile.append(chip(v));
      box.append(pile);
    }
    return box;
  }
  return { VALUES, chip, split, stacks };
})();
