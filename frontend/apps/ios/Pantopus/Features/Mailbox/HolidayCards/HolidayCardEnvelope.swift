//
//  HolidayCardEnvelope.swift
//  Pantopus
//
//  A Christmas card in the Mailbox (`holiday_cards`; the web's `MailPiece`):
//  a red envelope addressed in cream ink, its stamp cancelled by the
//  postmark; the "Do not open until Christmas" seal while it's sealed,
//  "Christmas card" otherwise; and once opened, the card's picture peeking
//  out of the torn top. A sealed card never shows torn. With `card_table`
//  an opened card is drawn taken out instead (plan Part 4,
//  `HolidayCardTakenOut`).
//

import SwiftUI

/// The red envelope, drawn where a letter's cream one would be.
struct HolidayCardEnvelopePiece: View {
    let model: MailPieceModel

    var body: some View {
        if model.showsCardTakenOut, let card = model.card {
            HolidayCardTakenOut(model: model, card: card)
        } else {
            envelope
        }
    }

    private var envelope: some View {
        GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    // A long name takes a second line on a big screen, as on a letter, rather than losing its end.
                    Text(model.from).lineLimit(WideLayout.isBigScreen ? 2 : 1)
                    if let line = model.fromLine { Text(line).lineLimit(1) }
                }
                .font(.system(size: 13, design: .serif).italic())
                .foregroundStyle(onCream ? MailPaper.tablePenInk : MailPaper.cardEnvelopeInk)
                .frame(maxWidth: geo.size.width * 0.48, alignment: .leading)
                .padding(.leading, Spacing.s4)
                .padding(.top, Spacing.s4)

                if LaunchFeatures.cardTable {
                    CardTableRowPostage(model: model)
                        .frame(maxWidth: .infinity, alignment: .topTrailing)
                        .padding(.trailing, 14)
                        .padding(.top, Spacing.s3)
                } else {
                    MailPostage(model: model)
                        .frame(maxWidth: .infinity, alignment: .topTrailing)
                        .padding(.trailing, 14)
                        .padding(.top, Spacing.s3)
                }

                VStack(alignment: .leading, spacing: Spacing.s0) {
                    Text(model.to).lineLimit(1)
                    if let line = model.toLine { Text(line).lineLimit(1) }
                }
                .font(.system(size: 16, design: .serif).italic())
                .foregroundStyle(onCream ? MailPaper.tablePenInk : MailPaper.cardEnvelopeAddress)
                .minimumScaleFactor(0.8)
                .frame(width: geo.size.width * 0.58, alignment: .leading)
                .offset(x: geo.size.width * 0.38, y: 72)

                if model.card?.sealed == true {
                    // The wax seal and its words, as on Android (plan 1.5).
                    HStack(alignment: .bottom, spacing: 10) {
                        sealMark
                            .frame(width: 58, height: 58)
                        if LaunchFeatures.cardTable {
                            Text("Do not open until Christmas")
                                .font(.system(size: 11, weight: .semibold, design: .serif))
                                .tracking(1.1)
                                .textCase(.uppercase)
                                .foregroundStyle(MailPaper.cardEnvelopeLabel)
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                                // Level with the foot of the wax, under the address: centred on the seal, the words ran
                                // into the address's second line (the street under a name). The type is fixed, so the
                                // gap holds at every text size.
                                .padding(.bottom, 6)
                        }
                    }
                    .frame(maxHeight: .infinity, alignment: .bottomLeading)
                    .padding(.leading, Spacing.s3)
                    .padding(.trailing, Spacing.s4)
                    .padding(.bottom, Spacing.s2)
                } else {
                    Text(model.card?.thankYou?.name ?? "Christmas card")
                        .font(.system(size: 11, weight: .semibold))
                        .tracking(1.1)
                        .textCase(.uppercase)
                        .foregroundStyle(onCream ? MailPaper.wax : MailPaper.cardEnvelopeLabel)
                        .frame(maxHeight: .infinity, alignment: .bottomLeading)
                        .padding(.leading, Spacing.s4)
                        .padding(.bottom, Spacing.s3)
                }
            }
        }
        .frame(height: 150)
        .background { paperBackground }
        .mailPaper(onCream ? MailPaper.letter : MailPaper.cardEnvelope, edge: edge, radius: 6, torn: model.isOpened)
        // Its picture, before it's opened: the card never slides out blank.
        .task(id: model.card?.design) {
            guard let design = model.card?.design else { return }
            if LaunchFeatures.cardTable {
                await CardTableSmallArt.shared.load()
                CardTablePicture.loadAhead(design)
            } else {
                HolidayCardPicture.loadAhead([design])
            }
        }
    }

    /// A thank-you card's cream linen envelope (Wave 5), in place of the red one.
    private var onCream: Bool {
        model.card?.thankYou?.cream == true
    }

    private var edge: Color {
        onCream ? MailPaper.letterEdge : MailPaper.cardSealInk.opacity(0.35)
    }

    /// The real red paper with the key on; otherwise the faint light flecks of the drawn red paper.
    @ViewBuilder
    private var paperBackground: some View {
        if LaunchFeatures.cardTable {
            if let paper = onCream ? CardTableSmallArt.shared.creamEnvelopePaper : CardTableSmallArt.shared.envelopePaper {
                Image(uiImage: paper)
                    .resizable()
                    .scaledToFill()
                    .clipped()
                    // Filled past the envelope's edges, it's clipped only where it's drawn: untouchable, it no
                    // longer takes the taps meant for what lies just above or below (Sent's Email it again).
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        } else {
            CardGrain(color: .white.opacity(0.05))
        }
    }

    @ViewBuilder
    private var sealMark: some View {
        if LaunchFeatures.cardTable, let wax = CardTableSmallArt.shared.wax {
            Image(uiImage: wax)
                .resizable()
                .scaledToFit()
                .accessibilityHidden(true)
        } else {
            ChristmasSeal()
        }
    }
}

/// The card's seal while it waits for Christmas morning.
struct ChristmasSeal: View {
    var body: some View {
        Canvas { context, size in
            let unit = size.width / 58
            let ink = MailPaper.cardSealInk
            let outer = Path(ellipseIn: CGRect(x: 2 * unit, y: 2 * unit, width: 54 * unit, height: 54 * unit))
            context.fill(outer, with: .color(MailPaper.cardSeal))
            context.stroke(outer, with: .color(ink), lineWidth: 2 * unit)
            context.stroke(
                Path(ellipseIn: CGRect(x: 6.5 * unit, y: 6.5 * unit, width: 45 * unit, height: 45 * unit)),
                with: .color(ink),
                style: StrokeStyle(lineWidth: 0.8 * unit, dash: [2 * unit, 2 * unit])
            )
            // A touch under the web's 6.4: the system monospace runs wider, and the words stay inside the ring.
            let fontSize = 6.0 * unit
            for (line, baseline) in [("DO NOT OPEN", 23.0), ("UNTIL", 31.5), ("CHRISTMAS", 40.0)] {
                context.draw(
                    Text(line).font(.system(size: fontSize, weight: .bold, design: .monospaced)).foregroundColor(ink),
                    at: CGPoint(x: 29 * unit, y: CGFloat(baseline) * unit - fontSize * 0.35)
                )
            }
        }
        .accessibilityHidden(true)
    }
}

/// The picture of an opened card, peeking out over its envelope's torn top
/// (its paper until a picture from the website loads).
struct HolidayCardPeek: View {
    let design: String
    var paper: String?

    var body: some View {
        HolidayCardPictureImage(design: design, thumb: true) { image in
            GeometryReader { geo in
                if let image {
                    let height = geo.size.width / max(0.1, image.size.width / max(1, image.size.height))
                    Image(uiImage: image)
                        .resizable()
                        .frame(width: geo.size.width, height: height)
                        // Its upper middle shows, as on the web (28% down the picture).
                        .offset(y: -(height - geo.size.height) * 0.28)
                } else {
                    MailPaper.cardPaper(paper)
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 2, style: .continuous).strokeBorder(MailPaper.cardRowLine, lineWidth: 1))
        .shadow(color: .black.opacity(0.1), radius: 1, x: 0, y: 1)
        .accessibilityHidden(true)
    }
}

/// An opened card on the table's paper (plan Part 4): the envelope keeps its red paper and height, untorn, and the
/// whole card, taken out, leans 14 pt over its top edge, turned 3 degrees; beside it who it's from in the pen, its
/// caption and the day. In Sent, a card the other person has, "To" them. As web draws it.
struct HolidayCardTakenOut: View {
    let model: MailPieceModel
    let card: MailCard

    var body: some View {
        // The card lies over the paper, not in it: the paper clips to its edge and the card leans past it.
        words
            .frame(maxWidth: .infinity, minHeight: 150, maxHeight: 150, alignment: .topLeading)
            .background {
                if let paper = cream ? CardTableSmallArt.shared.creamEnvelopePaper : CardTableSmallArt.shared.envelopePaper {
                    Image(uiImage: paper)
                        .resizable()
                        .scaledToFill()
                        .clipped()
                        // Filled about 140 pt past the row's top and bottom and clipped only where it's drawn: untouchable,
                        // so it no longer takes the taps meant for what lies above or below (the next row in Mail, the
                        // ✕ and "See their profile" of the envelope sheet), as the envelope row's paper since November 15.
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .mailPaper(
                cream ? MailPaper.letter : MailPaper.cardEnvelope,
                edge: cream ? MailPaper.letterEdge : MailPaper.cardSealInk.opacity(0.35),
                radius: 6,
                torn: false
            )
            .overlay(alignment: .topLeading) {
                takenOutCard
                    .rotationEffect(.degrees(-3))
                    .offset(x: Spacing.s4, y: -14)
            }
            .overlay(alignment: .bottomLeading) {
                if let slip = model.replySlip {
                    replySlip(slip)
                }
            }
            .task(id: card.design) { await CardTableSmallArt.shared.load() }
    }

    /// A reply (experience plan Part 3): a cream slip across the card and the envelope, "Nora wrote back" in the pen.
    private func replySlip(_ words: String) -> some View {
        Text(words)
            .font(Font(CardTableType.pen(22)))
            .foregroundStyle(MailPaper.tablePenInk)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            // The pen at its own size in a 26 pt line from 106 pt down, as the web lays it, so the slip stays under the
            // day beside the card.
            .fixedSize(horizontal: false, vertical: true)
            .frame(height: 26)
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
            .background(MailPaper.letter, in: RoundedRectangle(cornerRadius: 2, style: .continuous))
            .shadow(color: .black.opacity(0.3), radius: 3, x: 0, y: 2)
            .rotationEffect(.degrees(-2))
            .padding(.leading, 6)
            .padding(.bottom, 10)
            .accessibilityHidden(true)
    }

    /// A thank-you card lies on the cream envelope (Wave 5).
    private var cream: Bool {
        card.thankYou?.cream == true
    }

    /// Who, the caption and the day, beside the card.
    private var words: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text(who)
                .font(Font(CardTableType.pen(22)))
                .foregroundStyle(cream ? MailPaper.tablePenInk : MailPaper.tableFromName)
                .lineLimit(1)
                .frame(height: 26, alignment: .leading)
            // A photo card's own caption (the round on), never the stock "Merry Christmas".
            Text(card.ownCaption ?? HolidayCardWords.kindWithArticle(card.thankYou))
                .font(.system(size: 15, design: .serif).italic())
                .foregroundStyle(cream ? MailPaper.tablePenInk : MailPaper.tableToName)
                .lineLimit(2)
                .lineSpacing(2)
                .padding(.top, Spacing.s1)
            Text(dayLine)
                .font(.system(size: 11, weight: .semibold, design: .serif))
                .tracking(1.1)
                .textCase(.uppercase)
                .foregroundStyle(cream ? MailPaper.wax : MailPaper.tableGold)
                .lineLimit(1)
                .padding(.top, Spacing.s2)
        }
        .padding(.leading, 158)
        .padding(.trailing, Spacing.s3)
        // Beside another piece on a big screen the caption takes two lines: a little higher, so the reply's slip doesn't
        // lie on the day under it.
        .padding(.top, WideLayout.isBigScreen && model.replySlip != nil ? Spacing.s2 : 18)
    }

    /// The card's paper with its picture over the top 86%, 125 by 150 (5:6); a photo card's own photo in its frame when
    /// the read gives it (the round on).
    @ViewBuilder
    private var takenOutCard: some View {
        if let thumb = CardFrontThumb.shown(card.frontThumb) {
            CardFrontThumbFace(
                thumb: thumb,
                year: card.year,
                mailedOn: model.postmarkDate.isEmpty ? nil : model.postmarkDate,
                strip: card.strip
            )
            .frame(width: 125, height: 150)
            .clipShape(RoundedRectangle(cornerRadius: 2, style: .continuous))
            .shadow(color: MailPaper.cardTakenOutShadow, radius: 7, x: 0, y: 6)
            .shadow(color: .black.opacity(0.3), radius: 1, x: 0, y: 1)
        } else {
            stockCard
        }
    }

    private var stockCard: some View {
        ZStack(alignment: .top) {
            MailPaper.cardPaper(card.paper)
            HolidayCardPictureImage(design: card.design, thumb: true) { image in
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                } else {
                    MailPaper.cardPaper(card.paper)
                }
            }
            .frame(width: 121, height: 129)
            .clipShape(RoundedRectangle(cornerRadius: 1, style: .continuous))
            .padding(.top, 2)
        }
        .frame(width: 125, height: 150)
        .clipShape(RoundedRectangle(cornerRadius: 2, style: .continuous))
        .shadow(color: MailPaper.cardTakenOutShadow, radius: 7, x: 0, y: 6)
        .shadow(color: .black.opacity(0.3), radius: 1, x: 0, y: 1)
        .accessibilityHidden(true)
    }

    /// "From Nora", or in Sent "To Nora".
    private var who: String {
        model.cardIsWithThem
            ? "To \(HolidayCardWords.firstName(model.to))"
            : "From \(HolidayCardWords.firstName(model.from))"
    }

    /// "Nov 10 · Opened" (by the postmark's day); in Sent, "Nov 10 · Delivered". A reply not opened yet says only its
    /// day (experience plan Part 3).
    private var dayLine: String {
        let day = model.postmarkDate.isEmpty ? nil : model.postmarkDate
        let what: String? = model.cardIsWithThem ? "Delivered" : model.replySlip != nil && !model.isOpened ? nil : "Opened"
        return [day, what].compactMap { $0 }.joined(separator: " · ")
    }
}
