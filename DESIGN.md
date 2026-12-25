---
name: LifeOS
description: A calm, dense personal workspace for notes, tasks, habits, journal and projects.
colors:
  accent: "#5d5fee"
  accent-hover: "#4f46e5"
  accent-fg: "#4f46e5"
  accent-fg-dark: "#a5b4fc"
  bg: "#f8fafc"
  bg-dark: "#0b0d14"
  surface: "#ffffff"
  surface-dark: "#121521"
  line: "#e2e8f0"
  line-dark: "#1f2436"
  fg: "#0f172a"
  fg-dark: "#e6e9f2"
  muted: "#526077"
  muted-dark: "#98a2b8"
typography:
  display:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.333
    letterSpacing: "-0.025em"
  subhead:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  dialog-title:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.556
  title:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.429
  label:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.333
  caption:
    fontFamily: "Inter, IBM Plex Sans Arabic, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.333
rounded:
  key: "4px"
  tag: "6px"
  control: "8px"
  inset: "12px"
  panel: "16px"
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
    textColor: "#ffffff"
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
    textColor: "{colors.accent-fg}"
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

**Creative North Star: "The Quiet Control Room"**

LifeOS shows a whole day at a glance. It is calm, dense and precise: slate surfaces, thin borders, compact controls, and one indigo signal that marks what is active or can be acted on. Nothing competes with the owner's own content.

Order comes from alignment, borders and small steps in tone, not from decoration. Each panel answers one question, and the same control looks the same in every area. Status color appears only when it carries meaning.

It is not a flashy AI product, a gamified habit app, a corporate admin panel or a marketing page. It stays personal by being quiet and exact.

**Key Characteristics:**
- Flat panels with thin borders on a slightly different background
- One indigo accent over slate neutrals
- Compact type, mostly 12px and 14px
- Light and dark themes with the same structure
- Layouts that mirror fully between left-to-right and right-to-left

## Colors

Cool slate neutrals with a single indigo signal. Frontmatter names ending in `-dark` are the dark-theme values of the same CSS variable; accent and accent-hover are shared by both themes.

### Primary

- **Signal Indigo** (`accent`, #5d5fee): primary button fills, progress bars, focus outlines and hovered control borders.
- **Pressed Indigo** (`accent-hover`, #4f46e5): the hover fill of primary buttons.
- **Readable Indigo** (`accent-fg`, #4f46e5 light, #a5b4fc dark): indigo text and icons, including active navigation. Use it instead of Signal Indigo for text.
- **Indigo tints**: indigo-500 (#6366f1) at 10% for hover and soft actions, 15% for selected items. It is a fill only; white text on it does not reach 4.5:1.

### Neutral

- **Desk** (`bg`, #f8fafc light, #0b0d14 dark): the page background, and the fill of inputs and insets inside a panel.
- **Panel** (`surface`, #ffffff light, #121521 dark): panels, sidebar, top bar, menus and dialogs.
- **Hairline** (`line`, #e2e8f0 light, #1f2436 dark): borders, dividers and empty progress tracks.
- **Ink** (`fg`, #0f172a light, #e6e9f2 dark): main text.
- **Quiet Ink** (`muted`, #526077 light, #98a2b8 dark): secondary text, inactive navigation and icons.

### Status

Status tags use the same recipe in each hue: a 10% fill, a 30% border, and dark text in light or 300-shade text in dark. In light, rose and amber text use the 800 shade; sky and emerald use 700. On a 15% fill, use 800 for every hue. Lighter shades fall below 4.5:1 on their own tint.

- **Rose**: high priority, overdue and destructive actions.
- **Amber**: medium priority, paused and streaks above zero.
- **Sky**: low priority.
- **Emerald**: done and active.

The dashboard labels only high priority; the Tasks page labels every level.

Projects, tags and habits also carry a color chosen by the owner, shown as a small dot, progress bar or checked box.

### Named Rules

**The One Signal Rule.** Indigo means active, selected or actionable. Never use it as decoration.

**The Color Plus Words Rule.** Status is never shown by color alone. Pair it with a label or an icon.

## Typography

**Body Font:** Inter, with IBM Plex Sans Arabic for Arabic text and system-ui as the fallback. Inter's automatic fallback font stays off, because it contains Arabic letters and would be used before Plex.
**Mono Font:** the system monospace stack, for code and technical values only.

One family does everything. Hierarchy comes from weight and small size steps, so screens stay dense without becoming loud.

### Hierarchy

- **Display** (600, 30px, 1.2, -0.025em): the note title from the 640px breakpoint; 24px below it.
- **Headline** (600, 24px, -0.025em): page titles, headline numbers, and the dashboard greeting from 640px; the greeting is 20px below it.
- **Subhead** (600, 20px, -0.025em): headings inside a detail view.
- **Dialog title** (600, 18px): dialogs and empty states.
- **Title** (600, 16px): panel headings.
- **Body** (400 or 500, 14px): content, buttons, inputs and navigation. Long text uses a looser 1.625 line height.
- **Label** (500, 12px): metadata, counts and compact controls.
- **Caption** (500, 11px): tags and dense metadata. This is the smallest size.

### Named Rules

**The Two Scripts Rule.** Every text style must work in Inter and IBM Plex Sans Arabic. Owner content sets its own direction with `dir="auto"` or `bdi`.

**The Numbers Stay Put Rule.** Wrap counts such as "2 of 8 tasks" in `bdi`, and give number-only values `dir="ltr"`, so right-to-left does not reorder them. A title with `dir="auto"` is only as wide as its text, so it stays beside its icon.

## Layout

A fixed sidebar and a 56px top bar frame one scrolling content area. On small screens the sidebar becomes a drawer up to 288px wide. Page padding is 16px, then 32px from 640px.

- **Width:** content is centered at up to 1152px, 1280px for calendar, notes and projects, and 768px for reading and settings.
- **Grids:** one column by default. The dashboard becomes two columns at 1024px and the task board three at 768px. Projects use a 360px list beside the detail view from 1024px.
- **Rhythm:** 20px or 24px between sections, 20px inside panels, 8px between related controls, 4px to 6px between an icon and its text.
- **Breakpoints:** 640px, 768px, 1024px and 1280px.

### Named Rules

**The Mirror Rule.** Use logical properties (`ms`, `me`, `ps`, `pe`, `start`, `end`) for position and spacing. Directional icons flip in right-to-left.

## Elevation & Depth

Flat by default. Depth comes from two tones, Desk and Panel, separated by a Hairline border. Shadows are reserved for things that float above the page.

### Shadow Vocabulary

- **Notice** (`0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`): short messages above the page.
- **Menu** (`0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)`): menus and popovers.
- **Dialog** (`0 25px 50px -12px rgb(0 0 0 / 0.25)`): dialogs, the chat slide-over and a card being dragged.

Dialogs dim the page with `rgb(4 6 12 / 0.55)`, and the chat slide-over with `rgb(4 6 12 / 0.45)`.

### Named Rules

**The Floating Only Rule.** If it does not float above the page, it gets a border and no shadow.

## Shapes

Corners get rounder as the container gets larger: 4px for keyboard keys, 6px for tags, 8px for controls, 12px for insets and dialogs, 16px for page panels. Full rounding is for counts, chips, dots and progress bars. Borders are 1px. A dashed border marks an empty state or a place to add something.

## Components

### Buttons

Compact and plain; the label does the work.

- **Primary:** Signal Indigo fill, white 14px medium text, 40px tall, 8px corners, 16px side padding. Hover uses Pressed Indigo.
- **Secondary:** no fill and a Hairline border. Hover turns the border indigo.
- **Soft:** 10% indigo fill, 30% indigo border and Readable Indigo text. Used for AI actions.
- **Destructive:** rose text that gains a 10% rose fill on hover; a solid rose button confirms the action.
- **Icon:** a 40px square in the top bar, 32px inside panels, in Quiet Ink. Pressed state uses a 15% indigo tint.
- **Compact:** 36px or 32px tall with 12px text, inside panels and toolbars.
- **Tap area:** a control that looks smaller than 44px, such as a checkbox or a small link, gets an invisible hit area of about 44px where there is room.
- **States:** keyboard focus shows a 2px Signal Indigo outline, 2px away from the control. Disabled buttons drop to 60% opacity.

### Tags and chips

- **Tag:** 6px corners, 11px or 12px medium text, 2px by 6px padding, using the status recipe or a neutral fill.
- **Count:** a full-round neutral pill in Quiet Ink beside a heading.

### Panels

Panel fill, Hairline border, 16px corners, 20px padding and no shadow. The heading row has a 16px icon, a 16px title, an optional count, and a small link at the end. Rows inside are split by Hairlines or use 12px insets with a Desk fill.

### Inputs

40px tall, Desk fill, Hairline border, 8px corners, 12px side padding and 14px text. The border turns indigo on focus. Errors appear as text below the field. The chat composer uses 16px text on phones.

### Navigation

40px rows with a 20px icon and 14px medium text. Inactive rows use Quiet Ink. The current row has a 15% indigo tint, Readable Indigo text and `aria-current`. The collapsed sidebar shows icons only and keeps labels for screen readers. "Skip to content" is the first stop when tabbing.

### Dialogs

Native dialogs, up to 512px wide, placed 12% from the top, with 12px corners and the Dialog shadow. They close on Escape or an outside click. Actions sit at the end, with the primary action last.

### Progress

An 8px full-round bar on a Hairline track, filled with indigo or the owner's chosen color, always beside its number. Leave it out when there is nothing to count. Width changes take 300ms.

### Loading

Skeletons keep the shape of the real page, with a slow shimmer. Pending navigation shows a 14px ring in the clicked row.

## Do's and Don'ts

### Do:

- **Do** use the theme variables (`bg`, `surface`, `line`, `fg`, `muted`, `accent`, `accent-fg`) so both themes stay correct.
- **Do** use Readable Indigo for indigo text, and keep text at 4.5:1 contrast or better in both themes.
- **Do** keep a visible focus indicator on every control.
- **Do** check each screen in left-to-right and right-to-left, in light and dark, and at phone width.
- **Do** use rose for errors and destructive actions.
- **Do** respect the reduced-motion setting. Keep transitions between 200ms and 300ms.

### Don't:

- **Don't** use purple gradients, glowing edges or glass effects.
- **Don't** add badges, confetti, mascots or loud streaks. A streak is a number and a small icon, and zero has no icon.
- **Don't** build crowded toolbars or heavy tables that feel like a corporate admin panel.
- **Don't** use oversized headings or decoration inside the app. 30px is the largest text.
- **Don't** put shadows on panels, cards or anything else that sits on the page.
- **Don't** use text smaller than 11px.
