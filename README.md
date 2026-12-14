# WallSync

Android wallpaper app (React Native + native Kotlin `WallpaperManager` bridge).
Discover/search wallpapers from the WallSync backend, preview with pinch-zoom
and pan, apply the framed crop to home/lock/both screens, and save favourites
and collections on-device.

> **Release TODO:** set `PRODUCTION_API_BASE_URL` in `src/config/api.js` to the
> deployed backend URL before shipping. The committed value is a placeholder
> (`https://YOUR-WALLSYNC-API.example.com`), not a live service. Development
> builds use the local backend on port 8787 (`adb reverse tcp:8787 tcp:8787`
> for a physical device).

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
- Download tracking is not wired yet (pending backend work).
