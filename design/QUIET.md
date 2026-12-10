# Quiet: the Write design system

Quiet replaces the earlier square, hairline design. Its aim is simple: the page is the interface, and the controls come forward only when you reach for them.

The tokens are in [`src/styles/tokens.css`](../src/styles/tokens.css). The component styles are in [`src/styles/quiet.css`](../src/styles/quiet.css), which is loaded after `app.css` and `editor.css` and re-skins their structure.

## Principles

1. **Content first.** The title bar, outline and status bar take the page's own colour. Nothing frames the text.
2. **Tone, not lines.** Areas are separated by space and soft tonal steps (`--subtle`, `--muted`). Hairlines are kept only where they carry meaning, such as table cells and nested outline guides.
3. **Soft geometry.** Everything interactive is rounded on one scale.
4. **One accent, used sparingly.** The accent marks where you are (the current heading, an unsaved tab, a checked box) and the one primary action (Share). Selected tabs and menu rows use tone, not colour.
5. **Calm while typing.** The dock fades and sinks, and the status bar dims, while you type. Both return as soon as you move the pointer, or when one of their controls has keyboard focus.

## Controls

| Before | Quiet |
| --- | --- |
| A 24-button toolbar across the top | A floating **dock** at the bottom of the writing area with the everyday controls: outline, text style, bold, italic, underline, link, bullets, checklist, find and share |
| Strikethrough, highlight, size, numbered list, quote, code, image, table, undo and redo as separate buttons | One **+ menu** in the dock, grouped into Format, Blocks and Insert, with shortcuts shown |
| Logo, title bar, toolbar and status bar as separate bands | One quiet top bar; the status bar sits on the page with no border |
| Uppercase, letter-spaced section labels | Sentence-case labels in one style |
| Square segmented controls, square switches | A soft track with a raised thumb, and round pill switches |

## Themes

The internal keys stay the same, so saved settings and the native window border keep working.

| Name | Key | Character | Page | Ink | Secondary ink |
| --- | --- | --- | --- | --- | --- |
| Cloud | `light` | Neutral paper white | `#fafaf8` | `#1c1c1a` | `#67675f` |
| Sand | `paper` | Warm oat, serif by default | `#f4efe6` | `#2b261f` | `#6b6253` |
| Graphite | `dark` | True neutral charcoal | `#161616` | `#ededeb` | `#9d9d97` |
| Midnight | `ink` | Deep blue night, serif by default | `#0e1220` | `#e1e6f2` | `#8f99b0` |

**Accents:** Mono (`ink`), Blue (`main`), Coral (`rose`), Sage (`teal`) and Violet (`orchid`). Each is retuned for every theme: `--brand` (fill), `--brand-text` (text on the page), `--brand-tint` (wash) and `--on-brand` (text on a fill).

Body text (`--ink`) is at least 12:1 against the page, and secondary text (`--ink2`) at least 4.8:1. `--ink3` is for decoration only, such as icons, shortcut hints and placeholders.

## Tokens

| Token | Value | Used for |
| --- | --- | --- |
| `--r-xs` | 4px | Chips, `kbd`, inline code |
| `--r-sm` | 7px | Icon buttons, menu rows, tabs |
| `--r-md` | 10px | Fields, buttons, code blocks, cards |
| `--r-lg` | 14px | Popovers, the dock, the find bar |
| `--r-xl` | 18px | Dialogs and the command palette |
| `--r-pill` | full | Switches, toasts, settings tabs |
| `--sp-1` … `--sp-6` | 4, 8, 12, 16, 24, 32px | Spacing |
| `--dur` / `--dur-slow` | 160 / 280ms | Hover and press / fades |
| `--ease` | `cubic-bezier(.2,.7,.2,1)` | All motion |
| `--page` `--surface` `--raised` `--subtle` `--muted` | per theme | The page, surfaces, floating layers, wells, hover |
| `--shadow-card` `--shadow-raised` `--shadow-float` | per theme | Selected chips, menus, the dock and dialogs |

Reduced motion turns off every fade and slide.
