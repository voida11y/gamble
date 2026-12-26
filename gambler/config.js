/* Settings you can edit. */
window.CONFIG = {
  // Scrambled form of the bank PIN. The starting PIN is 246810 - change it (see README).
  debugPinHash: "6a1d156899f9d5307e32ad8031ada0d4c2872263f26e92959a64b645b3f072b8",
  pinHash: "d6366f7b58a736c36868aa6214475a2b43269653c5fb86e1df1b88b46ad26c70",
  startingChips: 1000,
  antes: [10, 25, 50, 100],
  secondPlaceShare: 0.3,   // 3-4 players: second place gets 30%, first gets the rest

  // Free public message servers used for online rooms (tried in this order).
  relays: ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"]
};
