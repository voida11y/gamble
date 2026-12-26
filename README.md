# Card table (play chips only)

For entertainment only — imaginary chips have no real-world value.

## Put it on GitHub Pages
1. Create a repository (for example `tienlen`).
2. Upload **all files in this folder** to the top level of the repository.
3. In the repository: **Settings → Pages → Deploy from a branch → main / (root)**.
4. After a minute or two, open `https://YOUR-NAME.github.io/tienlen/`.

## Change the bank PIN (starting PIN: 246810)
1. Open your game page and press **F12** → **Console**.
2. Run `await makePinHash("your-new-pin")`.
3. Paste the result into `pinHash` in `config.js` and upload that file again.

Use a long PIN (8+ digits). Anyone can read `config.js`, and a short PIN can be cracked.

## Online rooms
- The person who creates the room is host and banker. Their page must stay open and in front.
- Friends open the invite link (tap the room code) or type the 6-character code.
- No VPN or relay setup is needed. Messages go through a free public message server
  (EMQX or HiveMQ) over a secure WebSocket, encrypted between the host and each player.
- These free servers carry no uptime guarantee, and a strict office firewall may block them.
  Solo play works without them. You can list other servers in `relays` in `config.js`.

## Chips and debts
Saved in the host's browser. Use **Bank → Export backup** now and then.

`mqtt.min.js` is MQTT.js (MIT licence, see `mqtt.LICENSE.txt`).

## Controls
Tap cards to select them, then drag them onto the table to play. Drag cards left or right in your hand to arrange them yourself.
Enter = Play, P = Pass, H = Hint, Esc = Clear selection. The **Sound** button turns sound on or off.

## House rules
- All 3s are shed automatically when a round starts. Whoever held the lowest 3 leads (3♠, then ♣, ♦, ♥).
- A run of 6 or more cards, or 3 or more pairs in a row, beats a single 2.
- **Leftover 2s:** if the only cards left in your hand are 2s, you are out at once, and get nothing.

## PINs
Both PINs are entered on a number pad, so use digits only.
- **Bank:** tap **Bank** once. Default 246810.
- **Debug peek:** tap **Bank** three times quickly. Default 135790. Shows other hands and the used pile to the host, and can add any card to the host's hand; in an online room every player sees a notice while it is on. Change it with `debugPinHash` in config.js, made the same way as `pinHash`.

## Bets
Each person chooses their own bet before the deal. You can only win from each player as much as you bet yourself; unmatched chips go back. Bots bet the same as the host.

## Extras
- **Music** and **Sound** have separate switches.
- Online rooms give each person 30 seconds a turn; after that they pass (or lead a card).
- The round summary counts wins since the table was opened.
- **Install:** open the game on your phone and choose "Add to Home Screen". Solo play then works offline.
