# WallSync app icon

Combined concept chosen 2026-12-14: overlapping wallpaper cards forming a subtle W,
mountain line art with a violet ridge, crescent moon, pitch-black AMOLED background.

- Adaptive icon (API 26+): `mipmap-anydpi-v26/ic_launcher.xml` and
  `ic_launcher_round.xml`, vector foreground
  `drawable/ic_launcher_foreground.xml`, black background
  `@color/ic_launcher_background`, monochrome themed layer
  `drawable/ic_launcher_monochrome.xml` (Android 13+).
- Vector source: `docs/assets/wallsync-icon.svg`.
- Legacy launcher PNGs (API 24-25, `mipmap-*/ic_launcher*.png`) are binary and
  must be regenerated/copied locally when the artwork changes; the adaptive
  vector icon covers API 26 and above.
