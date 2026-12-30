# Nocturne design contract

Version 2.0.0, "Stage". Built on every route.

## Audience, product, identity
People who track films, series and anime, and recruiters who need to see the app work in minutes. Nocturne tracks, rates, lists and hosts watch parties. It does not play or sell video.

Identity is unchanged: near-black page, cream text, shock pink for the next action, the N mark, Sora, dark only. New: one title fills the screen, and a film strip (from the notches in the N mark) changes which one.

## Principles
- One title, one next step. Pink marks the step (mark watched, save, create).
- The artwork carries the colour. Chrome stays near-black. The flat colour headers are retired.
- Text is always on a scrim or on the page, never on bare artwork.
- State is a word first, colour second (Watched, New, Not found, Full).
- The person's own progress comes before discovery.
- Stages are for choosing one thing. Scanning many things uses a dense page.

Avoid: a Play button or anything that suggests playback; autoplay or auto-rotating stages; blurred, tinted or composited artwork; a poster stretched into a backdrop; hand-picked or bundled art; stages on utility pages; glow, glass, "My List" (the status is "Want to watch"), slogans, ultramarine text, cream or white text on pink.

## The three frames
Every route uses exactly one.

| Frame | What it is | Routes |
| --- | --- | --- |
| Stage | Full-screen artwork, one title, film strip or second scene below | `/` `/discover` `/title/$type/$tmdbId` |
| Band | Short artwork header, then a dense page | `/title/tv/$tmdbId/season/$n`, `/party/$id` door (before joining) |
| Page | No header artwork; compact heading, content first | everything else |

## Tokens
Single source: `packages/ui/src/styles/globals.css`. No default Tailwind palette, raw hex or off-scale lengths in components. Use the stage tokens as `h-(--band-height)`, `bg-(image:--scrim-side)`, `px-(--stage-gutter)`.

| Token | Value | Use |
| --- | --- | --- |
| void | `#080808` | page and scrim colour; text on every ink except ultramarine |
| cream | `#f4ede1` | text; selected tabs; demo banner |
| pink | `#ff1a6b` | primary action, progress, watched, current nav, selected frame |
| lime | `#cbff00` | "Want to watch", "Matched" |
| yellow | `#ffe600` | focus ring; "Sample", "Choose one" |
| ultra | `#1a3cff` | fill only, never text; no longer a header colour |
| orange | `#ff4d00` | destructive and error |
| surface / raised / line | `#131312` `#1d1c1a` `#34322e` | cards, secondary controls, rules |
| edge | `#77726a` | input borders, sprocket holes |
| mute | `#ada79c` | secondary text |
| film | `#000000` | film-strip ground only |

Stage tokens: `--scrim-top` (header), `--scrim-side` and `--scrim-bottom` (desktop stage), `--scrim-phone`, `--stage-min` 45rem, `--stage-max` 60rem, `--stage-art-phone`, `--stage-gutter`, `--stage-title`, `--stage-title-long` (names over 24 characters), `--band-height`, `--frame-rest` 0.55, `--fade` 240ms, `--drift` 24s, `--drift-from` 1.08.

Contrast (computed): cream on void 17.21, on surface 15.98, on film 18.06; mute on void 8.38, on film 8.79; void on pink 5.35; cream on ultra 5.76; edge on void 4.2. Over pure white artwork under a 0.85 void scrim (`#2d2d2d`): cream 11.83, mute 5.76. So the worst image cannot break text that stays inside the 0.85 part of a scrim. Not allowed: cream on pink 3.22, ultra on void 2.99.

## Type
Sora variable, self-hosted. Headings 800 with tight tracking, controls 700, body 400. Scale: 12, 14, 16, 18 (stage synopsis, desktop), 20, 30, 48, plus `--stage-title`. Stage titles wrap to at most three lines; longer names use `--stage-title-long`. The wordmark stays "NOCTURNE" in Sora beside the N mark.

## Stage anatomy
- Height: `clamp(var(--stage-min), 100svh, var(--stage-max))` from `md`. Content sits at the bottom: kicker, title, one or two sentences, actions, strip.
- Copy column: `min(45rem, 55%)`. The landing headline may use all of it; nothing runs past it.
- Header floats over the stage on `--scrim-top`. On Band and Page frames it is solid with a 1px rule.
- Art: `object-fit: cover; object-position: 50% 30%`.
- Phone (below `md`): art is the top `--stage-art-phone` of the screen with `--scrim-phone`; text and controls sit below it on the page. At 390x844, "Mark episode watched" is above the bottom bar, with the demo banner on.
- Film strip: black band, sprocket rule top and bottom (8px on, 12px off), 16:9 frames with name, one line of detail and a progress bar. Selected: full opacity and a 3px pink inset outline; other images at `--frame-rest` (text is never dimmed). At most 8 frames, then an "All in progress" link. Frame width: a quarter of the strip on home, a fifth on landing, 42% on phone; frames do not stretch to fill. One item: no strip.
- Selecting a frame changes the stage in place. No navigation, no autoplay.

## Screens
**Landing `/`.** Stage from this week's trending (up to 5 titles, ones with good art first). "Track the films, series and anime you watch", one sentence, Try the demo (pink), Sign up (outline). Under the buttons the stage title and year as a link to its page. Strip of the 5. The old poster rail goes. Header: brand, Browse, Sign in. A signed-in visitor sees the signed-in header.

**Home `/discover`** (nav label "Home"). Stage: the next episode of the most recently changed series in progress. Kicker "Next episode: season 2, episode 4", series name, "You have watched 12 of 19 episodes. About 50 minutes." (drop the second sentence when runtime is unknown), Mark episode watched, Details. Strip: the series in progress. Then "Want to watch" (up to 6 wide stills, link to the library), then trending films, series and anime as wide stills, three across. Nothing in progress: the stage shows the top trending title, kicker "Trending this week", Details, no strip. After marking, the stage moves to the following episode and announces it politely; finishing a series shows the existing completion offer under the actions.

**Title `/title/$type/$tmdbId`.** Stage: facts line ("Film, 2024, 2 h 47 min, science fiction and adventure"), name, synopsis, then status actions, rating, Add to list. Then the scene: second still with "About the film" or "About the series" beside it (original title, released, running time, status), where to watch with "Streaming data by JustWatch". No second still: the same content in two columns on the page. Series: seasons as rows with progress (rows scan better than a strip), then your tracking, then reviews. Film: your tracking, then reviews. On phones the synopsis appears once, in About. Cast, director and "More like this" are not shown (the API has no such data); do not fake them.

**Season.** Band: series backdrop with `--scrim-bottom`, "All seasons" link, series name, season. Then season tabs and episodes exactly as 1.0.0 (row list to 26, number grid above).

**Browse `/movies` `/series` `/anime`.** Page. Nav item "Browse" opens `/movies`; a Films / Series / Anime tab row switches routes at every width. Sort, genre, year, then the 2:3 poster grid (3 phone, 4 `md`, 6 `lg`, 8 from `xl`), Load more.

**Search.** Page. Large input first, type tabs, the same poster grid.

**Library.** Page; see "Large libraries".

**Lists, list, shared list.** Page. Index: a row per list with its first four posters (uncropped), name, count. A list: rows with 2:3 thumbnail, position, name, year; arrows, drag and remove as today. Shared list: the same, read only.

**Friends, requests, public profile, activity, notifications.** Page. Rows, not cards. Friends and activity keep the second column from `lg`. Activity rows carry a small 2:3 thumbnail when they name a title.

**Import.** Page. Upload, progress, review rows with state tabs and the sticky apply column, unchanged in structure. Thumbnails stay 2:3.

**Parties, new, join.** Page. Party cards keep the 1.0.0 structure.

**Party room.** Page. The shared screen is the only large picture: full width, black ground, no artwork around or over it, no scrim. Waiting states may show the party title's backdrop inside the frame under `--scrim-bottom`. Chat and members beside it from `lg`, below it on phone. Door before joining: Band with the title's art, the IP notice and Join. All 1.0.0 states and messages stay.

**Sign in, sign up, onboarding, settings, credits, privacy, 404, error.** Page. No artwork. Forms in one column up to 28rem (settings up to 48rem).

## Artwork rules
1. Stage and band art is a **textless** TMDB backdrop: `iso_639_1` null (`include_image_language=null` on the images data), width 1280 or more, ratio 1.7 to 1.8. Highest vote average, then vote count. The next one is the second still.
2. No qualifying backdrop, poster exists: **poster stage**. Void ground, the whole 2:3 poster at the right (desktop, up to 34rem tall) or above the text (phone, `--stage-art-phone` tall), title and actions on the page colour. No blur, crop or enlargement behind it.
3. No art at all: **type stage**. Surface ground, sprocket rule, the name at `--stage-title`. Never another title's picture.
4. The image fails or takes over 8s: show 2 (or 3). Text and actions never wait for art.
5. Small 16:9 frames and stills (no text on them): textless backdrop, else any backdrop, else the poster centred whole on a surface tile, else the name on the tile.
6. Posters are 2:3 and never cropped. Browse, search, library and lists use posters, so scanning does not depend on backdrop quality.
7. Sizes: stages use `srcset` w780, w1280, original; first stage image eager with high priority, the rest lazy. Strip and stills use w300 or w780.
8. Server: fetch images with the title details, store the chosen paths, refresh with the title, never keep older than 170 days. A row cached before this change is rechecked, not assumed textless. Sample catalogue: add invented 16:9 art for some titles and leave others without, so rules 2 and 3 stay exercised.

## Large libraries
The stage is never used for the library. Controls: status tabs with counts, type tabs, sort, and a Grid / List switch (`?view=list`). From `md` the control block sticks to the top.
- Grid (default): posters 3 / 4 / 6 / 8 across, two-line names, year and rating, "12 of 19" for series.
- List: one row per title, at least 56px: 32x48 thumbnail, name, year, type, your rating, progress bar with count. Columns from `md`; on phone the name over one detail line. About 12 rows fit a 900px screen.
- Sort by name shows a letter heading when the first letter changes.
- Load more keeps position; filters stay in the URL. Search inside the library is deferred (needs an API).

## Space, shape, motion
- 4px scale. Page gutter 16px phone, 48px from `md`; stages use `--stage-gutter`. Sections 32 to 56px apart.
- Radius 4px, tags 2px. No shadows.
- Motion: the backdrop settles from `--drift-from` over `--drift` (`md` up only, once); stage and frame changes cross-fade over `--fade`; skeleton pulse. `prefers-reduced-motion` removes all of it.
- Icons: lucide, with a text label except search, notifications, account and reorder arrows (which have accessible names).

## Navigation
- Breakpoints: phone below 768, `md` 768, `lg` 1024.
- Desktop signed in: brand, then Home, Browse, Library, Parties, Search, bell (with count), You (account menu). Current item has a 3px pink underline.
- Below `lg`: brand and bell on top; bottom bar Home, Search, Library, Parties, Profile. On phones Home's first section has a "Browse" link.
- Friends, Activity, Import and Settings are reached from Profile.

## Components
In `packages/ui/src/components/`. Change: `app-shell` (floating header variant, new labels), `hero` (colour block replaced by Stage, with textless, poster and type variants), `poster` (8 across, wide still). New: film strip, stage and band skeletons, library rows. Unchanged behaviour: tracking, episodes, providers, states, field, filter-tabs, confirm-dialog, social, import-review, party, lists.

Rules carried from 1.0.0: buttons at least 44px; unavailable buttons stay focusable and say why; episode list to 26 then grid; destructive actions use `ConfirmDialog` with focus on Cancel; links that look like buttons use `buttonVariants()` on an `<a>`; long option lists use the native `SelectField`. Over artwork, secondary buttons are outlined with a void fill so they stay readable.

## States
| State | Stage | Band and Page |
| --- | --- | --- |
| Loading | Void ground, bars where the kicker, title and buttons go, 4 empty frames. Landing headline and buttons render at once | Skeletons in the shape of the content |
| Empty | Home with nothing tracked: trending stage, then "Want to watch" empty with Browse films | What will appear and one way to fill it |
| Error | Type stage without art; landing keeps headline and buttons; home says "Home did not load", what is safe, Try again | What failed, what is safe, Try again |
| Removed title | Type stage: "Details unavailable", tracking kept | Same words |
| Rate limit | Countdown on the message and the disabled button | Same |
| Signed out | Actions stay; using one asks to sign in | Why sign-in is needed |
| Demo | Cream banner above the floating header on every page; settings read only with the reason | Same |

## Accessibility
AA contrast, 3px yellow focus ring, "Skip to content" first, one `h1` (the stage title; on home it changes with the strip), strip frames are buttons with `aria-pressed` and a visible name, stage changes announced once through a polite region, backdrops and stills have empty `alt` when the name is beside them, 44px phone targets, current page by `aria-current`. Check contrast over artwork on rendered pixels; the automated gate reads CSS colours and cannot see it.

## Content rules
Plain words: the thing, what you do with it, what you get. Sentence case. No slogans. "Films" in prose and titles; routes keep `/movies`. Say "Sample catalogue" whenever fixture data is in use (phone shows "Sample").

## Required credits and TMDB conditions (ARCHITECTURE 6.1)
- Every page footer: TMDB logo (12px tall, smaller than the N mark), the notice as the app words it now ("This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB."), links to Credits and Privacy.
- Beside every provider list: "Streaming data by JustWatch". Provider links go to the TMDB watch page. `/credits` repeats this and credits the Fribb/anime-lists data.

## Change control
A material change to this contract is agreed and written here before it is built.
