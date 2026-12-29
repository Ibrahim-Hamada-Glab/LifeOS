---
name: LifeOS
description: A bold, flat personal workspace for notes, tasks, habits, journal and projects.
colors:
  accent: "#ff6b2c"
  accent-hover: "#ff8a57"
  on-accent: "#00261d"
  area-tasks: "#ffd23f"
  area-notes: "#9cc8ff"
  area-lessons: "#8fe0b0"
  area-habits: "#ffadd2"
  area-journal: "#dce6d4"
  accent-fg: "#a63a00"
  accent-fg-dark: "#ff9a6b"
  bg: "#f3f6f0"
  bg-dark: "#04211a"
  surface: "#ffffff"
  surface-dark: "#0b3529"
  line: "#cfdbc8"
  line-dark: "#2a5447"
  fg: "#003d2e"
  fg-dark: "#f3f6f0"
  muted: "#3f6457"
  muted-dark: "#a9c4b8"
typography:
  display:
    fontFamily: "Changa, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Changa, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 700
    lineHeight: 1.333
    letterSpacing: "-0.025em"
  subhead:
    fontFamily: "IBM Plex Sans, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  dialog-title:
    fontFamily: "IBM Plex Sans, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.556
  title:
    fontFamily: "Changa, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.5
  body:
    fontFamily: "IBM Plex Sans, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.429
  label:
    fontFamily: "IBM Plex Sans, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.333
  caption:
    fontFamily: "IBM Plex Sans, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.333
rounded:
  key: "4px"
  tag: "0 0 0 8px"
  control: "0 0 0 12px"
  inset: "0 0 0 16px"
  panel: "0 0 0 32px"
  full: "9999px"
spacing:
  "1": "4px"
  "1.5": "6px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.fg}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  icon-button:
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    size: "40px"
  input:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "40px"
  nav-item:
    textColor: "{colors.muted}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 10px"
    height: "40px"
  nav-item-active:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.panel}"
    padding: "20px"
  dialog:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.inset}"
    padding: "20px"
  tag:
    typography: "{typography.caption}"
    rounded: "{rounded.tag}"
    padding: "2px 6px"
---

# Design System: LifeOS

## Overview

**Creative North Star: "One shape, two alphabets"**

The logo is an L in English and a lam in Arabic. Everything else takes its shape from it: heavy strokes, square ends and one round corner that changes side with the page direction. Color is flat and strong, and each area of life has its own.

The app is built like the logo. Each area is an index tab, and the open tab joins the page below it. With Today open, the tab is the tall stem and the page is the foot with the round corner, so the screen itself is an L, and a lam in Arabic.

It is not a flashy AI product, a gamified habit app or a corporate admin panel. It is personal because it is clearly someone's own.

**Key Characteristics:**
- One round corner on every panel, control and checkbox, at the bottom on the side where a line starts
- Evergreen text, one orange signal, and a flat color for each area
- Changa for headings and dates, IBM Plex Sans for everything read or written
- Light and dark themes with the same structure
- Layouts, corners and the logo mirror fully between left-to-right and right-to-left

## Logo

- **Mark:** `LifeOSMark`. It flips by itself in right-to-left. Never smaller than 16px tall; keep one stem width clear on every side.
- **Wordmark:** `LifeOSWordmark`, whose first letter is the mark. In right-to-left, use the flipped mark beside the name, which `LifeOSLogo` does.
- One flat color only. No gradient, outline or shadow.
- **Area symbols:** `src/components/area-icons.tsx`, for navigation and panel headings. Small action icons stay lucide.

## Colors

### Signal

- **Signal** (`accent`, #ff6b2c): the primary button, the current page, today. It is a fill, and its text is always `on-accent` (#00261d), never white.
- **Signal hover** (`accent-hover`, #ff8a57): the hover fill of primary buttons.
- **Readable Signal** (`accent-fg`, #a63a00 light, #ff9a6b dark): orange text, icons and the focus outline. Signal itself is too light for text on a light background.
- **Signal tints**: Signal at 10% for soft actions, 15% for selected items.

### Areas

| Area | Tab (`--area`) | Page (`--page`) |
| --- | --- | --- |
| Today | #e6ede8 | #fbfcfa |
| Tasks | #ffd23f | #fff3c4 |
| Habits | #ffadd2 | #ffe3ef |
| Notes | #9cc8ff | #e0edff |
| Lessons | #8fe0b0 | #ddf6e6 |
| Journal | #b9cbb0 | #e9f0e4 |

The strong color belongs to the closed tab. The page it opens has the pale one, because people look at it all day. On the dark theme every page is #0b3529, and the open tab and the headings (`area-title`) take the strong color. The `.sheet` sets the theme variables again, so `bg-bg`, `bg-surface` and `border-line` keep working inside it. Pages without a tab use the Today page color.

### Neutral

- **Ground** (`ground`, #cedad2 light, #04211a dark): behind the tabs and the page.
- **Page** (`bg`): the page itself, and the fill of inputs and insets inside a panel. In dialogs it is #f3f6f0 light, #04211a dark.
- **Panel** (`surface`, #ffffff light, #114536 on a dark page, #0b3529 in dark dialogs): panels, menus and dialogs.
- **Line** (`line`, #cfdbc8 light, #2a5447 dark): borders, dividers and empty progress tracks.
- **Evergreen** (`fg`, #003d2e light, #f3f6f0 dark): main text.
- **Quiet** (`muted`, #3f6457 light, #a9c4b8 dark): secondary text.

### Status

Status tags use the same recipe in each hue: a 10% fill, a 30% border, and dark text in light or 300-shade text in dark. In light, rose and amber text use the 800 shade; sky and emerald use 700. On a 15% fill, use 800 for every hue. Lighter shades fall below 4.5:1 on their own tint.

- **Rose**: high priority, overdue and destructive actions.
- **Amber**: medium priority, paused and streaks above zero.
- **Sky**: low priority.
- **Emerald**: done and active.

The dashboard labels only high priority; the Tasks page labels every level.

Projects, tags and habits also carry a color chosen by the owner, shown as a small dot, progress bar or checked box.

### Named Rules

**The One Signal Rule.** Orange means press me or you are here. Never use it as decoration, and never use an area color for a button. The open tab shows where you are by joining the page, not with orange.

**The Color Plus Words Rule.** Status is never shown by color alone. Pair it with a label or an icon.

## Typography

**Display Font:** Changa 700, for `h1`, `h2`, dates and the logo name. It covers Latin and Arabic.
**Body Font:** IBM Plex Sans with IBM Plex Sans Arabic. Automatic fallback fonts stay off, because they contain Arabic letters and would be used before Plex Arabic.
**Mono Font:** the system monospace stack, for code and technical values only.

### Hierarchy

- **Display** (700, 48px, 30px on phones): the date on the dashboard.
- **Headline** (700, 36px, 30px on phones): page titles. Arabic headings need a looser line height, because the dots sit higher.
- **Title** (700, 20px): dashboard panel headings.
- **Body** (400 or 500, 14px): content, buttons, inputs and navigation. Long text uses a 1.625 line height.
- **Label** (500, 12px): metadata and counts.
- **Caption** (500, 11px): tags. This is the smallest size.

### Named Rules

**The Two Scripts Rule.** Every text style must work in Latin and Arabic. Owner content sets its own direction with `dir="auto"` or `bdi`.

**The Numbers Stay Put Rule.** Wrap counts such as "2 of 8 tasks" in `bdi`, and give number-only values `dir="ltr"`, so right-to-left does not reorder them. A title with `dir="auto"` is only as wide as its text, so it stays beside its icon.

## Layout

From top to bottom: a 64px top bar, the tabs, and one sheet that scrolls inside. The code is in `src/components/shell`.

- **Top bar** (`top-bar.tsx`): the logo, the pages without a tab, and the controls for every page. Below 1280px those pages move into a drawer, which Ctrl/Cmd + `\` also opens.
- **Tabs** (`area-tabs.tsx`): 48px tall, 64px when open. From 768px they stand on the sheet. On a phone they hang under it, near the thumb, and show only the symbol.
- **Sheet**: 64px round corner at the bottom on the start side. On a phone, 40px at the top on the end side.
- **Today**: tasks, habits, projects and notes sit straight on the sheet, split by lines and not by panels.

A new page either belongs to an area or goes in the top bar. Do not add a seventh tab: six is what fits under a thumb.

Page padding is 16px, then 32px from 640px.

- **Width:** content is centered at up to 1152px, 1280px for calendar, notes and projects, and 768px for reading and settings.
- **Grids:** one column by default. The dashboard becomes two columns at 1024px and the task board three at 768px. Projects use a 360px list beside the detail view from 1024px.
- **Rhythm:** 20px or 24px between sections, 20px inside panels, 8px between related controls, 4px to 6px between an icon and its text.
- **Breakpoints:** 640px, 768px, 1024px and 1280px.

### Named Rules

**The Mirror Rule.** Use logical properties (`ms`, `me`, `ps`, `pe`, `start`, `end`) for position and spacing. Directional icons flip in right-to-left.

## Elevation & Depth

Flat by default. Depth comes from flat color and two tones, Ground and Panel. Shadows are reserved for things that float above the page.

### Shadow Vocabulary

- **Notice** (`0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`): short messages above the page.
- **Menu** (`0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)`): menus and popovers.
- **Dialog** (`0 25px 50px -12px rgb(0 0 0 / 0.25)`): dialogs, the chat slide-over and a card being dragged.

Dialogs dim the page with `rgb(4 6 12 / 0.55)`, and the chat slide-over with `rgb(4 6 12 / 0.45)`.

### Named Rules

**The Floating Only Rule.** If it does not float above the page, it gets a border and no shadow.

## Shapes

One corner is round and three are square. The `rounded-md`, `rounded-lg`, `rounded-xl` and `rounded-2xl` classes do this through the `--corner-*` variables in `globals.css`, which also move the corner in right-to-left: 8px for tags, 12px for controls, 16px for insets, 32px for page panels. `rounded-full` is for counts, dots and progress bars. A dashed border marks an empty state or a place to add something.

## Motion

Quick, with a clean stop and no bounce. Nothing moves unless the owner did something or the app is loading. The timings are variables in `globals.css`.

- **The flip** (`--flip-time`, 280ms): on a language switch, the logo turns from L to lam and the round corners change side. Never on page load.
- **The stroke** (`--stroke-time`, 220ms): finishing something draws the tick as one line (`Tick`, `TaskCheck`), crosses the title (`strike`) and fills a habit day from the bottom (`fill-up`). Undoing plays it backwards.
- **The capture** (320ms, `flyToInbox`): a saved Quick Capture shrinks into the Inbox symbol.
- **The move** (260ms, `useSlidingRows`): when a finished task goes down the list, the rows slide to their new places.
- **The focus line** (`ProgressMark`): the logo fills while a focus session runs. A full logo means it is done.
- **The day closing** (420ms, `SunsetIcon`): the sun is up while the journal is being written, and sets once it is saved and the owner has left the text. It does not react to every autosave.
- **The right answer** (220ms): in a lesson, a correct choice fills from the bottom and a wrong one only gets a thicker outline. The code to copy is in `docs/lesson-blocks.md`, because lessons run in their own sandbox.
- **The thinking mark** (1.2s loop, `ThinkingMark`): while the assistant works, and on the login card when the server takes longer than 200ms. Never add a delay to show it. Nothing else loops.
- **Easing:** `--ease-stop`, except for the focus line, which is linear, and the thinking mark.
- With reduced motion, everything appears in its final state.

## Components

### Buttons

Compact and plain; the label does the work.

- **Primary:** Signal fill, `on-accent` 14px medium text, 40px tall, the 12px corner, 16px side padding. Hover uses Signal hover.
- **Secondary:** no fill and a Line border. Hover turns the border orange.
- **Soft:** 10% Signal fill, 30% Signal border and Readable Signal text. Used for AI actions.
- **Destructive:** rose text that gains a 10% rose fill on hover; a solid rose button confirms the action.
- **Icon:** a 40px square in the top bar, 32px inside panels, in Quiet. Pressed state uses a 15% Signal tint.
- **Compact:** 36px or 32px tall with 12px text, inside panels and toolbars.
- **Tap area:** a control that looks smaller than 44px, such as a checkbox or a small link, gets an invisible hit area of about 44px where there is room.
- **States:** keyboard focus shows a 2px Readable Signal outline, 2px away from the control. Disabled buttons drop to 60% opacity.

### Tags and chips

- **Tag:** the 8px corner, 11px or 12px medium text, 2px by 6px padding, using the status recipe or a neutral fill.
- **Count:** a full-round neutral pill in Quiet beside a heading.

### Panels

Panel fill, Line border, the 32px corner, 20px padding and no shadow. The heading row has a 16px icon, a 16px title, an optional count, and a small link at the end. Rows inside are split by Lines or use 12px insets with a Ground fill.

### Inputs

40px tall, Ground fill, Line border, the 12px corner, 12px side padding and 14px text. The border turns orange on focus. Errors appear as text below the field. The chat composer uses 16px text on phones.

### Navigation

Tabs use the display font at 18px with a 20px symbol. Links in the top bar are 40px tall; the current one has a Signal fill, `on-accent` text and `aria-current`. Drawer rows are 44px tall and use the same style. "Skip to content" is the first stop when tabbing.

### Dialogs

Native dialogs, up to 512px wide, placed 12% from the top, with the 16px corner and the Dialog shadow. They close on Escape or an outside click. Actions sit at the end, with the primary action last.

### Progress

An 8px full-round bar on a Line track, filled with Signal or the owner's chosen color, always beside its number. Leave it out when there is nothing to count. Width changes take 300ms.

### Loading

Skeletons keep the shape of the real page, with a slow shimmer. Pending navigation shows a 14px ring in the clicked row.

## Do's and Don'ts

### Do:

- **Do** use the theme variables (`bg`, `surface`, `line`, `fg`, `muted`, `accent`, `accent-fg`) so both themes stay correct.
- **Do** use Readable Signal for orange text, and keep text at 4.5:1 contrast or better in both themes.
- **Do** keep a visible focus indicator on every control.
- **Do** check each screen in left-to-right and right-to-left, in light and dark, and at phone width.
- **Do** use rose for errors and destructive actions.
- **Do** respect the reduced-motion setting. Keep transitions between 200ms and 300ms.

### Don't:

- **Don't** use gradients, glowing edges or glass effects.
- **Don't** put white text on Signal or on an area color.
- **Don't** round all four corners of a box.
- **Don't** add badges, confetti, mascots or loud streaks. A streak is a number and a small icon, and zero has no icon.
- **Don't** build crowded toolbars or heavy tables that feel like a corporate admin panel.
- **Don't** go above 48px, or use the pattern inside the app. It is for covers and link previews.
- **Don't** put shadows on panels, cards or anything else that sits on the page.
- **Don't** use text smaller than 11px.
