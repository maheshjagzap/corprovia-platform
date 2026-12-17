# packages/ui

Design tokens and status definitions only. Components are NOT shared between React web and React Native; each app builds its own components from these tokens.

src/tokens holds:
- colours and spacing/typography scale
- status definitions: Live, Delayed (update), Stale, Unavailable looks (colour + non-colour indicator + label text) so web and mobile render GPS freshness identically
