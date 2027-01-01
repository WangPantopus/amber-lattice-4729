@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * Every Pantopus design-system color token, as a Compose [Color].
 *
 * Mirrors `design_system/colors_and_type.css`. Feature code MUST reference
 * these names (or [PantopusTheme] / [LocalPantopusTokens]) rather than
 * building [Color] instances from raw hex — PRs with `Color(0xFF...)` outside
 * this file will be rejected.
 */
@Suppress("TooManyFunctions", "MagicNumber")
object PantopusColors {
    // Primary (sky)
    /**
     * Primary 25 — `#F8FBFF`. Off-white tinted background; sits between
     * [appSurface] and [primary50]. Used for the unread-row tint in
     * notifications and any "barely there" primary surface that needs to
     * read as inert against a clean white tab strip.
     */
    val primary25 = Color(0xFFF8FBFF)
    val primary50 = Color(0xFFF0F9FF)
    val primary100 = Color(0xFFE0F2FE)
    val primary200 = Color(0xFFBAE6FD)
    val primary300 = Color(0xFF7DD3FC)
    val primary400 = Color(0xFF38BDF8)
    val primary500 = Color(0xFF0EA5E9)
    val primary600 = Color(0xFF0369A1)
    val primary700 = Color(0xFF075985)
    val primary800 = Color(0xFF075985)
    val primary900 = Color(0xFF0C4A6E)

    // Semantic
    //
    // Label/fill inks, darkened from the 600-weight hues
    // (#059669 / #D97706 / #DC2626 / #0284C7), which failed AA in BOTH of
    // the roles they carry: as a label on their own *Light chip they read
    // 2.56:1 to 3.34:1, and as a solid fill under white text 3.19:1 to
    // 4.83:1. The app renders light-only, so unlike the web — where one
    // value cannot serve both roles across two themes — darkening fixes
    // both at once. Chip ratios are now 4.84 / 5.02 / 5.13 / 5.70 and
    // white-on-fill 5.48 / 6.26 / 7.43 / 7.56, across ~1,760 call sites.
    val success = Color(0xFF047857)
    val successLight = Color(0xFFD1FAE5)
    val successBg = Color(0xFFF0FDF4)
    val warning = Color(0xFF9A4A08)
    val warningLight = Color(0xFFFDE68A)
    val warningBg = Color(0xFFFFFBEB)

    /**
     * Warning-card title text — `#92400E` (Tailwind amber-800). The design's
     * amber cards (weekly-hours `WarningCard`, block-time `ConflictCard` link)
     * set their heading in this deeper amber, not the [warning] icon accent.
     */
    val warningStrong = Color(0xFF92400E)

    /**
     * Warning-card body text — `#78350F` (Tailwind amber-900). Pairs with
     * [warningStrong] on [warningBg] surfaces.
     */
    val warningDeep = Color(0xFF78350F)
    val error = Color(0xFFA81A1A)
    val errorLight = Color(0xFFFECACA)
    val errorBg = Color(0xFFFEF2F2)
    val info = Color(0xFF075985)
    val infoLight = Color(0xFFBAE6FD)
    val infoBg = Color(0xFFF0F9FF)

    // Identity pillars
    // The verification check inside the brand mark's window. Pinned to the
    // brand green and deliberately NOT `home`: that token darkened to
    // #15803D so labels clear AA on the homeBg chip (3.00:1 before), and
    // the mark must stay on-brand. As a meaningful graphic the bar is 3:1,
    // and #16A34A on the white window reads 3.35:1.
    val brandCheck = Color(0xFF16A34A)

    // Identity labels darkened from #0284C7 / #16A34A, which read 3.36:1
    // and 3.00:1 on their own personalBg / homeBg chips. Now 4.86 and 4.57,
    // and white-on-fill improves from 4.10/3.30 to 5.93/5.02.
    val personal = Color(0xFF0369A1)
    val personalBg = Color(0xFFDBEAFE)
    val home = Color(0xFF15803D)
    val homeBg = Color(0xFFDCFCE7)

    /**
     * Home identity dark — `#15803D`. Tailwind green-700; dark stop for
     * home-tinted ceremonial banners (A21.2 local profile, P2 ceremonial
     * unboxing).
     */
    val homeDark = Color(0xFF15803D)
    val business = Color(0xFF7C3AED)
    val businessBg = Color(0xFFF3E8FF)

    /**
     * Business identity dark — `#5B21B6`. Tailwind violet-700; dark stop
     * for business-tinted ceremonial banners.
     */
    val businessDark = Color(0xFF5B21B6)

    /**
     * The business color on a dark theme — `#A78BFA` on `#221833` (Plans with businesses, board P1): the business
     * shape, its badge and "Verified business" when the app is dark.
     */
    val businessOnDark = Color(0xFFA78BFA)
    val businessBgDark = Color(0xFF221833)

    /** A rise ("↑ 24%") on a dark theme: the success green lifted to read on `appSurfaceDark` (Business Insights). */
    val successOnDark = Color(0xFF4ADE80)

    /** A fall ("↓ 12%") on a dark theme: the error red lifted to read on `appSurfaceDark` (Business Insights). */
    val errorOnDark = Color(0xFFF87171)

    /**
     * Warm-amber identity pillar — `#B45309`. The "porch tone" accent for
     * support-train and other warm-tinted wizards (A12.11). Tailwind
     * amber-700; pairs with [warmAmberBg] for chips, selected-state
     * backgrounds, and the wizard progress rail / CTA when
     * `WizardIdentity == Warm`.
     */
    val warmAmber = Color(0xFFB45309)

    /**
     * Warm-amber identity background — `#FEF3C7`. Tailwind amber-100; the
     * soft fill paired with [warmAmber] (identity chips, active rows,
     * dashed callouts in the support-train wizard).
     */
    val warmAmberBg = Color(0xFFFEF3C7)

    /**
     * Warm-amber card fill — `#FFFBEB`. Tailwind amber-50; the Calendarly hub
     * frames' `warningSoft` (paused banner surface). Softer than [warmAmberBg],
     * which those frames reserve for icon tiles.
     */
    val warmAmberSoft = Color(0xFFFFFBEB)

    /**
     * Warm-amber border — `#FDE68A`. Tailwind amber-200; the Calendarly hub
     * frames' `warningBorder` (paused pill + banner outlines around [warmAmber]).
     */
    val warmAmberBorder = Color(0xFFFDE68A)

    // T6.0b — Magic Task lavender quartet. Signals AI-resolved metadata
    // on My tasks V2 rows and the Magic ingest FAB on Mailbox-A17 root.
    // Distinct from the primary sky so users can tell automated chrome
    // from interactive primary surfaces.
    /** Magic violet — `#6D28D9`. Archetype overline, sparkles glyph, magic FAB overlay foreground. */
    val magic = Color(0xFF6D28D9)

    /** Magic background — `#EDE9FE`. Lavender fill for empty-state illustration discs + Magic gradient tile. */
    val magicBg = Color(0xFFEDE9FE)

    /** Magic soft background — `#F5F3FF`. Off-white lavender; pairs with [magicBg] for radial gradients. */
    val magicBgSoft = Color(0xFFF5F3FF)

    /** Magic border — `#DDD6FE`. Hairline border for sparkles discs and magic-tinted callouts. */
    val magicBorder = Color(0xFFDDD6FE)

    // Pulse intent accents
    /**
     * Rose accent — `#BE123C`. Tailwind rose-700. Foreground for the
     * `Lost & Found` Pulse intent chip; pairs with [roseBg]. Distinct from
     * [error] (#DC2626) — a lost-item post is not an error state.
     */
    val rose = Color(0xFFBE123C)

    /** Rose accent background — `#FFE4E6`. Tailwind rose-100; soft fill behind the `Lost & Found` chip. */
    val roseBg = Color(0xFFFFE4E6)

    /**
     * Slate accent — `#475569`. Tailwind slate-600. Foreground for the
     * `Announce` Pulse intent chip; pairs with [slateBg]. A calmer neutral
     * than [appTextStrong] so civic announcements read as informational.
     */
    val slate = Color(0xFF475569)

    /** Slate accent background — `#E2E8F0`. Tailwind slate-200; soft fill behind the `Announce` chip. */
    val slateBg = Color(0xFFE2E8F0)

    // App shell / neutrals
    val appBg = Color(0xFFF6F7F9)
    val appSurface = Color(0xFFFFFFFF)
    val appSurfaceRaised = Color(0xFFF9FAFB)
    val appSurfaceSunken = Color(0xFFF3F4F6)
    val appSurfaceMuted = Color(0xFFF8FAFC)
    val appBorder = Color(0xFFE5E7EB)
    val appBorderStrong = Color(0xFFD1D5DB)
    val appBorderSubtle = Color(0xFFF3F4F6)
    val appText = Color(0xFF111827)
    val appTextStrong = Color(0xFF374151)

    // Was #6B7280 / #9CA3AF, which measured 4.39:1 and 2.31:1 against the
    // worst light surface in use (#F3F4F6) — below AA across ~3,450 call
    // sites. There is no room for four WIDELY separated tiers between
    // #111827 and the 4.5:1 floor, so the steps tighten while all four stay
    // distinguishable: strong 9.37, secondary 6.81, muted 5.18. Values are
    // kept identical to the web tokens (--app-text-secondary / -muted) so
    // the two platforms stay in parity.
    val appTextSecondary = Color(0xFF4E5563)
    val appTextMuted = Color(0xFF5F6775)
    val appTextInverse = Color(0xFFFFFFFF)
    val appHover = Color(0xFFF3F4F6)

    // Dark-mode shell neutrals — mirror iOS asset-catalog `luminosity: dark`
    // appearances for `Neutral/*` colors.
    val appBgDark = Color(0xFF0D1117)
    val appSurfaceDark = Color(0xFF161B22)
    val appSurfaceRaisedDark = Color(0xFF1C2230)
    val appSurfaceSunkenDark = Color(0xFF0B0E13)
    val appBorderDark = Color(0xFF2B313B)
    val appBorderStrongDark = Color(0xFF3B424E)
    val appTextDark = Color(0xFFE6EDF3)
    val appTextStrongDark = Color(0xFFC9D1D9)
    val appTextSecondaryDark = Color(0xFF9AA4B2)

    /**
     * Paper cream — `#FDF8EE`. Off-white warm stock used for postcard
     * and other physical-paper artefacts (verification cards, postcard
     * hero, archival document previews).
     */
    val paperCream = Color(0xFFFDF8EE)

    // Mail tab paper and ink — the pieces in the Mailbox drawn as the things they are (Mail tab drawings, 2026-10-27:
    // `Parts`, `MailPiece`). Paper stays light in dark mode, as paper does.

    /** A letter's cream envelope — `#FBF6EA` — and its edge, `#EBE1CB`. */
    val mailLetterPaper = Color(0xFFFBF6EA)
    val mailLetterEdge = Color(0xFFEBE1CB)

    /** A postcard's card stock — `#FFFDF7` — its edge and the line between message and address, `#E2DCCD`. */
    val mailPostcardPaper = Color(0xFFFFFDF7)
    val mailPostcardRule = Color(0xFFE2DCCD)

    /** A special delivery's inside stock — `#FFFDF8`. */
    val mailSpecialPaper = Color(0xFFFFFDF8)

    /** A bill's window — `#EEF5FA` — and its edge, `#CFE0EB`. */
    val mailWindow = Color(0xFFEEF5FA)
    val mailWindowEdge = Color(0xFFCFE0EB)

    /** Kraft paper for parcels — `#C9A676` — its packing tape, `#F6E8BA`, and the label's ink, `#3B2A16`. */
    val mailKraft = Color(0xFFC9A676)
    val mailKraftTape = Color(0xFFF6E8BA)
    val mailKraftInk = Color(0xFF3B2A16)

    /** Postal ink: postmarks, printed postage and typed addresses — `#1F2937`; handwriting — `#334155`. */
    val mailInk = Color(0xFF1F2937)
    val mailInkHand = Color(0xFF334155)

    /** A booklet's cover lettering — `#E0F2FE` — and its byline, `#BAE6FD`. */
    val mailBookletInk = Color(0xFFE0F2FE)
    val mailBookletByline = Color(0xFFBAE6FD)

    /** Stamp inks: Fir (blue), Peak (amber) and River (green) — `#0369A1`, `#9A4A08`, `#15803D` — and their light art. */
    val mailStampFir = Color(0xFF0369A1)
    val mailStampPeak = Color(0xFF9A4A08)
    val mailStampRiver = Color(0xFF15803D)
    val mailStampFirArt = Color(0xFFE0F2FE)
    val mailStampPeakArt = Color(0xFFFEF3C7)
    val mailStampRiverArt = Color(0xFFBBF7D0)
    val mailStampSun = Color(0xFFFDE68A)

    /** The letter itself, unfolded on its page, its rules, an enclosure's slip, and the clip holding Pantopus's note. */
    val mailSheet = Color(0xFFFFFEFA)
    val mailSheetEdge = Color(0xFFECE7DA)
    val mailSheetRule = Color(0xFFE7E1D2)
    val mailSlip = Color(0xFFF8F6F0)
    val mailClip = Color(0xFF64748B)

    /** The mailbox: its blue body `#0284C7`, the post `#8A6A4A`, the flag `#C2410C`, the dark inside `#0B2537`. */
    val mailboxBody = Color(0xFF0284C7)
    val mailboxPost = Color(0xFF8A6A4A)
    val mailboxFlag = Color(0xFFC2410C)
    val mailboxInside = Color(0xFF0B2537)

    /**
     * The Counter's top — `#EEEAE3` — and the manila of its due tags and the Vault's folders: the paper `#F3E3B5`, a
     * folder's tab `#E6CF92`, the edge `#D9C48C` and the ink `#5C4410` (Mail tab drawings `R9-Counter`, `R10-Vault`).
     */
    val mailCounter = Color(0xFFEEEAE3)
    val mailManila = Color(0xFFF3E3B5)
    val mailManilaTab = Color(0xFFE6CF92)
    val mailManilaEdge = Color(0xFFD9C48C)
    val mailManilaInk = Color(0xFF5C4410)

    /**
     * The Home mailbox closed until the address is proven (`R14-HomeLocked`): grey `#94A3B8`, its door `#64748B`, and
     * its padlock `#F1F5F9`.
     */
    val mailboxLocked = Color(0xFF94A3B8)
    val mailboxLockedDoor = Color(0xFF64748B)
    val mailboxLockedPlate = Color(0xFFF1F5F9)

    // Christmas cards (launch key `holiday_cards`, 2026-10-30), the web's numbers: the cream desk the send screens sit
    // on, wax red for their buttons and seals, the red card envelope, and the card's own printing and ink.

    /** The send screens' cream desk — `#F5F0E8`; a row or note on it — `#FBF6EC`, edged `#E7DCC6`. */
    val cardDesk = Color(0xFFF5F0E8)
    val cardNotePaper = Color(0xFFFBF6EC)
    val cardNoteEdge = Color(0xFFE7DCC6)

    /** A field or list on the desk — `#FFFDF8` — edged `#D6CBB6` (also a step dot still ahead); a list's edge `#E3D8C3`. */
    val cardField = Color(0xFFFFFDF8)
    val cardFieldEdge = Color(0xFFD6CBB6)
    val cardListEdge = Color(0xFFE3D8C3)

    /** A pressed row or button on the desk — `#F5EFE3`. */
    val cardPressed = Color(0xFFF5EFE3)

    /** Wax red — `#8B1D1D`: the send screens' buttons, the current step, the "Do not open until Christmas" words. */
    val cardWax = Color(0xFF8B1D1D)

    /** Lettering on wax red — `#FFF7ED`. */
    val cardWaxText = Color(0xFFFFF7ED)

    /** The edge of a chip that says something in wax red (Pick a card's stamps, card shelves) — `#D9B9B0`. */
    val cardWaxEdge = Color(0xFFD9B9B0)

    /** The pencil stamp's foot, where the words go. */
    val cardStampFoot = Color(0xFF2B3F63)

    /** The desk's words: strong `#111827`, body `#374151`, quiet `#4E5563`, a problem `#A81A1A`. */
    val cardTextStrong = Color(0xFF111827)
    val cardTextBody = Color(0xFF374151)
    val cardTextQuiet = Color(0xFF4E5563)
    val cardTextProblem = Color(0xFFA81A1A)

    /** A small heading on the desk ("WHEN MAYA OPENS IT", step 5) — `#6B5A3E`. */
    val cardSectionInk = Color(0xFF6B5A3E)

    /** A person's initial in the search — `#5B4A36` on `#EBE3D4`; the row's chevron — `#8A7A62`. */
    val cardInitialInk = Color(0xFF5B4A36)
    val cardInitialPaper = Color(0xFFEBE3D4)
    val cardChevron = Color(0xFF8A7A62)

    /** The red card envelope — `#9F2F28` — its addresses in cream ink `#FDF2E3` / `#FFFAF0`, "CHRISTMAS CARD" `#FDE7C8`. */
    val cardEnvelope = Color(0xFF9F2F28)
    val cardEnvelopeInk = Color(0xFFFDF2E3)
    val cardEnvelopeAddress = Color(0xFFFFFAF0)
    val cardEnvelopeLabel = Color(0xFFFDE7C8)

    /** The "Do not open until Christmas" seal: cream `#FDF2E3` ringed and lettered in dark red `#7A1414`. */
    val cardSealPaper = Color(0xFFFDF2E3)
    val cardSealInk = Color(0xFF7A1414)

    /** The card's printing: the caption by hand `#1D2B63`, CHRISTMAS, 2026 `#2B2622`, the postmark `#B2413A`. */
    val cardCaptionInk = Color(0xFF1D2B63)
    val cardYearInk = Color(0xFF2B2622)
    val cardPostmark = Color(0xFFB2413A)

    /** The back: the note in fountain-pen blue `#2C4A8A`, FROM `#4A3F33`, PANTOPUS POST `#8A7A62`. */
    val cardNoteInk = Color(0xFF2C4A8A)
    val cardFromInk = Color(0xFF4A3F33)
    val cardFooterInk = Color(0xFF8A7A62)

    /** The card's paper when a design names none — `#F7F0E2`. */
    val cardPaper = Color(0xFFF7F0E2)

    /**
     * A thank-you card's cream linen envelope in the Mailbox's rows (cards-next Wave 5), in the letter's inks as the web
     * draws it: who it's from and the postmark `#2C3A64`, the caption `#3A3226`, under the paper `#EFE4CF`.
     */
    val cardCreamEnvelopeInk = Color(0xFF2C3A64)
    val cardCreamEnvelopeCaption = Color(0xFF3A3226)
    val cardCreamEnvelope = Color(0xFFEFE4CF)

    /** A photo card's Midnight Velvet stock — `#1C2233` — and Winter Arch's alabaster mat — `#F7F3EA` (cards-next 4.2). */
    val cardFrontMidnight = Color(0xFF1C2233)
    val cardFrontArch = Color(0xFFF7F3EA)

    /** A photo card's photo box before its photo (`#E9E1D0`; Midnight `#262D40`), and its veil while covered. */
    val cardFrontBox = Color(0xFFE9E1D0)
    val cardFrontBoxMidnight = Color(0xFF262D40)
    val cardFrontVeil = Color(0xFFE8DECA)
    val cardFrontVeilMidnight = Color(0xFF252C40)
    val cardFrontVeilInk = Color(0xFF3A2F24)
    val cardFrontVeilPill = Color(0x8CFFFFFF)
    val cardFrontVeilPillMidnight = Color(0x1FF6ECD9)

    /** Winter Arch's caption `#4A4036` and year `#6B5F52`; Midnight's year, cream at 85%. */
    val cardFrontArchCaption = Color(0xFF4A4036)
    val cardFrontArchYear = Color(0xFF6B5F52)
    val cardFrontMidnightYear = Color(0xD9F6ECD9)

    /** The card's aged edges `rgb(110 80 30 / 13%)`, its paper grain `rgb(120 95 60 / 7%)`, its ruled lines `rgb(120 100 70 / 22%)`. */
    val cardEdgeShade = Color(0x216E501E)
    val cardGrain = Color(0x12785F3C)
    val cardRule = Color(0x38786446)

    /** The red envelope's grain — white at 5%. */
    val cardEnvelopeGrain = Color(0x0DFFFFFF)

    // The Christmas card on the table (launch key `card_table`, 2026-11-06), the sample's numbers. The table is always
    // dark, in light mode and dark mode, like a photo viewer.

    /** The default cloth's colour, slate — `#3B4C6E`. */
    val tableSlate = Color(0xFF3B4C6E)

    /** The table's night behind everything — `#141013` — and the words on it: cream `#F6ECD9` at 100%, 74% and 50%. */
    val tableNight = Color(0xFF141013)
    val tableCream = Color(0xFFF6ECD9)
    val tableCreamSoft = Color(0xBDF6ECD9)
    val tableCreamFaint = Color(0x80F6ECD9)

    /** The hint under the table's button: white at 85% (plan 8.2; was 70%). */
    val tableHint = Color(0xD9FFFFFF)

    /** The round and pill buttons' glass: `rgb(24 18 16 / 36%)`, edged cream at 16%. */
    val tableGlass = Color(0x5C181210)
    val tableGlassLine = Color(0x29F6ECD9)

    /** A toast `rgb(24 18 16 / 88%)`, the ⋯ menu `rgb(28 22 20 / 94%)`, the sideways tip's cover `rgb(10 8 8 / 88%)`. */
    val tableToast = Color(0xE0181210)
    val tableMenu = Color(0xF01C1614)
    val tableTipCover = Color(0xE00A0808)

    /** The share sheet `#211B19` over `rgb(6 4 4 / 58%)`; its controls in cream at 8%, 10%, 14% and 18%. */
    val tableSheet = Color(0xFF211B19)
    val tableSheetScrim = Color(0x94060404)
    val tableCream8 = Color(0x14F6ECD9)
    val tableCream10 = Color(0x1AF6ECD9)
    val tableCream14 = Color(0x24F6ECD9)
    val tableCream18 = Color(0x2EF6ECD9)

    /** Gold: the focus ring and CHRISTMAS CARD `#D8B76F`; the stamped "Do not open until Christmas" `#ECD7A4`. */
    val tableGold = Color(0xFFD8B76F)

    /** The moods (plan Part 7): snow's shadow drifting through the window light (10% dark), and candlelight's warm glow. */
    val tableSnow = Color(0x1A000000)
    val tableCandle = Color(0xFFFFB25E)
    val tableGoldInk = Color(0xFFECD7A4)

    /** The envelope's names in the pen: to `#FBEED2`, from `#F4E2BF`; the to-name's edge `rgb(60 8 10 / 50%)`. */
    val tableEnvelopeTo = Color(0xFFFBEED2)
    val tableEnvelopeFrom = Color(0xFFF4E2BF)
    val tableEnvelopeToEdge = Color(0x803C080A)

    /** The day printed on the envelope's postmark: `rgb(19 13 15 / 80%)`. */
    val tablePostmarkDay = Color(0xCC130D0F)

    /** A travelling card's postmarks: every third, starting with the second, in blue-black `rgb(14 22 52 / 84%)`. */
    val tablePostmarkBlue = Color(0xD60E1634)

    /** A Mailbox row's postmark: the table's cream at 60%, so it reads on the envelope's dark red. */
    val tablePostmarkCream = Color(0x99F6ECD9)

    /** The back of the card: the pen `#1B2A5C`, its rules `rgb(74 84 118 / 20%)`, FROM `#6A5F52`, the foot `#8A7F70`. */
    val tablePen = Color(0xFF1B2A5C)
    val tableRule = Color(0x334A5476)
    val tableFromInk = Color(0xFF6A5F52)
    val tableFootInk = Color(0xFF8A7F70)

    /** The card's face: its printing's postmark ink at 86%, the picture's hairline `rgb(70 50 20 / 25%)`, edges at 20%. */
    val tablePostmarkInk = Color(0xDBB2413A)
    val tablePictureLine = Color(0x40463214)
    val tableEdgeShade = Color(0x336E501E)

    /** The mantel (plan Part 7): the lamp's warm pool on the wall, `rgba(255 226 170 / 55%)`. */
    val mantelGlow = Color(0x8CFFE2AA)

    /** A card's shadow on the wall behind the mantel, `rgba(60 40 10 / 26%)`. */
    val mantelWallShadow = Color(0x423C280A)

    /** The small dark under a card's edge, `rgba(0 0 0 / 25%)`. */
    val mantelEdgeShadow = Color(0x40000000)

    /** Where a card stands on the shelf: 38% black at the middle of its foot. */
    val mantelFootShadow = Color(0x61000000)

    /** The light: the vignette's edge `rgb(6 3 4 / 46%)`; the window's warm wash on phones without soft light. */
    val tableVignette = Color(0x75060304)

    /** The bands of light: the sheen `rgb(255 250 235 / 50%)` and `/ 10%`, the gold's glint `rgb(255 238 186 / 90%)`. */
    val tableSheen = Color(0x80FFFAEB)
    val tableSheenTail = Color(0x1AFFFAEB)
    val tableGlint = Color(0xE6FFEEBA)
    val tableGlintEdge = Color(0x00FFE8AA)

    /** The paper slip on a shared picture: paper `#F4EAD6`, its name `#3A2F26`, its line `#5B4D3F`. */
    val tableSlip = Color(0xFFF4EAD6)
    val tableSlipName = Color(0xFF3A2F26)
    val tableSlipLine = Color(0xFF5B4D3F)

    /**
     * A card's own photo as a print (memories plan, wave 4 drawings 2-5), as the web draws it: its white border
     * `#FBFAF6`, the grey while it loads `#D9D4C8`, the cover of a stranger's photo `#E7DFCD` with its words `#3A2F22`,
     * the soft gloss `rgb(255 255 255 / 22%)`, and a 1990s camera's orange date `#FF8A1F` with its glow.
     */
    val cardPrintPaper = Color(0xFFFBFAF6)
    val cardPrintEmpty = Color(0xFFD9D4C8)
    val cardPrintCover = Color(0xFFE7DFCD)
    val cardPrintCoverInk = Color(0xFF3A2F22)
    val cardPrintEmptyInk = Color(0xFF5B5346)
    val cardPrintGloss = Color(0x38FFFFFF)
    val cardPrintDate = Color(0xFFFF8A1F)
    val cardPrintDateGlow = Color(0xBFFF7814)

    /** A refusal said on the card's cloth (plan Part 9 steps): a light red `#FFB4A8` that reads on the dark cloth. */
    val tableAlert = Color(0xFFFFB4A8)

    /**
     * A card's voice greeting (memories plan step 7, wave 4 drawings 2-4), as the web draws it: the cassette's shell
     * `#3A3431` to `#211D1B`, its cream label `#F3EAD7` with a red rule `#C98B84`, the reels' window `#141110` and the
     * reels `#E9E1CF`; the gift tag `#EFE6D3`, its hole `#4A3423`, its small words `#6B5640` and its string `#8A6A45`;
     * the dark pill under it, `rgb(16 12 10 / 72%)`.
     */
    val cardTapeShell = Color(0xFF3A3431)
    val cardTapeShellDark = Color(0xFF211D1B)
    val cardTapeLabel = Color(0xFFF3EAD7)
    val cardTapeRule = Color(0xFFC98B84)
    val cardTapeWindow = Color(0xFF141110)
    val cardTapeReel = Color(0xFFE9E1CF)
    val cardTagPaper = Color(0xFFEFE6D3)
    val cardTagHole = Color(0xFF4A3423)
    val cardTagWords = Color(0xFF6B5640)
    val cardTagString = Color(0xFF8A6A45)
    val cardTapePill = Color(0xB8100C0A)

    // Ballot illustration — mirrors iOS `Ballot/*` in the asset catalog.

    /**
     * Ballot stack base — `#EEF1F5`. An illustration grey from the Pantopus
     * Ballot canvas (the government stack's base layer), not a UI surface.
     */
    val ballotStackBase = Color(0xFFEEF1F5)

    /** The Ballot timeline's "waiting for ballots" segment — `#9CA3AF`. */
    val ballotWait = Color(0xFF9CA3AF)

    /** A candidate's bar in the live count, one slate for every choice — `#64748B`. */
    val ballotCountFill = Color(0xFF64748B)

    /** A measure's Yes (or For) side in the live count — `#475569`. */
    val ballotCountYes = Color(0xFF475569)

    /** A measure's No (or Against) side in the live count — `#94A3B8`. */
    val ballotCountNo = Color(0xFF94A3B8)

    /** A Democratic candidate's bar and dot in the live count — `#2563EB`. */
    val ballotCountDemocratic = Color(0xFF2563EB)

    /** A Republican candidate's bar and dot in the live count — `#DC2626`. */
    val ballotCountRepublican = Color(0xFFDC2626)

    // Category accents
    val handyman = Color(0xFFF97316)
    val cleaning = Color(0xFF27AE60)
    val moving = Color(0xFF8E44AD)
    val petCare = Color(0xFFE74C3C)
    val childCare = Color(0xFFF39C12)
    val tutoring = Color(0xFF2980B9)
    val delivery = Color(0xFF374151)
    val tech = Color(0xFF3498DB)
    val goods = Color(0xFF7C3AED)
    val gigs = Color(0xFFF97316)
    val rentals = Color(0xFF16A34A)
    val vehicles = Color(0xFFDC2626)

    /**
     * Category: party — `#DB2777` (rose-600). Drives the A17.9 party-invite
     * accent strip, eyebrow dot, date tile, confetti seed, and RSVP CTA.
     * Replaces the raw rose hex called out in the parity audit's open
     * question #4 ("prefer named token over raw hex"). The same value is
     * mirrored on iOS as `Theme.Color.categoryParty`.
     */
    val categoryParty = Color(0xFFDB2777)

    /**
     * Category: records — `#475569` slate-600. The institutional /
     * archival accent for A17.10 Records mail (financial statements,
     * medical records, contracts, EOBs). Per audit open question #4.
     */
    val categoryRecords = Color(0xFF475569)

    /**
     * Category: records soft background — `#F8FAFC` slate-50. Pairs
     * with [categoryRecords] for KeyFacts emphasis rows, IssuerCard
     * trust note, and VaultDestination breadcrumb chips.
     */
    val categoryRecordsBg = Color(0xFFF8FAFC)

    /**
     * Category: records soft border — `#E2E8F0` slate-200. Hairline
     * border on chips and trust note rows tinted with [categoryRecordsBg].
     */
    val categoryRecordsBorder = Color(0xFFE2E8F0)

    /**
     * Category: records deep — `#1E293B` slate-800. The institutional
     * dark stop for letterhead bars, breadcrumb-current chip, and the
     * "File in Vault" primary CTA.
     */
    val categoryRecordsDeep = Color(0xFF1E293B)

    /**
     * Category: stamps — `#0E7490` cyan-700 ("philatelic teal"). The
     * postage accent for A17.11 Stamps: the eyebrow / CategoryChip dot,
     * the [app.pantopus.android.ui.components.PerforatedStamp] Forever-series
     * ink, and the book balance ring. Mirrored on iOS as
     * `Theme.Color.categoryStamps`.
     */
    val categoryStamps = Color(0xFF0E7490)

    /**
     * Category: translation — `#BE185D` pink-700. The language / translation
     * accent for A17.13 Translation: the eyebrow / CategoryChip dot, the
     * [app.pantopus.android.ui.screens.mailbox.translation.components.LanguageBadge]
     * target pill, the side-by-side English column header, and the reading-view
     * accent. Distinct from the Pulse [rose] (#BE123C) so the mailbox
     * translation surface reads as its own category. Mirrored on iOS as
     * `Theme.Color.categoryTranslation`.
     */
    val categoryTranslation = Color(0xFFBE185D)

    /**
     * Category: translation soft background — `#FCE7F3` pink-100. Pairs with
     * [categoryTranslation] behind the glossary highlight and the
     * translator-note "kind" pills.
     */
    val categoryTranslationBg = Color(0xFFFCE7F3)

    /**
     * Category: translation ink — `#9D174D` pink-800. Foreground for the
     * glossary highlight term and the translator-note "kind" pill text.
     */
    val categoryTranslationInk = Color(0xFF9D174D)

    /**
     * Category: translation paper — `#FDF9F4`. The warm reading stock the
     * confirmed-state reading view letter sits on.
     */
    val categoryTranslationPaper = Color(0xFFFDF9F4)

    /**
     * Category: translation paper ink — `#3A2F2A`. The warm sepia body ink
     * for the letter rendered on [categoryTranslationPaper].
     */
    val categoryTranslationPaperInk = Color(0xFF3A2F2A)

    /**
     * Category: task — `#4F46E5` indigo-600. The action / productivity
     * accent for A17.12 Mail task: the eyebrow / CategoryChip dot, the
     * task-hero accent strip + checkbox border, the due-calendar block,
     * and the snooze-row glyphs. Mirrored on iOS as
     * `Theme.Color.categoryTask`.
     */
    val categoryTask = Color(0xFF4F46E5)

    /**
     * Category: unboxing — `#0D9488` teal-600 ("scan teal"). The scan /
     * capture accent for A17.14 Unboxing: the nav eyebrow / CategoryChip dot,
     * the [app.pantopus.android.ui.components.CameraScanner] scan-line +
     * "Item detected" pill, the suggested-drawer selection ring, and the
     * "Confirm — file to Home" CTA. Mirrored on iOS as
     * `Theme.Color.categoryUnboxing`.
     */
    val categoryUnboxing = Color(0xFF0D9488)

    /**
     * Category: unboxing deep — `#0F766E` teal-700. The darker stop for
     * scan-accent text on a light surface (confidence line, re-route label,
     * "View" / "Scan the next item" link text).
     */
    val categoryUnboxingDark = Color(0xFF0F766E)

    /**
     * Category: unboxing soft background — `#F0FDFA` teal-50. Fills the
     * "New capture" state chip, the selected suggested-drawer card, the
     * "Add" filmstrip tile, and the "Scan the next item" launcher.
     */
    val categoryUnboxingBg = Color(0xFFF0FDFA)

    /**
     * Category: unboxing soft border — `#99F6E4` teal-200. Hairline border
     * on chips and dashed tiles tinted with [categoryUnboxingBg].
     */
    val categoryUnboxingBorder = Color(0xFF99F6E4)

    // Rating
    /**
     * Star / rating amber — `#F59E0B` (Tailwind amber-500). Fills the
     * review-histogram bars and the star-rating glyphs on
     * [app.pantopus.android.ui.components.RatingDistribution] and the
     * business / listing review summaries (A10.6, A10.7). Distinct from
     * [warning] (#D97706) — a rating is not a warning state. Mirrored on
     * iOS as `Theme.Color.star`.
     */
    val star = Color(0xFFF59E0B)

    /**
     * Live Photo badge yellow — `#FFD60A` (iOS systemYellow). Marks the
     * 7dp dot on Live Photo tiles and the LIVE replay pill in the media
     * viewer. Mirrored on iOS as `Theme.Color.liveBadge`.
     */
    val liveBadge = Color(0xFFFFD60A)

    // Nearby Plans (board P1): one color per plan type for its pin, swatch and tile, with a soft tint for tiles
    // and tags, in light and dark. Mirrored on iOS as `Theme.Color.catPlan*` and on the web as `--cat-plan-*`.

    /** `cat-plan-watch` — `#EA580C` (orange-600); watch parties. */
    val catPlanWatch = Color(0xFFEA580C)
    val catPlanWatchTint = Color(0xFFFFEDD5)
    val catPlanWatchDark = Color(0xFFFB923C)
    val catPlanWatchTintDark = Color(0xFF3B2312)

    /** `cat-plan-playdate` — `#7C3AED` (violet-600); playdates. */
    val catPlanPlaydate = Color(0xFF7C3AED)
    val catPlanPlaydateTint = Color(0xFFEDE9FE)
    val catPlanPlaydateDark = Color(0xFFA78BFA)
    val catPlanPlaydateTintDark = Color(0xFF2A2148)

    /** `cat-plan-pickup` — `#16A34A` (green-600); pickup games. */
    val catPlanPickup = Color(0xFF16A34A)
    val catPlanPickupTint = Color(0xFFDCFCE7)
    val catPlanPickupDark = Color(0xFF4ADE80)
    val catPlanPickupTintDark = Color(0xFF13301F)

    /** `cat-plan-walk` — `#A16207` (yellow-700); walks and coffee. */
    val catPlanWalk = Color(0xFFA16207)
    val catPlanWalkTint = Color(0xFFFEF3C7)
    val catPlanWalkDark = Color(0xFFFBBF24)
    val catPlanWalkTintDark = Color(0xFF33290F)

    /** `cat-plan-study` — `#DB2777` (pink-600); study groups. */
    val catPlanStudy = Color(0xFFDB2777)
    val catPlanStudyTint = Color(0xFFFCE7F3)
    val catPlanStudyDark = Color(0xFFF472B6)
    val catPlanStudyTintDark = Color(0xFF3A1A2C)

    // The four kinds of Plans step 4 (canvas "Plans: private, repeating, online", more.css), light and dark.

    /** `cat-plan-food` — `#B91C1C` (red-700); food & drinks. */
    val catPlanFood = Color(0xFFB91C1C)
    val catPlanFoodTint = Color(0xFFFEE2E2)
    val catPlanFoodDark = Color(0xFFF87171)
    val catPlanFoodTintDark = Color(0xFF3A1717)

    /** `cat-plan-game` — `#2563EB` (blue-600); game nights. */
    val catPlanGame = Color(0xFF2563EB)
    val catPlanGameTint = Color(0xFFDBEAFE)
    val catPlanGameDark = Color(0xFF60A5FA)
    val catPlanGameTintDark = Color(0xFF172A4D)

    /** `cat-plan-outdoors` — `#0F766E` (teal-700); outdoors. */
    val catPlanOutdoors = Color(0xFF0F766E)
    val catPlanOutdoorsTint = Color(0xFFCCFBF1)
    val catPlanOutdoorsDark = Color(0xFF2DD4BF)
    val catPlanOutdoorsTintDark = Color(0xFF0F2F2C)

    /** `cat-plan-else` — `#475569` (slate-600); something else. */
    val catPlanElse = Color(0xFF475569)
    val catPlanElseTint = Color(0xFFE2E8F0)
    val catPlanElseDark = Color(0xFF94A3B8)
    val catPlanElseTintDark = Color(0xFF262D38)

    /** A plan pin's glyph on its colored head in dark mode — `#0B1220` (light mode uses white). */
    val planPinInkDark = Color(0xFF0B1220)

    /** The map's "you are here" dot — `#0A84FF` — and its 18% halo. */
    val mapYou = Color(0xFF0A84FF)
    val mapYouHalo = Color(0x2E0A84FF)

    /** Glass over a map (the area pill, the type chips, round map buttons): white at 84%, dark `#1C222C` at 84%. */
    val mapGlass = Color(0xD6FFFFFF)
    val mapGlassDark = Color(0xD61C222C)

    /** The stronger glass of a privacy chip over a map — `#FAFAFC` at 94% (dark `#242A34` at 95%). */
    val mapGlassStrong = Color(0xF0FAFAFC)
    val mapGlassStrongDark = Color(0xF2242A34)

    /** The dimming behind a sheet over a map — `#111827` at 38% (dark: black at 56%). */
    val sheetScrim = Color(0x61111827)
    val sheetScrimDark = Color(0x8F000000)

    // ── Moments (design canvas 6DKjB6b55ZwvdN4sr6Viwy, boards M1–P5) ──

    /** A new Moment's ring: sky `#0EA5E9` to green `#10B981`, top left to bottom right. */
    val momentRingStart = Color(0xFF0EA5E9)
    val momentRingEnd = Color(0xFF10B981)

    /** A watched ring — `#C4CAD3`; the track under a posting ring — `#E5E7EB`. */
    val momentRingSeen = Color(0xFFC4CAD3)
    val momentRingTrack = Color(0xFFE5E7EB)

    /** The viewer and the camera: black, with white at 35% for the progress bars' track. */
    val momentStage = Color(0xFF000000)
    val momentBarTrack = Color(0x59FFFFFF)

    /** Scrims in the viewer: the top fade (black 55%), the caption pill (48%), the paused dim (50%). */
    val momentTopFade = Color(0x8C000000)
    val momentCaptionPill = Color(0x7A000000)
    val momentDim = Color(0x80000000)

    /** The camera's chips and round buttons — black at 42% — and the selected mode tab, white at 18%. */
    val momentCameraChip = Color(0x6B000000)
    val momentModeSelected = Color(0x2EFFFFFF)

    /** The reply box's outline in the viewer — white at 45% (60% while typing). */
    val momentReplyOutline = Color(0x73FFFFFF)
    val momentReplyOutlineActive = Color(0x99FFFFFF)

    /** Secondary text on the stage: white at 88% (the "place · 2h ago · 4h left" line). */
    val momentOnStageSecondary = Color(0xE0FFFFFF)

    /** The viewer's … menu sits on the dark stage (REVIEW LA6): a dark surface, and a red that reads on it (5:1). */
    val momentMenuSurface = Color(0xFF26292E)
    val momentMenuDanger = Color(0xFFFF6B6B)

    /** Text card backgrounds: each a 160° gradient from the first color to the second (boards V3 and P2). */
    val momentCardTealTop = Color(0xFF0F766E)
    val momentCardTealBottom = Color(0xFF115E59)
    val momentCardSkyTop = Color(0xFF0369A1)
    val momentCardSkyBottom = Color(0xFF075985)
    val momentCardGreenTop = Color(0xFF15803D)
    val momentCardGreenBottom = Color(0xFF166534)
    val momentCardAmberTop = Color(0xFFB45309)
    val momentCardAmberBottom = Color(0xFF92400E)
    val momentCardRoseTop = Color(0xFFBE123C)
    val momentCardRoseBottom = Color(0xFF9F1239)
    val momentCardSlateTop = Color(0xFF334155)
    val momentCardSlateBottom = Color(0xFF1E293B)

    /** Initials behind a face without a photo (M1's person palette): background, then letters. */
    val momentFaceBlueBg = Color(0xFFDBEAFE)
    val momentFaceBlue = Color(0xFF0369A1)
    val momentFaceGreenBg = Color(0xFFDCFCE7)
    val momentFaceGreen = Color(0xFF15803D)
    val momentFaceAmberBg = Color(0xFFFEF3C7)
    val momentFaceAmber = Color(0xFFB45309)
    val momentFaceRoseBg = Color(0xFFFFE4E6)
    val momentFaceRose = Color(0xFFBE123C)
    val momentFaceSlateBg = Color(0xFFE2E8F0)
    val momentFaceSlate = Color(0xFF334155)
    val momentFaceTealBg = Color(0xFFCCFBF1)
    val momentFaceTeal = Color(0xFF0F766E)
    val momentFaceVioletBg = Color(0xFFF3E8FF)
    val momentFaceViolet = Color(0xFF7C3AED)

    /** A height band's color (board H2's key), on the map's tag and in the key; always beside the number or a name. */
    val momentHeightLow = Color(0xFF15803D)
    val momentHeightHills = Color(0xFF84CC16)
    val momentHeightMountain = Color(0xFFF59E0B)
    val momentHeightPeak = Color(0xFFBE123C)
    val momentHeightFlying = Color(0xFF0284C7)

    /** A floating pin's shadow on the Moments map (Moment elevation part D, board F1): `#0E1622`, never pure black. */
    val momentFloatShadow = Color(0xFF0E1622)

    /** The Pantopus curator's mark on a ring — `#0284C7` on white. */
    val momentBrand = Color(0xFF0284C7)

    /**
     * The Live mark (boards L1–L3): its green on the dark stage, the viewer's "Live from here" pill — `#34D399`; and on
     * white, a live ring's dot and the "Live now" chip's glyph while off — `#047857`.
     */
    val momentLiveOnStage = Color(0xFF34D399)
    val momentLive = Color(0xFF047857)

    /** P4's at-home notice: amber tint, its border, the house glyph and the line. */
    val momentHomeNoticeBg = Color(0xFFFFFBEB)
    val momentHomeNoticeBorder = Color(0xFFFDE68A)
    val momentHomeNoticeIcon = Color(0xFF9A4A08)
    val momentHomeNoticeText = Color(0xFF78350F)

    /** The Post sheet's switch track while off — `#E9E9EB`. */
    val momentSwitchTrack = Color(0xFFE9E9EB)

    /** Text and Draw on a Moment's photo (boards T2 and T3): the six inks, the same on iPhone. */
    val momentInkWhite = Color(0xFFFFFFFF)
    val momentInkBlack = Color(0xFF111827)
    val momentInkYellow = Color(0xFFFACC15)
    val momentInkRed = Color(0xFFDC2626)
    val momentInkSky = Color(0xFF38BDF8)
    val momentInkGreen = Color(0xFF22C55E)

    /** The marks editor's fade under its inks (its top one is the viewer's [momentTopFade]). */
    val momentMarksBottomFade = Color(0xB8000000)

    /** The dashed line where the viewer's top bar ends, so nothing important goes under it. */
    val momentMarksGuide = Color(0x80FFFFFF)
    val momentMarksGuideShade = Color(0x66000000)

    /** Text's "Label" plate (black at 66%, board T2; white at 88% under black ink), and plain letters' soft shadow. */
    val momentMarksLabelBox = Color(0xA8000000)
    val momentMarksLabelPlate = Color(0xE0FFFFFF)

    /** Plain letters' thin edge: black 45%, or white 70% under black ink. */
    val momentMarksEdgeDark = Color(0x73000000)
    val momentMarksEdgeLight = Color(0xB3FFFFFF)
    val momentMarksShadow = Color(0x99000000)

    /**
     * "Pulse, reinvented": the Studio after a shot (board B2). The bar at the bottom — `#0B1220` at 94%; a "who sees
     * it" chip's outline and the pill's fill and outline — white at 30%, 12% and 22%; the pill's second line — white
     * at 72%.
     */
    val studioBar = Color(0xF00B1220)
    val studioChipOutline = Color(0x4DFFFFFF)
    val studioPillFill = Color(0x1FFFFFFF)
    val studioPillOutline = Color(0x38FFFFFF)
    val studioPillSecondary = Color(0xB8FFFFFF)

    /**
     * "Pulse, reinvented" step 3: the stamps Pantopus checked (boards B1, B2, B3, B5). The postmark's wet red while the
     * Moment reads "Live from here" — `#C81E1E`; its dried ink once it reads "Taken here" — `#334155`; its paper —
     * `#FFFBF0` at 94%; a stamp chip over the picture — `#0B1220` at 55%, with a white 18% edge; the shadow under a
     * stamp — black 40%; a picked stamp's take-off button — black 75%.
     */
    val studioWetInk = Color(0xFFC81E1E)
    val studioDriedInk = Color(0xFF334155)
    val studioPaper = Color(0xF0FFFBF0)
    val studioStampChip = Color(0x8C0B1220)
    val studioStampChipEdge = Color(0x2EFFFFFF)
    val studioStampShadow = Color(0x66000000)
    val studioStampRemove = Color(0xBF000000)

    /**
     * The profile with sources (SPEC 2026-11-23, boards 1, 12, 13): the ring's "now" dot and the record tab's
     * underline — `#0284C7`; a year's band behind the full chart — `#EEF0F3`; the chart's month ticks — `#9CA3AF`;
     * the shelf's plank and its lit edge — `#B98A5A` / `#CAA06B`.
     */
    val profileRecordNow = Color(0xFF0284C7)
    val profileRecordYearBand = Color(0xFFEEF0F3)
    val profileRecordTick = Color(0xFF9CA3AF)
    val profileShelfPlank = Color(0xFFB98A5A)
    val profileShelfEdge = Color(0xFFCAA06B)

    // The home record page (drawn screens `~/pantopus-home-record/design`, Nov 22 2026).

    /** Behind a photo from above while it loads, and where it has none. */
    val recordPhotoBg = Color(0xFF1F2937)

    /** The dimming outside the lot's outline on a photo from above, drawn at 34%. */
    val recordPhotoScrim = Color(0xFF020617)

    /** The newest year's bar of the county value chart; earlier years are [primary200]. */
    val recordBarCurrent = Color(0xFF0284C7)
}
