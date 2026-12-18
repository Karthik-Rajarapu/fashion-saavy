# Fashion Saavy — Visual identity

> Authoritative for **how Fashion Saavy looks**: direction, design tokens, type and image rules. Interaction and layout behavior live in [UX.md](UX.md).
>
> **Status:** decided, not yet implemented. The app still uses an earlier palette and system fonts (`apps/mobile/src/ui/tokens.ts`).

## Direction: "Desi modern, restrained"

- Modern, not ornamental. Screens have **no paisley, mandala or textile motifs**. Indian warmth comes from colour and type.
- It must suit western, fusion and Indian outfits equally. The garments are the loudest thing on the screen.

## Colour tokens

Components use **named semantic tokens only**, never hard-coded hex values. These are starting values and may be tuned.

| Token | Starting value | Use |
|---|---|---|
| `surface` | `#FBF6EC` (ivory) | Screen background |
| `accent` | `#7B2D3A` (deep maroon) | Primary actions and emphasis |
| `text-primary` | `#3A1520` | Headings and body text |
| `text-secondary` | To be set | Supporting text |
| `chip-bg` | `#F3E1C2` (marigold tint) | Chips and highlights |
| `chip-text` | `#6B3A10` | Text on `chip-bg` |

- Add further tokens (borders, text on accent, error) as components need them.
- Text keeps at least 4.5:1 contrast with its background. The values above pass: `text-primary` on `surface` is 14.9:1, `accent` on `surface` is 8.6:1, and `chip-text` on `chip-bg` is 7.3:1.
- `chip-bg` is close to `surface` (1.2:1), so a chip's selected state needs more than the tint, such as a border, an icon or a text change.
- **Light mode only in V1.** Tokens are named by role so a dark theme can be added later without changing components.

## Type

| Use | Typeface |
|---|---|
| Headings | **DM Serif Display** |
| Body and UI | **Manrope** |

Both are Google Fonts under the SIL Open Font License, and they ship inside the app. DM Serif Display has a single weight, so don't apply bold to it.

## Image rules

These apply to onboarding vibe images, case studies and other inspiration images.

- Use **flat-lay collages we shoot ourselves**, with our own clothes and our own cutout pipeline, so they match how the app shows the user's outfits.
- **No stock photos, no AI-generated images and no faces.**
