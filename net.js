/* Online rooms without direct connections: messages travel through a public message
   server over a secure WebSocket, encrypted between the host and each player. */
(function () {
  "use strict";
  const enc = new TextEncoder(), dec = new TextDecoder();
  const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const rand = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALPHA[b % 31]).join("");
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const base = code => "tienlen-vn/v1/" + code;

  const newKeys = () => crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  const exportKey = async k => b64(await crypto.subtle.exportKey("raw", k));
  async function shared(priv, theirs) {
    const pub = await crypto.subtle.importKey("raw", unb64(theirs), { name: "ECDH", namedCurve: "P-256" }, false, []);
    return crypto.subtle.deriveKey({ name: "ECDH", public: pub }, priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  function connectRelay(url) {
    return new Promise((resolve, reject) => {
      const client = mqtt.connect(url, { clientId: "tl_" + rand(12), connectTimeout: 8000, reconnectPeriod: 3000, keepalive: 30 });
      const fail = setTimeout(() => { client.end(true); reject(new Error("unreachable")); }, 9000);
      client.once("connect", () => { clearTimeout(fail); resolve(client); });
      client.on("error", () => {});
    });
  }
  const subscribe = (client, topic) => new Promise((res, rej) => client.subscribe(topic, { qos: 1 }, e => e ? rej(e) : res()));
  const publish = (client, topic, obj) => client.publish(topic, JSON.stringify(obj), { qos: 1 });

  /* One encrypted link to the other side. */
  function link(client, topic, cid, key) {
    const on = {};
    let out = Promise.resolve(), inbox = Promise.resolve();
    const conn = {
      open: true,
      on(ev, fn) { on[ev] = fn; },
      send(obj) {
        out = out.then(async () => {
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const d = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj)));
          publish(client, topic, { c: cid, iv: b64(iv), d: b64(d) });
        }).catch(() => {});
        return out;
      },
      receive(m) {
        inbox = inbox.then(async () => {
          if (!conn.open) return;
          const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(m.iv) }, key, unb64(m.d));
          const obj = JSON.parse(dec.decode(plain));
          if (obj.t === "bye") { conn.open = false; on.close?.(); }
          else on.data?.(obj);
        }).catch(() => {});                       // ignore anything that isn't from our partner
      },
      close() {
        if (!conn.open) return Promise.resolve();
        const sent = conn.send({ t: "bye" });
        conn.open = false;
        return sent;
      }
    };
    return conn;
  }
  const parse = payload => { if (payload.length > 20000) return null; try { return JSON.parse(payload.toString()); } catch { return null; } };

  async function host(relays, onConnection) {
    for (let i = 0; i < relays.length; i++) {
      let client;
      try { client = await connectRelay(relays[i]); } catch { continue; }
      const code = ALPHA[i] + rand(5), links = new Map(), keys = await newKeys(), pub = await exportKey(keys.publicKey);
      await subscribe(client, base(code) + "/up");
      client.on("message", async (_, payload) => {
        const m = parse(payload);
        if (!m || typeof m.c !== "string" || !/^[A-Z0-9]{10}$/.test(m.c)) return;
        const down = base(code) + "/down/" + m.c;
        if (m.k) {
          if (!links.has(m.c)) {
            if (links.size > 30) return;
            links.set(m.c, null);
            try {
              const conn = link(client, down, m.c, await shared(keys.privateKey, m.k));
              links.set(m.c, conn); onConnection(conn);
            } catch { links.delete(m.c); return; }
          }
          publish(client, down, { k: pub });
        } else links.get(m.c)?.receive(m);
      });
      return { code, destroy() { Promise.all([...links.values()].map(c => c?.close())).then(() => client.end()); } };
    }
    throw new Error("unreachable");
  }

  async function join(relays, code) {
    const url = relays[ALPHA.indexOf(code[0])];
    if (!url) throw new Error("noroom");
    const client = await connectRelay(url);
    const cid = rand(10), keys = await newKeys(), pub = await exportKey(keys.publicKey);
    const up = base(code) + "/up";
    await subscribe(client, base(code) + "/down/" + cid);
    return new Promise((resolve, reject) => {
      let conn = null, asked = false, tries = 0;
      const hello = () => {
        if (++tries > 5) { clearInterval(timer); client.end(true); return reject(new Error("noroom")); }
        publish(client, up, { c: cid, k: pub });
      };
      const timer = setInterval(hello, 2000);
      client.on("message", async (_, payload) => {
        const m = parse(payload);
        if (!m) return;
        if (m.k && !asked) {
          asked = true;
          try { conn = link(client, up, cid, await shared(keys.privateKey, m.k)); } catch { asked = false; return; }
          clearInterval(timer);
          conn.destroy = () => conn.close().then(() => client.end());
          resolve(conn);
        } else if (m.d) conn?.receive(m);
      });
      hello();
    });
  }

  window.NET = { host, join };
})();
