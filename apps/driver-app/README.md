# Driver App (Android/iOS)

Supplies GPS updates, tracking session signals and driver-originated trip events (departure/arrival where configured).

src/tracking: collector (device GPS under OS permissions), buffer (bounded offline queue retaining original capture timestamps), uploader (authenticated submission with retry and dedupe), sync (reconciliation on reconnect). src/background holds background-location task config. Buffered re-sends must never be rendered as live positions.

Monorepo notes: root .npmrc sets node-linker=hoisted (required for Expo under pnpm) and metro.config.js watches the workspace root so packages/shared and packages/tracking-core resolve.
