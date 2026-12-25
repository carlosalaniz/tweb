# UI Patterns, Media, Animations, Settings Search & Changelog

Detailed reference extracted from `AGENTS.md`. Read the relevant section before touching animations, Settings tabs, media devices, calls/Opus DRED, blob URLs, text highlighting, or changelogs.

## Media devices (camera / microphone)

**Strict rule — never call `navigator.mediaDevices.getUserMedia` directly when you need a camera or microphone. Use `getStream` from `@lib/calls/helpers/getStream`.** It is the single chokepoint for every `getUserMedia` in the app (calls, voice notes, round-video notes), so two things happen for free:

- It honours the device the user picked in **Settings → Speakers and Camera** (`appSettings.callDevices.cameraId` / `microphoneId`).
- It self-heals a stale selection: if the saved device is gone it strips the `deviceId`, clears the now-dead `callDevices.*` entry, and retries on the OS default — incrementally, so a still-valid device survives when only the other one is stale.

```typescript
import getStream from '@lib/calls/helpers/getStream';

// ❌ wrong — ignores the chosen device, no fallback
const stream = await navigator.mediaDevices.getUserMedia({video: true, audio: true});

// ✅ right — selected device + self-healing fallback
const stream = await getStream({video, audio});
```

For the standard call-tuned video/audio constraints (which already inject the selected device), build them with `getVideoConstraints()` / `getAudioConstraints()` from the same folder; otherwise pass your own constraints and `getStream` handles acquisition + device fallback.

## Opus DRED in calls

Calls carry Opus DRED (Deep REDundancy) as Telegram for iOS does, through frame transforms
(`src/lib/calls/opusDred`; libopus 1.6.1 with DRED and its weights in `src/vendor/opus-dred`, built
by `scripts/vendor-opus-dred/build.sh`). The browser's encoder knows nothing of DRED: the call's
microphone sender re-encodes each of its packets with DRED (`dredSender.ts`), and each incoming
audio receiver rebuilds lost packets from the DRED of the next one, playing them late in the packets
that follow (`dredReceiver.ts` — a browser takes no packets from a transform but those it received).
A voice chat's transforms run in `opusDred.worker.ts`, a conference's in its encryption worker, on
the plaintext. So a transform goes on a call's audio sender and receivers where the e2e one does:
before the first frame (`OpusDredCall.attachSend` / `attachReceive`), and a new place that creates
an audio sender or receiver needs it too. The switches are the server's (`opusDredSettings.ts`);
the call log has a line of what DRED did every 30 s.

## Object URLs (`blob:`)

Shared blob URLs (thumbnails, avatars, backgrounds — anything minted by the
worker) are revocable: the worker's LRU may evict and revoke them at any time
(30 s grace after eviction). The rule is not enforced by types or lint, and
getting it wrong fails rarely and unreproducibly — so pick the right case
consciously:

- **Rendering an image** (`<img>`, canvas, one-shot CSS): just use the URL
  from the manager (`downloadMediaURL` / `cacheContext.url`). No bookkeeping —
  a decoded bitmap survives revocation, and a later re-render simply
  re-requests a fresh URL.
- **Handing the URL to something that will RESOLVE it later** — a playing or
  looping media element (seek/loop re-read the blob), MediaSession artwork,
  long-lived CSS background: take `pinObjectURL(url)` from `@helpers/objectUrl`
  and call the returned unpin in the consumer's cleanup (usually
  `middleware.onClean`). A missing pin breaks playback only after the URL is
  evicted — i.e. almost never in testing, occasionally in production.
- **Tab-local one-off URL** (editor previews, probes, worklet scripts): create
  it through an `ObjectURLScope` and dispose the scope. Never pass a tab-minted
  blob URL to the worker (`setSharedObjectURL` accepts worker-minted URLs
  only — a tab's URL dies with the tab).

## Highlighting text in rendered DOM

**Strict rule — never wrap matched text in `<span>`/`<mark>` or synthesize
`messageEntityHighlight` entities to point at a piece of rendered text. Use
`highlightText()` from `@helpers/dom/textHighlight`** (options and modes are
documented in the file; styles in `scss/partials/_textHighlight.scss`).

## Animation levels

Interface animations have three levels (`liteMode.getAnimationLevel()`): **0**
off, **1** reduced, **2** full. Reduced is "Interface Animations" on with
"Motion Effects" off in Power Saving, or the OS reduce-motion preference under
`?a11y=1` (`liteMode.isMotionHeldBySystem()`; level 0 stays the switch that
turns everything off). It follows the platforms' Reduce Motion: control feedback
(colour, toggle knob, checkbox tick, the press highlight — a ripple that does not
spread, only fades), fades and spinners stay, and so does something growing or
shrinking where it stands (a block entering or leaving the flow, a section
expanding, a field following its content) — a fade at a size that changes at
once opens a hole before it or leaves one after. Slides and zooms become
crossfades; what travels (a position, a reorder, a flight to a new place),
scrolling and the window's own layout (columns, sidebars) change at once, and
changing digits are replaced in place rather than rolled; decorative effects
(shake, shimmer, pops, hover zooms, looping waves) go. One shift is kept on
purpose: the bubbles stepping aside for the selection checkboxes — short, the
user's own doing, and worse as a jump.

- **JS:** `isAvailable('animations')` is level 1 and up, `isAvailable('motion')`
  level 2. Gate movement on `motion`, growth on `animations`. Code that waits
  for a `transitionend` or `animationend` must be gated on the same level as the
  CSS that fires it — an event that never comes leaves things stuck at level 1.
- **SCSS:** the body carries `animation-level-0`, or every level up to the
  current one, so `@include animation-level(1)` is reduced and full, `(2)` full
  only, `(0)` off only, `animation-level-below(2)` off and reduced,
  `animation-level-only(1)` reduced alone. A fade or a size goes under `(1)`,
  movement under `(2)`. A transition list that does both is written once, with
  `animation-level-transition(...)`, which hands reduced the part that does not
  move (fades, colours, sizes and margins; transforms, positions, padding and
  font size move); an icon swapped in a button uses `animation-level-icon-in` /
  `-out`. The mixin does not touch the states: where a hidden state is an offset
  or a scale, neutralise it below level 2 (`transform: none`), or hiding makes it
  jump before it fades — but only where something else (`visibility`,
  `pointer-events`, `display`) keeps the hidden element from being clicked; one
  that `scale(0)` alone hides is better gone at once. In a `.module.scss` use
  the `-global` mixins (`$global: true` for the transition one): a plain
  `animation-level(...)` gets its body class hashed and never matches.
- **Durations:** a fade has no distance for the eye to follow, so at level 1 it
  is short — 150–200 ms, going quicker than coming. The shared timings
  (`--transition-standard-*`, `--ripple-duration`) shorten themselves there
  (`base.scss`), for the growth they time as well; a fade that stands for a
  movement keeps to that range rather than inheriting the movement's length
  (an ambient fade of its own, a background settling, may take longer).
- **Shared pieces already follow the levels:** `TransitionSlider` (every type
  crossfades at level 1), `fastSmoothScroll`, `smoothScrollBehavior()`,
  `AnimationList` (keyframes without what moves, by `reducedKeyframes`),
  `HeightTransition`, `crossfadeContent`, the popup and menu CSS.

## Settings tabs are indexed for search

Settings has a search over every screen and row, and its index is **generated
from the tabs themselves** (`src/scripts/generate_settings_search.js` →
`src/lib/settingsSearch/generated.ts`, rebuilt by the Vite plugin on build and on
every settings-tab edit). A new tab or row is picked up with no bookkeeping —
*if* it follows the conventions the extractor reads. When adding to Settings,
check the things it cannot guess:

- **Declare the tab in `solidJsTabs/tabs.ts`** — `scaffoldSolidJSTab({title: 'LangKey', getComponentModule: () => import(...)})`. The export name becomes the section id and `title` its heading; a tab declared elsewhere, or without a title key, never appears in results.
- **It has to be reachable.** The tree is built from the tab constructors an indexed tab references in a row that opens them (`makeSubTabConfig(icon, 'Key', Tab, tab)`, `addRow(..., () => createTab(Tab))`). A tab nothing opens is dropped.
- **A tab that needs a payload needs an opener.** The search opens a section directly, passing the class's `getInitArgs` when it declares one; anything else `open()` requires goes in `SECTION_OPENERS` (`@lib/settingsSearch/openers.ts`), or the result opens an empty screen. A tab that only makes sense inside a flow (wizard steps, detail views) belongs in `NON_NAVIGABLE_SECTIONS` in the same file — it and everything under it leave the results.
- **Rows come from the labels a tab renders**: `<Row.Title>{i18n('K')}</Row.Title>`, `<Section name="K">`, title-ish props and option lists, `ButtonMenuToggle` items. Titles computed at runtime, and labels that exist only in a row's context menu, are not indexed. Captions, notices and input labels are excluded by the generator's deny lists — extend those there instead of contorting a tab.

Two things travel with a new setting:

- **Synonyms are language-pack strings, never build-time text** — add `'<TitleKey>.SearchKeywords'` (comma-separated) to `lang.ts` so every language gets its own from the server.
- **Deep links** live in `src/scripts/in/settings-links.csv`, the `tg://settings/...` table shared with the other clients. A link points at its control instead of performing the action, the way tdesktop does (`edit/log-out` opens the header menu and flashes the item); where another client's behaviour differs, follow that client. Paths the index cannot address are cases in `internalLinkProcessor`.

`src/tests/settingsSearchIndex.test.ts` fails if the checked-in index is stale, holds anything but identifiers, or drops a link from the table — run it after touching a settings tab.

## The changelog is for the people who use the app

`CHANGELOG.md` (English) and `CHANGELOG_ru.md` (Russian) are read by people who
use Telegram, not by developers. A version's section is the post about it in
@WebK_en / @WebK_ru, a rich message with a clip under each feature. Its
headlines with their leads are the short message each account gets once, in its
"Telegram" chat, when its client updates to the version (`generate_changelog.js`
→ `public/changelogs/` → `apiUpdatesManager`); the section ends with a link to
the post. The version line in the main menu links to the file. It is not a
commit log:

- It says what people can do now and what works better for them, in the app's
  own names for things. No code, files, internals, protocol terms or bug links,
  and nothing that is off by default or that only developers see.
  `src/tests/changelog.test.ts` turns away the obvious technical words.
- What has not been announced yet waits under `### Unreleased` at the top of
  both files. Before a Build (`node build.js`), bring it up to date with the
  commits since its last update and commit it with the Build. A version bump
  (`node build.js <version>`) turns it into that version's section, and refuses
  to bump the version without it. Before that, `scripts/changelog-draft.mjs`
  sends it as a draft to a private channel for review; moving it to the public
  channels is the user's, never a session's. The shape, the style and the steps
  are in the `changelog` skill (`.claude/skills/changelog/SKILL.md`).
- `public/changelogs/` is generated from these files; never edit it by hand.
