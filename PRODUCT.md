# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: the owner.** One person who runs their day in LifeOS: planning tasks, writing notes and a journal, tracking habits and following projects.
- **Secondary: people evaluating the owner's work.** They enter through guest mode, look around with sample data for a short time, and judge the quality of the product.

When the two conflict, the owner's daily use comes first.

## Product Purpose

LifeOS keeps notes, tasks, habits, a journal and projects in one place, with one view of today. It succeeds when the owner can run their day from it without switching apps, and when a guest quickly understands what it does and sees that it is well made.

## Positioning

- AI agents read and update the same data as the owner, through MCP, alongside the built-in AI chat.
- The owner holds the data: a local SQLite file that works with no login, or their own cloud database.
- Notes, tasks, habits, journal and projects share one app and one daily view.
- Arabic and English content are both first-class, in either page direction.

## Operating Context

- Runs locally, or deployed to Vercel with a Turso database behind a password.
- Main areas: dashboard, notes, tasks, projects, habits and journal, calendar, AI chat, settings.
- Data can change outside the open page, because AI agents write to the same database.
- Guest mode is optional. Each guest gets separate sample data that is temporary. AI chat, image uploads, backups and MCP are for the owner only.

## Capabilities and Constraints

- Existing stack: Next.js App Router, React, Tailwind CSS 4, Drizzle with SQLite/Turso, lucide-react icons.
- Interface text is in English. The owner can switch the page direction between LTR and RTL; content can be Arabic, English or mixed.
- Light and dark themes; dark is the default.
- Keyboard shortcuts and a command palette are part of the product.
- Phone screens must support daily tasks well, not only viewing.
- Undecided: whether to translate the interface into Arabic.

## Brand Commitments

- Name: LifeOS, written as one word.
- Logo: one shape that is an L in left-to-right and the Arabic lam in right-to-left (`src/components/logo.tsx`, `public/favicon.svg`; keep them in step). It flips with the page direction.
- Line: "One place, one day." / "مكان واحد، يوم واحد."

## Evidence on Hand

- Sample content used for guests: `src/db/sample.ts`.
- There are no testimonials, user numbers, press or case studies. Do not invent any.

## Product Principles

1. Daily use first: the owner's repeated tasks matter more than a guest's first impression.
2. One place, one day: areas connect to each other and to today instead of acting as separate apps.
3. The owner is in control: be clear about where data lives, what AI can change, and what cannot be undone.
4. Both directions are equal: a screen is not finished until it works in LTR and RTL.
5. Guests understand it unaided: guest mode explains itself and is honest about its limits.

## Accessibility & Inclusion

- Standard: WCAG 2.2 AA, with full keyboard use.
- Arabic and mixed-direction text must stay readable on every screen.
- Both themes must meet the standard.
- Respect the reduced-motion setting.
