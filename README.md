# WallSync 💚

**A quiet, beautiful wallpaper app for Android — free for everyone, with no
advertisements, no account, and nothing to buy.**

WallSync gathers wallpapers from thirteen sources, curates them properly, and
presents them in a fast, true-black interface designed to let the photography
speak for itself. Find something you love, preview it as it will actually sit
on your home and lock screens, adjust it until it feels like yours, and apply
it — or let WallSync quietly refresh it for you on a schedule.

> WallSync is, and will remain, a free app. It carries no advertising and
> makes no money. It exists because a lovely wallpaper, changed at the right
> moment, is a small daily pleasure — and small pleasures ought to be shared.

---

## Contents

- [What WallSync does](#what-wallsync-does)
- [The catalogue: providers and categories](#the-catalogue-providers-and-categories)
- [Architecture](#architecture)
- [How a request flows](#how-a-request-flows)
- [Caching, layer by layer](#caching-layer-by-layer)
- [The editor](#the-editor)
- [Auto-rotation](#auto-rotation)
- [Preview and applying](#preview-and-applying)
- [Technology](#technology)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Licensing and attribution](#licensing-and-attribution)
- [Roadmap](#roadmap)

---

## What WallSync does

- **Discover** — a masonry grid of wallpapers, each card showing the title,
  category and source, with an honest HD badge carrying the real resolution.
  Pull to refresh for a fresh, differently-seeded selection.
- **Search** — debounced search across every provider at once, with tone
  filters (including a proper Dark/AMOLED shelf) and colour swatches.
- **Thirty categories** — from Nature and Space to Gaming, Anime, Minimal
  and Islamic architecture (the full list is below).
- **Full-screen details** — swipe left and right through the list you came
  from, swipe down to close, double-tap to favourite, pinch to zoom and pan
  to frame the crop exactly as you want it.
- **Similar wallpapers and photographer profiles** — follow a photographer's
  name to see more of their work where the source provides it.
- **Favourites and collections** — kept on your device, with an offline
  vault so your saved wallpapers survive without a connection.
- **A proper editor** — exposure, brightness, contrast, highlights, shadows,
  saturation, temperature, sharpness and more, with a centred ruler control,
  filters, crop, and press-and-hold before/after comparison.
- **Home and lock screen preview** — see the wallpaper behind a clock before
  you commit to it.
- **Scroll or fixed** — choose whether the wallpaper drifts as you swipe
  between home-screen pages or stays perfectly still.
- **Auto-rotation** — scheduled wallpaper changes via WorkManager, by
  category, provider, favourites or collection, with history and undo.
- **Download and share** — save to `Pictures/WallSync` through MediaStore,
  share in and out, with attribution carried along.
- **Immersive by default** — status and navigation bars step aside; the
  wallpaper is the interface.
- **Widget and Quick Settings tile** — change the wallpaper without opening
  the app.

## The catalogue: providers and categories

WallSync does not scrape or re-host other people's work. A small backend
(below) asks each provider's official API, applies a strict quality gate —
portrait orientation, at least 720 × 1080, blocked terms removed, licence
checked — and returns one tidy, consistent feed.

### Providers (13)

| Provider | What it brings |
| --- | --- |
| **Unsplash** | Superb photography, served through Imgix so grid previews are tiny and fast |
| **Pixabay** | A deep catalogue of photographs and illustrations, strong for Abstract and art |
| **Wallhaven** | Gaming and Anime, SFW only, portrait-filtered |
| **NexWall** | More Gaming and Anime, with authenticated pagination |
| **Alpha Coders** | Highest-rated gaming and anime artwork |
| **Wallpapers.com** | A broad general catalogue across everyday categories |
| **NASA** | Space imagery from the public archive |
| **Smithsonian** | Museum collections via the Open Access programme |
| **Wikimedia Commons** | Freely licensed photography and illustration |
| **Openverse** | Creative Commons works gathered from across the web |
| **Art Institute of Chicago** | Fine art from the museum's open collection |
| **iNaturalist** | Wildlife and nature, observed and photographed by the community |
| **WallSync AI pack** | A small set of original generated wallpapers made for the app |

Providers that need a key are enabled by server-side secrets; keys never ship
in the app and never appear in either repository.

### Categories (30)

Nature · Architecture · Space · Automotive · Wildlife · Travel · Cinematic ·
Abstract · Gaming · Anime · Minimal · AMOLED · City · Ocean · Mountains ·
Flowers · Forest · Beach · Technology · Sports · Food · Art · Gradient ·
Neon · Retro · Music · Islamic · Winter · Autumn · Superhero

Every category is verified to return a full first page before it earns its
place. Shelves that would merely duplicate another (Cars beside Automotive,
Animals beside Wildlife) are deliberately left out.

## Architecture

WallSync is two repositories that meet at a small, well-defined HTTP API:

```mermaid
flowchart TD
    subgraph Phone["Android phone"]
        UI["React Native interface<br/>Discover · Search · Details · Editor"]
        QC["TanStack Query cache<br/>persisted to AsyncStorage"]
        FI["FastImage cache<br/>immutable image cache"]
        KT["Native Kotlin module<br/>WallpaperManager · crop · render"]
        WM["WorkManager<br/>scheduled rotation"]
        UI --> QC
        UI --> FI
        UI --> KT
        WM --> KT
    end

    subgraph Edge["Cloudflare"]
        WK["Worker (Hono)<br/>aggregation · quality gate · ranking"]
        KV["KV cache<br/>pages · cursors · tokens"]
        D1["D1 database<br/>curated records"]
        PX["Preview proxy<br/>edge-cached thumbnails"]
        WK --> KV
        WK --> D1
        WK --> PX
    end

    subgraph Sources["Providers"]
        P1["Unsplash · Pixabay"]
        P2["Wallhaven · NexWall · Alpha Coders"]
        P3["NASA · Smithsonian · Art Institute"]
        P4["Wikimedia · Openverse · iNaturalist"]
        P5["Wallpapers.com · AI pack"]
    end

    QC -->|"GET /v1/discover · /v1/search"| WK
    FI -->|"small previews"| PX
    WK --> P1
    WK --> P2
    WK --> P3
    WK --> P4
    WK --> P5
```

**The app** (this repository) is React Native with a native Kotlin module
for everything Android-specific: setting wallpapers, rendering edits,
MediaStore downloads, the widget, the Quick Settings tile and WorkManager
rotation. The Kotlin bridge is the heart of the app — it renders at the
larger of the screen size and the wallpaper manager's desired size, so what
you apply is genuinely sharp, not a stretched preview.

**The backend** (`wallsync_backend`) is a Cloudflare Worker written with
Hono. It fans each request out to the relevant providers in parallel,
normalises their very different responses into one wallpaper shape, applies
the quality gate, removes duplicates, ranks the results, and returns a full
page — with honest metadata when a page is partial or a provider is having a
bad day. Slow providers are not allowed to hold the whole list hostage: past
a short deadline the Worker returns what it has and lets pagination resume
where it left off.

## How a request flows

1. You open Discover. The app first paints from its persisted query cache,
   so the grid is simply *there*, then quietly revalidates.
2. The Worker checks its KV page cache. On a hit, the answer is immediate;
   stale pages are served while a fresh copy is fetched behind the scenes.
3. On a miss, the Worker asks the providers for that category in parallel,
   each with its own timeout and retry policy.
4. Every candidate passes the quality gate: portrait, at least 720 × 1080,
   no blocked terms, licence acceptable, category relevant.
5. Results are deduplicated, ranked, and sliced into a page of twenty, with
   a cursor for the next page.
6. Preview URLs are rewritten to the smallest sensible size each provider
   offers — Imgix parameters for Unsplash, thumbnails elsewhere — and routed
   through the edge preview proxy where that helps.
7. The app renders the grid from those small previews and prefetches ahead.
   Only when you open a wallpaper does it fetch the full-resolution original.

## Caching, layer by layer

Speed is a feature, so WallSync caches at every layer where it is safe:

- **Worker page cache (KV)** — feeds for 15 minutes, searches for 10,
  details for an hour, with stale-while-revalidate so nobody waits on a
  refresh. Empty or degraded pages expire quickly.
- **HTTP caching** — `Cache-Control` and weak ETags, so unchanged responses
  cost a 304 rather than a download.
- **Preview proxy** — provider thumbnails cached at the Cloudflare edge for
  30 days, immutable. The proxy only ever fetches an allow-list of provider
  image hosts over HTTPS; it is not an open proxy.
- **App query cache** — TanStack Query persisted to AsyncStorage for up to
  24 hours. Only complete, successful pages are persisted; partial, failed
  or empty results are evicted rather than remembered.
- **Image cache** — FastImage with an immutable cache policy, grid
  prefetching, and high priority for the wallpaper you actually tap.

The result: first loads are measured in hundreds of kilobytes rather than
megabytes, and repeat visits feel instant.

## The editor

Details → Customize opens a true-black studio modelled on the editors people
already know: close, resolution and apply across the top; the photograph in
the centre; undo, redo and before/after beneath it; a single ruler slider
centred on zero; a row of tool cards; and Crop, Adjust and Filters along the
bottom.

Adjustments include exposure, brightness, contrast, highlights, shadows,
whites, blacks, saturation, vibrance, colour temperature, tint, hue,
sharpness, fade, dehaze, dim, vignette and blur. Edits are non-destructive:
the original is never touched, and applying renders the edited result
natively at full resolution. Downloading with edits saves that same render
as a new image; downloading without edits keeps the original bytes exactly
as the provider served them.

## Auto-rotation

Settings → Auto-Rotation schedules wallpaper changes through WorkManager, so
they happen reliably in the background and respect the battery. You choose:

- **Source** — a category, a provider (or all of them), your favourites, or
  a collection.
- **Order** — sequential, random, or shuffled through your own collection.
- **Screens** — home, lock, or both.
- **Timing** — interval, optional time-aware behaviour, and a pause while
  battery saver is on.

Every change is recorded in history, with undo if the new wallpaper is not
to your taste. Favourites in the offline vault keep rotating even with no
connection at all.

## Preview and applying

Before applying, WallSync shows the wallpaper framed as your screen will
frame it — pinch and pan to choose the crop, with home and lock previews
including a clock, because a beautiful photograph with a face behind the
time is nobody's friend. Applying hands the framed, edited render to the
native module, which sets it for home, lock, or both, in scroll or fixed
mode. The launcher always has the final say on scrolling behaviour, and
WallSync is honest about that rather than pretending otherwise.

## Technology

| Layer | Choice |
| --- | --- |
| Interface | React Native 0.88, React 19, React Navigation |
| Server state | TanStack Query with AsyncStorage persistence |
| Images | FastImage, Lucide icons, true-black theme with emerald accent |
| Native Android | Kotlin `WallpaperManager` bridge, WorkManager, MediaStore, app widget, Quick Settings tile |
| Backend | Cloudflare Workers, Hono, KV, D1 |
| Tests | Jest (app), Node test runner (backend), ESLint |
| CI | GitHub Actions — lint, tests, debug build |

## Getting started

You will need Node.js, a JDK, and the Android SDK (Android Studio is the
easiest route). The production backend is already deployed, so the app works
out of the box.

```powershell
git clone https://github.com/shoaibkhan188626/WallSync.git
cd WallSync
npm install
npm run android:dev
```

`android:dev` sets up `adb reverse` for Metro and the local backend port,
then launches the app. For a release build:

```powershell
cd android
.\gradlew.bat assembleRelease
```

Release builds are signed with an upload keystore when
`WALLSYNC_UPLOAD_*` properties are present in your Gradle properties, and
fall back to the debug key otherwise — convenient for trying things out, but
do use a proper keystore before distributing anything.

To run your own backend, clone `wallsync_backend`, then:

```powershell
npm install
npm run dev        # local Worker via Wrangler
npm run deploy     # deploy to Cloudflare
```

Provider keys are supplied as Wrangler secrets (`wrangler secret put …`),
never committed. Several providers work without any key at all.

## Project structure

```text
WallSync/
├── App.js                  Entry point and providers
├── src/
│   ├── app/                Navigation and app-level providers
│   ├── components/         Shared interface pieces (grid, cards, sheets)
│   ├── config/             API base URL and app configuration
│   ├── features/           Discover, Search, Details, favourites,
│   │                       collections, automation, vault, settings…
│   ├── hooks/              Paginated feeds and shared logic
│   ├── services/           API client, query client, storage, vault,
│   │                       history, sharing, scroll mode
│   ├── storage/            Versioned on-device persistence
│   ├── theme/              True-black palette and typography
│   └── utils/              Categories, providers, constants
├── android/                Kotlin native module, widget, tile, WorkManager
├── __tests__/              Jest test suites
└── docs/                   Design notes and CI workflow
```

## Testing

```powershell
npm test        # Jest
npm run lint    # ESLint
```

The backend has its own suite (`npm test` in `wallsync_backend`), covering
provider adapters, the quality gate, pagination, caching and the API
contract the app depends on. Both repositories run in GitHub Actions.

## Licensing and attribution

Wallpapers belong to their creators and providers; WallSync links back to
the source and carries attribution in the details sheet and when sharing.
Each provider's terms are respected server-side — including licence
filtering where a catalogue mixes licences, and download tracking done
properly through the provider's own endpoint. If you are a creator and
something of yours should not be here, please open an issue and it will be
removed promptly.

## Roadmap

In progress or planned, in roughly this order:

- A richer media editor with text, stickers and drawing
- Wallpaper of the day, and a first-run guided tour
- System-native preview, so each manufacturer's lock screen shows itself
- Premium widgets, including a one-tap 1×1 "next wallpaper" button
- Localisation with full right-to-left support
- Colour-led browsing as a first-class way to explore

---

Made with care by [Shoaib Ullah Khan](https://github.com/shoaibkhan188626).
Free for everyone. No advertisements. Just wallpapers. 💚
