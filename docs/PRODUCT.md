# Fashion Saavy — Product

> Authoritative for **what** Fashion Saavy is and **why**. Experience details live in [UX.md](UX.md), the questionnaire and style summary in [ONBOARDING.md](ONBOARDING.md), the look in [VISUAL.md](VISUAL.md), and technical design in [ARCHITECTURE.md](ARCHITECTURE.md).

## Vision

Fashion Saavy is a wardrobe-first AI personal stylist for students and young adults. It learns the user's personal style and their actual wardrobe, then helps them discover, create, refine and eventually try on outfits.

> Fashion Saavy should understand the person before it recommends the outfit.

Success is a user saying: *"It actually understands what I like and what I own."*

## Target user

Students and young adults, **aged 18 or over** (see [Sign-in and minimum age](#sign-in-and-minimum-age)), who:

- care about how they look and want to improve their personal style
- own a small-to-moderate wardrobe
- want practical styling, not professional fashion consulting
- are comfortable with AI-powered consumer apps

The initial context is Indian students and young adults. The product model must not be restricted to India.

## Problem

Users usually have clothes, but they can't reliably turn them into outfits they feel good in. They don't need more clothes:

- "I don't know what suits me."
- "I have clothes but don't know how to combine them."
- "I keep repeating the same outfits."
- "I see looks online but can't adapt them to myself."
- "Fashion advice is generic. It doesn't know me."

## Core product experience

One continuous loop matters more than the number of features:

```text
Understand my style → Add my wardrobe → Ask for an outfit → Get a personal outfit
      → Refine it → Give feedback / wear it → Better recommendations next time ↺
```

## Product concepts

| Concept | Definition |
|---|---|
| **Style Profile** | The user's persistent fashion identity, established through an onboarding questionnaire ([ONBOARDING.md](ONBOARDING.md)). It is presented as a **summary**, not as raw answers. A fundamental change means **retaking the questionnaire**, not editing the identity casually. |
| **Wardrobe** | The user's digital library of **garments** they own. Each garment has a category and type ([taxonomy](#garment-taxonomy-v1)) and structured [attributes](#garment-attributes-v1). AI proposes the attributes and the user confirms or corrects them. **User-confirmed data is authoritative.** A garment is assumed to fit the user unless the user says otherwise. |
| **Stylist** | The core intelligence. It combines **Style Profile + Wardrobe + Context + Feedback** into complete outfits from garments the user owns, explains why each outfit works, and supports **refinement**. |
| **Outfit** | A coherent combination of the user's garments with a short styling rationale. It is shown as a flat-lay collage of the user's own garments, not as a generated image. |
| **Refinement** | Changing part of an outfit ("keep everything, change the pants") without regenerating the whole thing. |
| **Feedback** | Lightweight signals on outfits: **Love**, **Okay**, **Not for me**, **Worn**. Feedback improves future recommendations. See [Feedback rules](#feedback-rules). |
| **Saved Outfit** | A temporary, practical reference rather than an archive. It is kept **30 days** by default, can be extended to a **maximum of 45 days**, and the user is reminded **inside the app** from **about one week before it expires**. There are no push or email reminders in V1. |
| **Inspiration** | Home content built around **style case studies** that teach *why* a look works. They are about style ideas, not people. See [Inspiration content](#inspiration-content). |
| **Try-On** | A camera-based AR experience launched from an outfit. It is closer to an advanced fashion filter than to photorealistic virtual try-on, and it is kept separate from the Stylist. |

## V1 scope

The first release must prove the core loop end to end:

1. Sign-in with an 18+ age check, then onboarding questionnaire → Style Profile summary
2. Wardrobe capture from photos, with background removal, AI attribute extraction and user confirmation (**clothing only**)
3. Stylist: outfits generated from the user's own wardrobe, with optional context and a rationale
4. Refinement of individual garments within an outfit
5. Feedback (Love / Okay / Not for me / Worn) that affects later recommendations
6. Saved Outfits with expiry, extension and in-app reminders
7. Home with personalized inspiration and about 20 style case studies
8. Profile showing the style summary, with an option to retake the questionnaire

**Try-On** is a major product capability, but it comes after the core loop works. V1 must not depend on it, and it must not block the loop. See [ARCHITECTURE.md](ARCHITECTURE.md#9-try-on--vision-boundary).

## Sign-in and minimum age

- **Sign-in:** Google on Android and iOS, plus Sign in with Apple on iOS only. There is no email/password, phone OTP or email OTP in V1.
- **Minimum age: 18.** India's DPDP Act treats anyone under 18 as a child. It requires verifiable parental consent (enforceable from May 2027) and restricts tracking and behavioural monitoring, which conflicts with how the Stylist learns.
- **Age check:** a self-declared date of birth, asked once at sign-up. The wording is neutral and doesn't reveal the cutoff. Someone under 18 is politely turned away, and no account or data is created.
- **The date of birth is never stored.** We keep only the time the age was confirmed.
- There is no ID or DigiLocker verification in V1.

## Garment taxonomy (V1)

There are two levels: **category**, which is also the outfit slot, and **type**. Every category also has the type "Other".

| Category | Types |
|---|---|
| **Top** | T-shirt, Shirt, Polo, Top/Blouse, Crop top, Tank top, Sweater, Sweatshirt, Hoodie, Kurta/Kurti, Ethnic blouse |
| **Bottom** | Jeans, Trousers, Chinos, Cargo pants, Joggers/Track pants, Shorts, Skirt, Leggings, Palazzo, Salwar/Churidar, Dhoti pants |
| **One-piece** | Dress, Jumpsuit, Dungarees, Saree, Lehenga set |
| **Layer** | Jacket, Denim jacket, Blazer, Overshirt/Shacket, Cardigan, Coat, Nehru jacket, Shrug |
| **Drape** | Dupatta, Stole/Scarf |

- **Outfit composition:** (Top + Bottom) **or** One-piece is required. One Layer and one Drape are each optional. A One-piece that is worn with a top (Saree, Dungarees) may also take one Top, such as a blouse with a saree or a T-shirt under dungarees.
- **Indian wear is not a separate category.** Each garment has a `style` attribute instead: western, indian or fusion.
- Categories are gender-neutral.
- **Excluded in V1:** shoes, accessories (bags, jewellery, watches, belts, caps), innerwear, nightwear and swimwear.

### Garment attributes (V1)

Every attribute is optional. The user fills in what they know, and AI suggestions only fill empty fields.

| Attribute | Values |
|---|---|
| Style | Western · Indian · Fusion |
| Main colour, second colour | White · Cream · Beige · Brown · Black · Grey · Navy · Blue · Denim blue · Sky blue · Teal · Green · Olive · Mustard · Orange · Rust · Red · Maroon · Pink · Peach · Plum · Gold · Silver · Multicolour. The second colour is only for a piece where one stands out. |
| Pattern | Solid · Print |
| Fit | Relaxed · Regular · Fitted |
| Length | Hip · Mid-thigh · Knee · Calf. Tops and One-pieces only. |
| Fabric | Cotton · Linen · Denim · Silk · Wool · Synthetic · Blend · Not sure |
| Fabric weight | Light · Medium · Heavy |
| Formality | 1 (very casual) to 5 (formal) |
| Occasions | Any of the [occasions](#occasions-v1) |

- **Confirmed tags:** a garment's tags are confirmed once the user saves them. Until then a garment may have no category, for example one moved from the old Ethnic category.

### Occasions (V1)

One list is shared by the questionnaire ([screen 2](ONBOARDING.md#questionnaire)), garment tags and the Stylist: Hanging out · College day · Lab day · College fest · Ethnic day · Date/dinner · Festival · Family function · Interview.

## Feedback rules

- **Rating** (Love / Okay / Not for me): an outfit revision has one current rating. The user can change it, and the latest wins.
- **Worn** is independent of the rating and can be combined with it (for example, Worn + Not for me). It can be recorded many times, but at most once per outfit per day. The date defaults to today, and the user can pick a recent past date. It can be undone.
- **Reasons:** after Not for me, the user may say why. This is optional and uses fixed choices only, with no free text: Colours don't work · Fit feels off · Too formal · Too casual · Not my style · Wouldn't pair these.
- **Signal strength:** Worn is the strongest signal because it shows the outfit was actually used. Repeat wears are stronger still, and Worn + Love is the highest.
- **Repetition:** Worn also tells us when each garment was last worn. If the user's goal is "Stop repeating outfits", the Stylist can avoid recently worn pieces.

## Inspiration content

- Case studies are about style **ideas**, such as "The Korean campus look" or "Kurta + denim, done right". V1 uses **no celebrity or creator names or photos**. Indian courts actively protect celebrities' personality and publicity rights (name, image, likeness), and photos are the photographer's copyright.
- Each case study has a hero collage, three short "why it works" principles, style tags used to personalize Home, and a "Try this with my wardrobe" action that opens the Stylist.
- Images are our own flat-lay collages ([VISUAL.md](VISUAL.md#image-rules)).
- Our team writes the content, and it ships with the product. There is no admin panel or CMS in V1.
- **Launch target:** about 20 case studies across the 10 vibes in the questionnaire and the common contexts.

## Non-goals (initial product)

- **No shopping or e-commerce-first experience.** There is no marketplace, and the product does not push users to buy.
- **No generated outfit photography** as the main way outfits are shown.
- **No shoes or accessories** in the V1 wardrobe ([full exclusions](#garment-taxonomy-v1)). Shoes may come later.
- **No celebrity or creator content.** Inspiration teaches principles.
- **No notifications** (push or email) in V1.
- **No shareable style card** in V1.
- **No silent AI changes** to user-confirmed wardrobe or style data.
- **No photorealistic virtual try-on.**

## Product principles

1. Wardrobe-first: recommend from what the user owns.
2. Personal over generic: every recommendation reflects this user's profile, wardrobe and history.
3. AI proposes, the user decides. Confirmed user data always wins.
4. Every outfit can be explained. The user should understand why it was suggested.
5. Prefer interaction and feedback over configuration.
6. Visually aspirational but practically useful.
7. Build the core loop before widening the feature set. Don't build features that have no user problem behind them.
8. AI supports the user's style identity. It does not replace it.

## Possible later additions

These are not in V1. Don't build towards them without a product decision.

- Push reminders for saved outfits
- A shareable style card
- Creator features, only with the creator's written consent and their own photos

## Success signals

Users complete onboarding, build a usable wardrobe, request several outfits, refine outfits instead of rejecting them outright, mark outfits as **Worn**, and see recommendations line up with their preferences over time.

## Open product questions

These are not yet decided. Don't invent answers for them in code; raise them instead.

- **Apple accounts on Android:** someone who signs up with Apple on an iPhone has no way to sign in on Android. Is that acceptable for V1?
- **Backdating Worn:** how many days back counts as a "recent" date?
