# Fashion Saavy — Onboarding

> Authoritative for the **style questionnaire** and the **Style Profile summary** it produces. Where they sit in the first-run journey is in [UX.md](UX.md), and the age step that comes before them is in [PRODUCT.md](PRODUCT.md#sign-in-and-minimum-age).

## Questionnaire

Nine screens, about 2–3 minutes. Progress is shown and the user can always go back. Screens 1–2 are required, and screens 3–9 can be skipped. Retaking the questionnaire uses the same screens.

| # | Question | Input | Options |
|---|---|---|---|
| 1 | Which section do you usually shop from? | Pick one | Menswear · Womenswear · Both |
| 2 | What do you dress for most? | Pick any | The [shared occasion list](PRODUCT.md#occasions-v1), also used for garment tags and by the Stylist |
| 3 | Pick the vibes that feel like you | Image grid, up to 3 | Minimal · Streetwear · Smart/Classic · Korean · Sporty/Athleisure · Traditional · Fusion · Y2K · Boho · Edgy |
| 4 | This or that | One pick per pair | Relaxed / Fitted · Neutrals / Colour · Plain / Prints · Layered / Simple · Western / Indian |
| 5 | How do you like things to fit? | Pick one | Oversized · Relaxed · Regular · Slim |
| 6 | Colours | Colour chips | Tap to love, long-press to avoid |
| 7 | Comfort or statement? | Slider | Comfort ↔ Statement |
| 8 | Weather where you are | Pick one | Hot & humid · Hot & dry · Mild · Cold |
| 9 | What do you want help with? | Pick any | Look more put-together · Stop repeating outfits · Experiment more · Dress for occasions |

- **No body-type, height or weight questions** in V1.
- Vibe images follow the [image rules](VISUAL.md#image-rules).
- Long-press and the slider need an equivalent that works with screen readers, and loved and avoided colours must differ by more than colour (see [UX.md](UX.md#platform--accessibility-direction)).

## Style Profile summary

The summary is what the user sees at the end of onboarding and on Profile.

| Part | Content | Source |
|---|---|---|
| Style name | 2–4 words | AI |
| Description | 1–2 sentences, in the second person | AI |
| Vibe tags | The vibes they picked | Answers |
| Colours | Loved and avoided swatches | Answers |
| Fit & silhouette | One line | Answers |
| Contexts | What they dress for | Answers |
| Goal | What they want help with | Answers |
| Call to action | "Add your first garments" (end of onboarding) | Fixed |

- **Structured parts are derived from the answers by fixed rules**, with no AI. A part whose question was skipped is left out, never guessed.
- **AI writes only the style name and description**, through the `summarizeStyleProfile` port ([ARCHITECTURE.md §7](ARCHITECTURE.md#7-ai-integration-boundary)). If it fails or its output is invalid, a template based on the answers is used instead, so onboarding never waits on AI.
- **Tone:** warm, short, no jargon, and no AI or model language.
- **No scores, percentages or "style DNA" numbers.**
