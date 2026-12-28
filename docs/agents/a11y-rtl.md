# Accessibility (a11y) and Right-to-Left (RTL)

Detailed reference extracted from `AGENTS.md`. Read before building or reviewing any UI feature.

## Accessibility (a11y) is part of every UI feature

**Every new or changed interface must include accessibility in its design,
implementation, and review.** Apply the requirements below to the affected flow
before calling the feature complete.

**The layer is off by default and on with `?a11y=1` (`Modes.a11y`)** until it
settles. People turn it on in Settings → General, or with the button that the
first Tab on the page shows, signed in or not (`attachTurnOnA11y`), which is the
one exception to what follows. With the flag off the client must look and behave
as it did before the layer; with it on, as described below. So every addition
that someone without assistive technology can notice goes behind `Modes.a11y`,
read at call or render time: tab stops, `.focus()` and focus restoration, focus
traps, key handlers and key routing, `inert`, element swaps to `<button>`,
reduced motion, and focus
rings (scope CSS with `:where(.a11y)` / `:global(:where(.a11y))`, which keeps
specificity). ARIA names, roles and `.sr-only` text stay on either way. The shared
helpers (`createFocusTrap`, `buttonKeyDown`, `ensureButtonSemantics`,
`attachTabList`, `attachPickerGrid`, `handleMenuKeyDown`,
`updateScrollRegionFocusable`, `attachClickEvent`'s keyboard click) already check
the flag, and a control that becomes a native `<button>` only with the layer is
an `A11yButton` (`@components/a11yButton`; imperatively `Button(..., {asDiv:
!Modes.a11y})`). The a11y and focus suites open their pages with `?a11y=1`, and a
unit test of the layer imports `@/tests/helpers/a11yLayer`.

- **Start with native semantics.** Use buttons for actions, links for navigation,
  and native form controls where possible. Preserve label/control associations;
  never nest interactive controls. Expose names, values, errors, and states
  (disabled, expanded, selected, checked, loading) through native attributes or
  appropriate ARIA. Reuse visible labels and localized strings from `lang.ts`;
  give icon-only controls meaningful names and hide decorative icons from AT.
- **Preserve established presentation and behavior.** Reuse native caret and
  existing field-focus styling instead of adding a second outline. Avoid blanket
  restyling, tab stops on layout wrappers, and live regions around long content.
  Opt into focusable reading/scrolling regions deliberately; keep contrast
  enhancements behind the user's setting. Check that keyboard guards preserve
  existing editor shortcuts as well as protecting other focused controls.
- **Reuse the shared interaction layer.** Search for existing button, row, input,
  menu, tab, navigation, and focus helpers before adding behavior. Extend those
  helpers when needed. Do not copy Enter/Space handlers into individual controls
  or implement separate business logic for keyboard activation. Native buttons
  already handle keyboard activation; custom widgets should share their
  navigation logic. Global shortcuts must respect focused controls and editors.
- **Make every action usable with a keyboard.** Keep a logical focus order and
  visible focus indicators. Follow the relevant widget's arrow/Home/End behavior
  through shared helpers; avoid positive `tabindex`. Inactive or hidden panels
  must not leave controls in the tab order or accessibility tree; use the
  existing visibility/`inert` mechanism, not `aria-hidden` alone.
- **Handle focus across the full lifecycle.** Dialogs need appropriate initial
  focus, modal containment, and restoration on close. Menus and dismissible
  overlays need consistent Escape behavior, including nested overlays and an
  opener that has been removed. Reuse the existing overlay/focus lifecycle.
  For UI that can move into Document PiP, use the owning/active document for
  creation, listeners, focus, and cleanup; support moving back to the main tab.
- **Preserve visual accessibility.** Check text, controls, and focus contrast in
  the shipped themes, support zoom and narrow layouts, avoid color-only cues,
  and respect reduced-motion preferences.
- **Verify the affected flow in the browser preview.** Exercise opening,
  changing, submitting/cancelling, and closing with Tab/Shift+Tab, Enter/Space,
  arrows, and Escape as applicable; check focus restoration and pointer/touch
  behavior too. Run the relevant existing accessibility checks (in the final
  review — see Agent Workflow) and add focused regression coverage for shared
  or complex interaction changes. Include
  responsive/PiP states when the feature supports them.
- **Report what was actually verified.** Distinguish automated checks (including
  Axe), fixture tests, authenticated UI checks, and screen-reader testing.
  Check screen-reader names, roles, states, and announcements for affected
  custom interactions when available, and explicitly record untested cases.
  Passing Axe or source review alone does not establish full accessibility.

## Right-to-left (RTL) is part of every UI feature

Arabic, Persian, Hebrew and the other right-to-left languages lay the whole
client out mirrored. **Every new or changed interface must work right to left**:
design it, build it and check it that way before calling it done — the same as
accessibility, never a follow-up. What mirrors and what does not follows the
common bidirectional guidelines (Material Design's Bidirectionality, Apple's
Right to left, the W3C's internationalization notes) — never another Telegram
client, whose RTL support is incomplete.

- **How the direction is set.** `I18n.applyDirection()` (`@lib/langPack`) puts
  `dir`, `lang` and `.is-rtl` on `<html>` on every language apply, by the
  server's word on the language (`langPackLanguage.rtl`, kept with the pack as
  `rtl`), or by its code (`isRTLLangCode`) for a pack without it. A switch in Settings → Language flips the
  running app without a reload, so nothing may decide the direction once, at
  load or at construction: read `I18n.isRTL()` (a signal; `I18n.getIsRTL()`
  outside a reactive scope) when laying out. `?rtl=1` forces RTL in any
  language, `I18n.forceRTL(true | false | undefined)` flips it live from the
  console, and the popup sandbox has a direction switch next to its theme.
- **CSS is logical, not physical.** `margin-inline-*`, `padding-inline-*`,
  `inset-inline-*`, `border-inline-*`, `text-align: start | end`, logical corner
  radii (`border-start-start-radius` …). Physical `left` / `right` only for a
  coordinate that is physical: a position JS measured, `left: 50%` centring,
  full width. Movement along the line multiplies by `var(--reflect)` (`1` / `-1`):
  `translateX(calc(100% * var(--reflect)))`, gradient angles
  `calc(90deg * var(--reflect))`, a shimmer or loading sweep running from the
  inline start; origins use `--transform-origin-inline-start` / `-end`. Where nothing logical exists (`background-position`, `clip-path`,
  shadows), override under `.is-rtl &`. Never set a logical property and its
  physical twin for the same side in one block: they are the same side in one
  direction only, so one replaces the other there and not in the mirrored layout.
  No `:dir()` in stylesheets: the build lowers it into a list of `:lang()`, which
  goes by the language and not by `dir` (`build.cssTarget` in `vite.config.ts`).
- **Icons.** Glyphs that point along the line (arrows, back, send, reply,
  forward, undo, list bullets) are listed in `src/iconsReverse.ts`; `Icon()` and
  `<IconTsx>` give them `.icon-mirror`, which the stylesheet flips in RTL (with
  `scale`, so it composes with a `transform` animation). A new directional icon
  goes into that list; a glyph that points along the line in one place only (the
  logo as a send plane) takes the class `icon-mirror` there — never a hand-made
  `scaleX(-1)`.
- **JS geometry and input.** `getBoundingClientRect()`, `clientX`, `offsetLeft`
  and `style.left` are physical: mirror whatever is measured from "the start" of
  a row, and prefer writing logical styles (`style.insetInlineStart`) or a CSS
  variable the stylesheet applies logically. `scrollLeft` is `0` at the start
  and negative toward the end in RTL. In a horizontal widget ArrowRight means
  "previous" and ArrowLeft "next" (`getInlineArrowKeys()`); horizontal swipes
  and drags (swipe-to-reply, swipe-back, tab swipes) flip their sign
  (`handleTabSwipe` already does).
- **Sequences page in reading order.** The media viewer, stories, the profile
  photo carousel, slideshows and any other gallery or carousel put the next item
  at the inline end — on the left in RTL: its arrow, the side a click goes on by,
  ArrowLeft, a swipe to the right and the slide all point that way, and a
  progress that counts steps (the stories strip) fills from the right. One
  inside content of its own direction (a page's or a rich message's slideshow)
  pages that way. Outgoing messages sit on the left.
- **Text.** Content whose direction is unknown — names, messages, captions —
  gets `dir="auto"` (`setDirection()` / `setInnerHTML()`); strings that are
  always left to right — phone numbers, codes, card numbers, URLs, standalone
  @usernames, signed amounts, code — get `dir="ltr"`; parts joined into one line
  are isolated (`unicode-bidi: isolate`) so one RTL part does not reorder its
  neighbours. A string an RTL pack lacks falls back to English, which `I18n`
  puts in a left-to-right isolate inside its element (`untranslatedKeys`), the
  spaces that join it to its neighbours left outside. The composer lays a draft
  out in the direction it is sent in (`editorDocumentRtl`, the first block with
  text), not the interface's.
- **What is not mirrored.** Media playback — seek and progress bars, voice
  waveforms, video timelines, play / rewind / forward — runs left to right: it
  follows the tape, not the reading direction. Put the attribute `dir="ltr"` on
  the control (icons inside a `[dir="ltr"]` island are not mirrored) and keep its
  geometry physical. Media content, stickers, illustrations, avatars, QR codes,
  maps, charts and graphs, clocks and anything that turns clockwise, check marks
  and digits stay as they are. Value sliders (volume, sizes, colours) do mirror;
  a native `<input type="range">` takes its arrow keys through
  `onRangeInlineArrowKey` (WebKit steps a right-to-left range by the keys'
  sides, not by its direction).
- **Verify it.** Look at the change in the preview with `?rtl=1` (or flip
  `I18n.forceRTL()` and back) side by side with LTR: layout, open/close and
  slide animations, menus and tooltips opening toward the right side, scrolling
  strips, keyboard and swipe directions. For an RTL language's own text, switch
  the language to Arabic or Persian in Settings — on the preview's built bundle
  (`?static=1`): the dev server lays the local English strings over the
  server's pack. The direction switch
  itself is covered by `src/tests/langDirection.test.ts`, and
  `e2e/popupSandboxRtl.spec.ts` (part of `test:popups`) opens every popup story
  in both directions and fails on a box that does not stand mirrored, and checks
  that a value slider runs from the right.
