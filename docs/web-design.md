# Web design checklist

Read this only when the task creates or restyles a web page or app screen. It is guidance: it adds no Stop block, changes no check or verdict, and is never a `--done` criterion by itself.

Ideas from [gemini-frontend-design](https://github.com/google-gemini/demolab/blob/19edd06/skills/gemini-frontend-design/SKILL.md) (google-gemini/demolab `19edd06`, Apache-2.0), reworded; the Korean section is Lazyel's own.

## What wins

1. The user's explicit style request.
2. The project's own rules, design system, tokens and components. Reuse them; do not start a second style.
3. This checklist, for whatever those two leave open.

A small fix to an existing screen stays small: do not redesign what was not asked about.

## Opening screen

- Decide what the visitor came to do, and show that first.
- Dashboards, tools, docs, search and news open on the content itself, with no marketing hero.
- A brand, product or event page may open with a hero: one message, a line or two of support, one action.

## Type and colour

- At most 2 font families. Line up figures with `font-variant-numeric: tabular-nums`, not a third font.
- At most 3 text sizes in the body; the page title and the brand name do not count. Separate levels by weight and colour before adding a size.
- Text contrast is at least 4.5:1, muted text and text on images included.
- Take colours from the subject: its product, material, place or existing brand. Beige with rust, or near-black with neon glow, needs a reason in the task.
- One accent colour for actions. Keep status colours for real status.

## Layout and copy

- One main action per section. For modes and filters use tabs, a segmented control or a select, not a wall of buttons.
- Group with space, a thin rule or a light tint. No cards inside cards.
- Start a section with its heading: no decorative label or badge above it.
- No LIVE dot without live data, and no 01/02 numbering unless the order matters.
- Write for the customer: what it does and what to do next. No slogans, filler or remarks about the design.
- Never invent an image URL. Use supplied files, an image you made and saved in the project, or inline SVG; otherwise no image.

## Motion

- Keep transitions around 150-250 ms, on named properties such as `opacity` and `transform`; no endless decorative loops.
- Honour `prefers-reduced-motion: reduce`. Content must be readable with no animation at all.

## Korean pages

- Set `lang="ko"` and use a font that has Hangul, such as Pretendard or Noto Sans KR, with a system fallback (`"Apple SD Gothic Neo", "Malgun Gothic", sans-serif`). A Latin-only font leaves Hangul to chance.
- `word-break: keep-all` so words do not split mid-line, with `overflow-wrap: anywhere` for long URLs and codes.
- Body `line-height` about 1.6 to 1.8; headings that wrap about 1.3.
- No negative `letter-spacing` on Hangul body text. Do not slant Hangul for emphasis; use weight.

## Before finishing

Look at real screenshots at desktop width and at 390x844, scrolled to the end, using a browser tool that is already there. Check for sideways scrolling, colliding elements, clipped text and buttons that wrap badly. Fix, then look again. If no screenshot was possible, say the screen was not looked at.
