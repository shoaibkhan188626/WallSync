# WallSync 💚

I built WallSync because I wanted a wallpaper app that just does the job well. No ads. No account. No subscription waiting for you on the third screen. You open it, you find a wallpaper you like, you set it. That is the whole idea.

It pulls wallpapers from thirteen different sources, cleans them up, and shows them in a simple true black interface. The photos should be the loud part, not the app around them.

WallSync is free and it will stay free. I am not trying to make money from it. I made it for myself first, and if it makes your phone look a bit nicer, that is enough for me.

## What it does

- **Discover:** a masonry grid of wallpapers. Each card shows the name, category and where it came from, with an HD badge that shows the real resolution. Pull down to refresh and you get a fresh set.
- **Search:** searches every provider at once. There are tone filters, including a proper Dark and AMOLED shelf, and colour filters too.
- **Thirty categories:** Nature, Space, Gaming, Anime, Minimal, Islamic and plenty more. Full list is below.
- **Full screen view:** swipe left and right to move through the list you opened, swipe down to close, double tap to favourite. You can pinch to zoom and move the photo around so the crop sits exactly where you want it.
- **Similar wallpapers and photographer pages:** where the source gives us that information, you can tap through and see more from the same person.
- **Favourites and collections:** saved on your phone, with an offline vault so your saved wallpapers still work without internet.
- **Editor:** exposure, brightness, contrast, highlights, shadows, saturation, temperature, sharpness and more. It has a ruler slider in the middle, filters, crop, and you can press and hold to see the before and after.
- **Preview before you apply:** see how the wallpaper will actually look on your home and lock screen, clock included, before you commit to it.
- **Scroll or fixed:** choose whether the wallpaper moves as you swipe between home screen pages or stays still.
- **Auto rotation:** let the app change your wallpaper on a schedule. Pick a category, a provider, your favourites or a collection. There is a history too, so you can undo a change you did not like.
- **Download and share:** downloads go to `Pictures/WallSync` through MediaStore. You can share wallpapers in and out of the app, and the credit travels with them.
- **Immersive:** the status and navigation bars get out of the way. The wallpaper is the interface.
- **Widget and Quick Settings tile:** change your wallpaper without opening the app.

## Where the wallpapers come from

WallSync does not scrape websites or rehost other people's work. There is a small backend that talks to each provider's official API, checks every wallpaper before it reaches you, and sends the app one clean feed.

The checks are simple but strict. Portrait only. At least 720 by 1080. Blocked words removed. Licence checked. If a wallpaper does not pass, you never see it.

### Providers (13)

| Provider | What it brings |
| --- | --- |
| **Unsplash** | Really good photography. Served through Imgix, so the small previews in the grid load fast |
| **Pixabay** | A big catalogue of photos and illustrations. Strong for Abstract and art |
| **Wallhaven** | Gaming and Anime. SFW only, portrait filtered |
| **NexWall** | More Gaming and Anime, with proper pagination |
| **Alpha Coders** | Highest rated gaming and anime artwork |
| **Wallpapers.com** | A broad general catalogue for everyday categories |
| **NASA** | Space imagery from the public archive |
| **Smithsonian** | Museum collections from their Open Access programme |
| **Wikimedia Commons** | Freely licensed photos and illustrations |
| **Openverse** | Creative Commons work gathered from across the web |
| **Art Institute of Chicago** | Fine art from the museum's open collection |
| **iNaturalist** | Wildlife and nature, photographed by the community |
| **WallSync AI pack** | A small set of original generated wallpapers made for this app |

Some providers need an API key. Those keys live on the server as secrets. They never ship inside the app and they are not in either repo.

### Categories (30)

Nature, Architecture, Space, Automotive, Wildlife, Travel, Cinematic, Abstract, Gaming, Anime, Minimal, AMOLED, City, Ocean, Mountains, Flowers, Forest, Beach, Technology, Sports, Food, Art, Gradient, Neon, Retro, Music, Islamic, Winter, Autumn, Superhero.

I only keep a category if it can actually fill a first page with good wallpapers. A category that just repeats another one does not earn its place. That is why there is no separate Cars next to Automotive, and no Animals next to Wildlife.

## How it is built

There are two repos. This one is the app. The other, `wallsync_backend`, is the backend. They talk to each other over a small HTTP API.

```mermaid
flowchart TD
    subgraph Phone["Android phone"]
        UI["React Native interface<br/>Discover, Search, Details, Editor"]
        QC["TanStack Query cache<br/>saved to AsyncStorage"]
        FI["FastImage cache<br/>immutable image cache"]
        KT["Native Kotlin module<br/>WallpaperManager, crop, render"]
        WM["WorkManager<br/>scheduled rotation"]
        UI --> QC
        UI --> FI
        UI --> KT
        WM --> KT
    end

    subgraph Edge["Cloudflare"]
        WK["Worker (Hono)<br/>aggregation, quality gate, ranking"]
        KV["KV cache<br/>pages, cursors, tokens"]
        D1["D1 database<br/>curated records"]
        PX["Preview proxy<br/>edge cached thumbnails"]
        WK --> KV
        WK --> D1
        WK --> PX
    end

    subgraph Sources["Providers"]
        P1["Unsplash, Pixabay"]
        P2["Wallhaven, NexWall, Alpha Coders"]
        P3["NASA, Smithsonian, Art Institute"]
        P4["Wikimedia, Openverse, iNaturalist"]
        P5["Wallpapers.com, AI pack"]
    end

    QC -->|"GET /v1/discover, /v1/search"| WK
    FI -->|"small previews"| PX
    WK --> P1
    WK --> P2
    WK --> P3
    WK --> P4
    WK --> P5
```

The app is React Native, with a native Kotlin module for the Android side of things. Setting wallpapers, rendering edits, saving downloads, the widget, the Quick Settings tile and WorkManager rotation all live in Kotlin. That native bridge is honestly the heart of the app. It renders at whichever is bigger, your screen size or the size Android asks for, so the wallpaper you apply is actually sharp and not a stretched preview.

The backend is a Cloudflare Worker written with Hono. When a request comes in, it asks the relevant providers at the same time, turns their very different responses into one common shape, runs the quality checks, removes duplicates, ranks what is left and sends back a full page. If a page is partial or a provider is having a bad day, it says so in the response instead of pretending everything is fine. Slow providers do not get to hold the whole list hostage either. Past a short deadline, the Worker sends what it has and pagination picks up from there.

## What happens when you open the app

1. You open Discover. The app paints the grid from its saved cache first, so it is just there, then quietly checks for anything newer.
2. The Worker checks its KV cache. If the page is there, you get it straight away. If it is a bit stale, you still get it, and a fresh copy is fetched in the background.
3. If there is nothing cached, the Worker asks the providers for that category, all at once, each with its own timeout.
4. Every wallpaper goes through the quality gate. Portrait, at least 720 by 1080, no blocked words, licence fine, actually relevant to the category.
5. Duplicates are removed, the rest are ranked, and you get a page of twenty with a cursor for the next page.
6. Preview images are shrunk to the smallest sensible size each provider offers. Imgix parameters for Unsplash, thumbnails for the others, and the edge preview proxy where it helps.
7. The app shows the grid using those small previews and loads a few ahead. It only downloads the full size original when you actually open a wallpaper.

## Caching

Wallpapers loading slowly was the thing that annoyed me most in other apps, so I cached at every layer where it is safe to do so.

- **Worker page cache (KV):** feeds for 15 minutes, searches for 10, details for an hour. Stale pages are served while a fresh copy loads behind the scenes, so nobody sits watching a spinner. Empty or broken pages expire quickly.
- **HTTP caching:** `Cache-Control` headers and weak ETags, so if nothing changed, the answer is a small 304 instead of a full download.
- **Preview proxy:** provider thumbnails are cached at the Cloudflare edge for 30 days. The proxy only fetches from a fixed list of provider image hosts over HTTPS. It is not an open proxy for anyone to abuse.
- **App query cache:** TanStack Query, saved to AsyncStorage for up to 24 hours. Only complete, successful pages get saved. Partial, failed or empty results are thrown away instead of remembered.
- **Image cache:** FastImage with an immutable cache policy. The grid loads ahead, and the wallpaper you tap gets priority.

The result is that first loads are a few hundred kilobytes instead of megabytes, and coming back to the app feels instant.

## The editor

Open a wallpaper, tap Customize, and you get a true black studio. Close, resolution and apply across the top. The photo in the centre. Undo, redo and before/after under it. One ruler slider centred on zero. A row of tool cards. Crop, Adjust and Filters along the bottom. If you have used any photo editor before, you already know how this works.

You can change exposure, brightness, contrast, highlights, shadows, whites, blacks, saturation, vibrance, colour temperature, tint, hue, sharpness, fade, dehaze, dim, vignette and blur.

Edits never touch the original. When you apply, the edited version is rendered natively at full resolution. If you download with edits, that render is saved as a new image. If you download without edits, you get the original file exactly as the provider served it.

## Auto rotation

In Settings you can schedule wallpaper changes through WorkManager, so they happen in the background and respect your battery. You choose:

- **Source:** a category, one provider, all providers, your favourites, or a collection.
- **Order:** in sequence, random, or shuffled through your own collection.
- **Screens:** home, lock, or both.
- **Timing:** how often it changes, optional time aware behaviour, and a pause while battery saver is on.

Every change is written to history, with undo if the new one is not to your taste. Favourites in the offline vault keep rotating even with no connection at all.

## Preview and applying

Before you apply anything, WallSync shows the wallpaper framed the way your screen will frame it. Pinch and move it to choose the crop. Home and lock previews include a clock, because a beautiful photo with someone's face hiding behind the time helps nobody.

When you apply, the framed and edited image goes to the native module, which sets it for home, lock, or both, in scroll or fixed mode. One honest note here. Your launcher always has the final say on whether the wallpaper scrolls. WallSync asks nicely and tells you the truth about it, instead of pretending it is in control.

## Tech

| Layer | Choice |
| --- | --- |
| Interface | React Native 0.88, React 19, React Navigation |
| Server state | TanStack Query with AsyncStorage persistence |
| Images | FastImage, Lucide icons, true black theme with an emerald accent |
| Native Android | Kotlin `WallpaperManager` bridge, WorkManager, MediaStore, app widget, Quick Settings tile |
| Backend | Cloudflare Workers, Hono, KV, D1 |
| Tests | Jest for the app, Node test runner for the backend, ESLint |
| CI | GitHub Actions for lint, tests and a debug build |

## Running it yourself

You need Node.js, a JDK and the Android SDK. Android Studio is the easiest way to get the SDK. The production backend is already deployed, so the app works out of the box.

```powershell
git clone https://github.com/shoaibkhan188626/WallSync.git
cd WallSync
npm install
npm run android:dev
```

The `android:dev` script sets up `adb reverse` for Metro and the local backend port, then launches the app. For a release build:

```powershell
cd android
.\gradlew.bat assembleRelease
```

Release builds use an upload keystore if `WALLSYNC_UPLOAD_*` properties are present in your Gradle properties. If they are not, it falls back to the debug key. That is fine for trying things out, but please use a proper keystore before you distribute anything.

If you want your own backend, clone `wallsync_backend` and run:

```powershell
npm install
npm run dev        # local Worker through Wrangler
npm run deploy     # deploy to Cloudflare
```

Provider keys go in as Wrangler secrets with `wrangler secret put`. Never commit them. Several providers work fine with no key at all.

## Project structure

```text
WallSync/
|-- App.js                  Entry point and providers
|-- src/
|   |-- app/                Navigation and app level providers
|   |-- components/         Shared interface pieces (grid, cards, sheets)
|   |-- config/             API base URL and app configuration
|   |-- features/           Discover, Search, Details, favourites,
|   |                       collections, automation, vault, settings
|   |-- hooks/              Paginated feeds and shared logic
|   |-- services/           API client, query client, storage, vault,
|   |                       history, sharing, scroll mode
|   |-- storage/            Versioned on device persistence
|   |-- theme/              True black palette and typography
|   `-- utils/              Categories, providers, constants
|-- android/                Kotlin native module, widget, tile, WorkManager
|-- __tests__/              Jest test suites
`-- docs/                   Design notes and CI workflow
```

## Tests

```powershell
npm test        # Jest
npm run lint    # ESLint
```

The backend has its own suite. Run `npm test` inside `wallsync_backend` and it covers the provider adapters, the quality gate, pagination, caching and the API contract the app depends on. Both repos run in GitHub Actions.

## Licensing and credit

The wallpapers belong to the people who made them and the providers who serve them. WallSync links back to the source and shows credit in the details sheet and when you share. Provider terms are respected on the server side, including licence filtering where a catalogue mixes licences, and download tracking done properly through the provider's own endpoint.

If you are a creator and something of yours should not be in here, open an issue and I will remove it. No argument from my side.

## What is next

Roughly in this order:

- A richer editor with text, stickers and drawing
- Wallpaper of the day, and a proper first run guide
- System native preview, so your own phone's lock screen shows itself
- Premium widgets, including a small 1x1 next wallpaper button you tap once
- Localisation with full right to left support
- Browsing by colour as a proper way to explore, not an afterthought

---

Made by [Shoaib Ullah Khan](https://github.com/shoaibkhan188626).

Free for everyone. No ads. Just wallpapers. 💚
