# WallSync

Android wallpaper app (React Native + native Kotlin `WallpaperManager` bridge).
Discover/search wallpapers from the WallSync backend, preview with pinch-zoom
and pan, apply the framed crop to home/lock/both screens, and save favourites
and collections on-device.

- **Download to gallery:** Details → Download saves to `Pictures/WallSync`
  via MediaStore (`IS_PENDING`, zero runtime permissions on Android 10+;
  Android 9 and below request `WRITE_EXTERNAL_STORAGE`, declared
  `maxSdkVersion=28`, because `minSdkVersion` is 24). Unedited saves keep
  the original bytes untouched.
- **Customization studio:** Details → Customize — dim/vignette (0–85%),
  contrast (50–150%) and blur sliders with live preview, framing via the
  existing pinch/pan crop. Edits are non-destructive: Apply renders them
  natively (downsampled decode, colour matrix, downscale/upscale blur
  approximation, radial-gradient vignette); Download with edits saves the
  same framed, edited render as a new JPEG instead of the original.
- **Auto-rotation:** Settings → Auto-Rotation (also surfaced on Discover).
  WorkManager periodic work (1/6/12/24h, home/lock/both) from favourites, a
  collection, or a live category fetched from the API base URL in
  `src/config/api.js`, with offline snapshot URLs as fallback, optional
  Wi-Fi-only/charging constraints, and Rotate Now. WorkManager survives
  reboot, so no `RECEIVE_BOOT_COMPLETED` permission is declared.

> **Release API URL:** defaults to the production backend set in
> `android/gradle.properties` (`https://wallsync-api.shoaibkhan.workers.dev`);
> override per build with `-PWALLSYNC_API_BASE_URL=https://<backend>`. Gradle writes it to
> `src/config/api.generated.js` before bundling and **fails the release
> build** when it is missing, non-https or still the placeholder, so a
> release cannot ship pointing at `https://YOUR-WALLSYNC-API.example.com`.
> Development builds use the local backend on port 8787
> (`adb reverse tcp:8787 tcp:8787` for a physical device).

## Develop

```sh
npm install
npm start          # Metro
npm run android    # build + run on device/emulator
npm test           # Jest
npm run lint
```

Backend: https://github.com/shoaibkhan188626/wallsync_backend — run it locally
on port 8787 for development builds.

## Release signing

Release builds minify/shrink. Signing uses gradle properties (put them in
`~/.gradle/gradle.properties`, never commit a keystore or passwords):

```properties
WALLSYNC_UPLOAD_STORE_FILE=/path/to/upload.keystore
WALLSYNC_UPLOAD_STORE_PASSWORD=...
WALLSYNC_UPLOAD_KEY_ALIAS=...
WALLSYNC_UPLOAD_KEY_PASSWORD=...
```

Without those properties the release build falls back to debug signing for
local testing only — do not upload a debug-signed build to a store.

## Notes

- Favourites/collections/snapshots persist in AsyncStorage on-device.
- Offline sample catalog is shown only when the live API is unreachable and is
  labelled as mock/unverified.
- Download tracking is intentionally not wired (reserved backend P0 point 1:
  SSRF host check / Unsplash decision). `trackProviderDownload` is a no-op
  stub and must not send `downloadUrl` to the backend until that is decided.

## Home-screen widget

Add the WallSync widget from your launcher widget picker (resizable, 2x1 and up). Tapping Rotate changes the wallpaper immediately using your auto-rotation source and target (favourites, collection, or live category; home, lock, or both), ignoring Wi-Fi/charging constraints like Rotate Now. The widget shows source, target, and next scheduled rotation when available. The arrow opens the app. If auto-rotation is not set up yet, tapping opens WallSync so you can configure it in Settings.
