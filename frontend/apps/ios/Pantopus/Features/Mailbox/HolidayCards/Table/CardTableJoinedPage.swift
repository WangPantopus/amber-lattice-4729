//
//  CardTableJoinedPage.swift
//  Pantopus
//
//  The joined card (experience plan Part 3): the card they sent, picture side up, with the reply sheet lying over its
//  lower part, turned 2°; a tap on either brings it to the front. On the iPhone Duo open like a book, the card lies on
//  the left page and the reply on the right. On a wide screen in landscape (an iPad, with the round's switch: cards on
//  big screens, founder 2026-11-29) the two lie side by side at full size, and "Turn card over" or a tap on the card
//  turns it to the note it carried. Opened from the reader's table, a reply in the Mailbox, and both Sent pages.
//

import SwiftUI

/// The card they sent, picture side up, with the reply sheet lying over its lower part. The sheet lands with the
/// set-down sound and one tap you can feel.
struct CardTableJoinedPage: View {
    let pair: CardReplyPair
    /// The card is the reader's own (its photo opens from Sent), not one they received (from their Mailbox).
    let cardIsYours: Bool
    /// A received photo card's photo this reader uncovered on its table: a stranger's photo stays covered until then.
    var photoUncovered = false
    /// What ✕ says it does.
    var closeLabel = "Back to the Mailbox"
    /// The ⋯ menu: the Vault, Shred, Report and Block on a reply received (none on your own).
    var menuItems: [CardTableMenuItem] = []
    /// A line over the table for a moment ("Report sent.").
    var toast: String?
    let onClose: () -> Void

    /// Where the reply sheet's top lies, as a share of the card's height: under the picture (which ends at 87%), over
    /// the printed strip, so the card's whole picture shows (founder, November 17).
    private static let sheetTop: CGFloat = 0.86
    /// The pair's height in card widths: the card down to the sheet, then the whole sheet.
    private static let tallness: CGFloat = 1.2 * (sheetTop + 1)

    @State private var replyInFront = true
    /// Side by side: the card shows the note it carried.
    @State private var cardTurned = false
    @State private var menuOpen = false
    @State private var landed = false
    @State private var readsInPrint = false
    @State private var sounds = CardTableSounds()
    @State private var haptics = CardTableHaptics()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .subheadline) private var linkSize: CGFloat = 15
    @ScaledMetric(relativeTo: .subheadline) private var primarySize: CGFloat = 15

    /// Side by side: the space between the card and the reply, and what the button and the link under them take.
    private static let besideGap: CGFloat = 40
    private static let besideBottom: CGFloat = 120

    /// How wide the card and the reply are side by side, or nil where they lie one over the other: landscape with the
    /// round's switch on and room for two at least 300 pt wide; at most 470 pt each, as on the card table.
    private static func besideWidth(_ size: CGSize) -> CGFloat? {
        guard HolidayCardDoors.shared.improved, size.width > size.height else { return nil }
        let width = min(470, (size.width - 64 - besideGap) / 2, (size.height - 56 - besideBottom) / 1.2).rounded(.down)
        // An iPhone held sideways is short: the two lie smaller there, still side by side.
        return width >= (size.height < 600 ? 160 : 300) ? width : nil
    }

    /// Where "Read it in print" comes up on a big screen, so the reply stays in view: over the card's half where the two
    /// lie side by side, or beside the pair where the window leaves it a column. Nil for the middle, as on a phone, and
    /// on the half-folded Duo, where the bookmark takes the page beside the fold itself.
    private func printColumn(_ geo: GeometryProxy, pairWidth: CGFloat, sideBySide: Bool) -> ClosedRange<CGFloat>? {
        guard WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize else { return nil }
        if case .sideways(_, true) = CardTableFoldReader.fold(geo, insets: EdgeInsets()) { return nil }
        let width = geo.size.width
        if sideBySide { return 0...width / 2 }
        let start = (width + pairWidth) / 2
        return width - start >= CardTableBookmark.narrowestColumn ? start...width : nil
    }

    private var card: MailCard? {
        pair.card.card
    }

    private var reply: CardReplyCard? {
        pair.reply.cardReply
    }

    /// A photo card (cards-next 4.2): the sender's photo in its frame with its line, from the read's `front` and
    /// `photo`, as the table and Sent draw it. A stranger's photo the reader hasn't uncovered keeps its place empty.
    private var photoFront: CardPhotoFrontSpec? {
        guard let card, !card.sealed else { return nil }
        let id = pair.card.id
        let own = cardIsYours
        return CardPhotoFrontSpec(
            front: card.front,
            photo: card.photo,
            covered: !own && !photoUncovered && card.photo?.covered == true,
            strip: card.strip
        ) { own ? .sent(cardId: id, fileId: $0.fileId) : .piece(mailId: id, fileId: $0.fileId) }
    }

    /// What VoiceOver says of the card: its caption, or a photo card's own line.
    private var cardWords: String {
        let first = HolidayCardWords.firstName(pair.card.fromName)
        if let photoFront {
            if let style = photoFront.look {
                let spoken = CardPhotoStyleWords.spoken(style: style, caption: photoFront.caption)
                return "Card from \(first): \(HolidayCardWords.captionSentence(spoken))"
            }
            let line = photoFront.caption.isEmpty ? "" : ", \(photoFront.caption)"
            return "Card from \(first): a photo card\(line)."
        }
        return "Card from \(first): \(HolidayCardWords.captionSentence(card?.caption))"
    }

    /// The card's picture side: a photo card's photo in its frame, or the design.
    @ViewBuilder
    private func cardFace(_ card: MailCard) -> some View {
        if let photoFront {
            CardPhotoFrontPage(spec: photoFront, year: card.year, mailedOn: day)
        } else {
            CardTableFrontPage(
                design: card.design,
                caption: card.caption,
                paper: card.paper,
                year: card.year,
                mailedOn: day,
                strip: card.strip
            )
        }
    }

    var body: some View {
        GeometryReader { geo in
            let room = CGSize(width: geo.size.width, height: geo.size.height - 56 - 80)
            // The card and the sheet, which lies over only the card's printed strip, so the whole picture shows.
            let width = max(120, min(room.width - 40, room.height / Self.tallness, 420))
            let beside = Self.besideWidth(geo.size)
            ZStack(alignment: .top) {
                HolidayCardTableCloth(table: card?.table)
                // The Duo open like a book: the card on the left page, the reply on the right (as the table's pages).
                if case let .sideways(hingeX, true) = CardTableFoldReader.fold(geo, insets: EdgeInsets()) {
                    bookView(hingeX: hingeX, room: room)
                        .padding(.top, 56)
                } else if let beside {
                    besideView(width: beside)
                        .padding(.top, 56 + max(0, (geo.size.height - 56 - Self.besideBottom - beside * 1.2) * 0.46))
                } else {
                    pairView(width: width)
                        .padding(.top, 56 + max(0, (room.height - width * Self.tallness) / 2))
                }
                VStack {
                    HStack {
                        CardTableRoundButton(icon: .x, label: closeLabel, identifier: "cardJoinedClose", action: onClose)
                        Spacer(minLength: 0)
                        if !menuItems.isEmpty {
                            CardTableRoundButton(icon: .moreHorizontal, label: "More", identifier: "cardJoinedMore") { menuOpen.toggle() }
                        }
                    }
                    if let toast {
                        Text(toast)
                            .font(.system(size: 13.5))
                            .multilineTextAlignment(.center)
                            .foregroundStyle(MailPaper.tableCream)
                            .padding(.vertical, 9)
                            .padding(.horizontal, 15)
                            .background(MailPaper.tableToast, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .accessibilityIdentifier("cardJoinedToast")
                    }
                    Spacer(minLength: 0)
                    if beside != nil, card != nil {
                        // Side by side: the card can be turned over, as on its table.
                        CardTableAct(
                            title: cardTurned ? "Turn card back" : "Turn card over",
                            hint: CardTableBookmark.print.title,
                            primarySize: primarySize,
                            hintSize: linkSize,
                            hintLink: ("cardJoinedReadInPrint", { readsInPrint = true }),
                            primaryIdentifier: "cardJoinedTurnCard",
                            action: turnCard
                        )
                        .padding(.bottom, Spacing.s4)
                    } else {
                        Button { readsInPrint = true } label: {
                            Text(CardTableBookmark.print.title)
                                .font(.system(size: linkSize))
                                .foregroundStyle(MailPaper.tableCream)
                                .underline(color: MailPaper.tableCream.opacity(0.45))
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .mailWordHighlight()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("cardJoinedReadInPrint")
                        .padding(.bottom, Spacing.s4)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 8)
                if menuOpen {
                    menu
                        .padding(.top, 56)
                        .padding(.trailing, 12)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .zIndex(30)
                }
                if readsInPrint {
                    CardTableVerseBookmark(
                        words: .print(note: pair.reply.note ?? "", from: HolidayCardWords.firstName(pair.reply.fromName), mailedOn: day),
                        bottomInset: geo.safeAreaInsets.bottom,
                        column: printColumn(geo, pairWidth: width, sideBySide: beside != nil)
                    ) { readsInPrint = false }
                        .transition(.opacity)
                        .zIndex(40)
                }
            }
            .animation(.easeInOut(duration: 0.3), value: readsInPrint)
        }
        .environment(\.colorScheme, .dark)
        .closesOnEscape(closeLabel, enabled: !readsInPrint) {
            if menuOpen { menuOpen = false } else { onClose() }
        }
        .onAppear(perform: land)
        // An iPhone may turn sideways here too (option B, round on).
        .cardTableTurns(HolidayCardDoors.shared.improved)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cardJoined")
    }

    /// The ⋯ menu's lines, as on a card's table.
    private var menu: some View {
        VStack(spacing: 0) {
            ForEach(menuItems) { item in
                Button {
                    menuOpen = false
                    item.action()
                } label: {
                    Text(item.title)
                        .font(.system(size: linkSize))
                        .foregroundStyle(MailPaper.tableCream)
                        .frame(maxWidth: .infinity, minHeight: 42, alignment: .leading)
                        .padding(.horizontal, 12)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(item.identifier)
            }
        }
        .padding(6)
        .frame(width: 240)
        .background(MailPaper.tableMenu, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(MailPaper.tableGlassLine, lineWidth: 0.5))
        .shadow(color: .black.opacity(0.5), radius: 17, x: 0, y: 12)
        .accessibilityIdentifier("cardJoinedMenu")
    }

    /// "NOV 17": the day the reply was written, for the print's first line.
    private var day: String? {
        pair.reply.sentOn.flatMap(MailDates.parseDay).map { MailDates.postmarkDay($0, calendar: .current) }
    }

    private func pairView(width: CGFloat) -> some View {
        ZStack(alignment: .top) {
            if let card {
                Button { replyInFront = false } label: {
                    cardFace(card)
                        .frame(width: width, height: width * 1.2)
                        .pointerCardHover(cornerRadius: 3)
                        .shadow(color: .black.opacity(0.42), radius: 8, x: 2, y: 6)
                }
                .buttonStyle(.plain)
                .zIndex(replyInFront ? 0 : 1)
                .accessibilityLabel(cardWords)
                .accessibilityHint("Brings the card to the front")
                .accessibilityIdentifier("cardJoinedCard")
            }
            Button { replyInFront = true } label: {
                CardTableBack(
                    paperGrain: CardTableSmallArt.shared.paperGrain,
                    paper: reply?.paper,
                    note: pair.reply.note ?? "",
                    fromName: HolidayCardWords.firstName(pair.reply.fromName),
                    year: reply?.year ?? card?.year ?? 2026,
                    number: reply?.number,
                    signature: reply?.signature,
                    grainOpacity: 0.7,
                    strip: card?.strip
                )
                .frame(width: width, height: width * 1.2)
                .pointerCardHover(cornerRadius: 3)
                .shadow(color: .black.opacity(0.45), radius: 10, x: 3, y: 8)
            }
            .buttonStyle(.plain)
            .rotationEffect(.degrees(2))
            .offset(y: width * 1.2 * Self.sheetTop + (landed || reduceMotion ? 0 : -900))
            .zIndex(replyInFront ? 1 : 0)
            .accessibilityLabel("\(HolidayCardWords.firstName(pair.reply.fromName)) wrote back: \(pair.reply.note ?? "")")
            .accessibilityHint("Brings the reply to the front")
            .accessibilityIdentifier("cardJoinedReply")
        }
        .frame(height: width * Self.tallness, alignment: .top)
        .animation(.easeOut(duration: 0.25), value: replyInFront)
    }

    /// The card on the left page and the reply on the right, each centred on its page.
    private func bookView(hingeX: CGFloat, room: CGSize) -> some View {
        let page = max(0, min(hingeX, room.width - hingeX))
        let width = max(120, min(page - 32, room.height / 1.2, 420))
        return HStack(spacing: 0) {
            Group {
                if let card {
                    cardFace(card)
                        .frame(width: width, height: width * 1.2)
                        .shadow(color: .black.opacity(0.42), radius: 8, x: 2, y: 6)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(cardWords)
                        .accessibilityIdentifier("cardJoinedCard")
                }
            }
            .frame(width: hingeX)
            CardTableBack(
                paperGrain: CardTableSmallArt.shared.paperGrain,
                paper: reply?.paper,
                note: pair.reply.note ?? "",
                fromName: HolidayCardWords.firstName(pair.reply.fromName),
                year: reply?.year ?? card?.year ?? 2026,
                number: reply?.number,
                signature: reply?.signature,
                grainOpacity: 0.7,
                strip: card?.strip
            )
            .frame(width: width, height: width * 1.2)
            .shadow(color: .black.opacity(0.45), radius: 10, x: 3, y: 8)
            .rotationEffect(.degrees(2))
            .offset(y: landed || reduceMotion ? 0 : -900)
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(HolidayCardWords.firstName(pair.reply.fromName)) wrote back: \(pair.reply.note ?? "")")
            .accessibilityIdentifier("cardJoinedReply")
        }
        .frame(height: room.height)
    }

    /// The reply sheet comes down onto the card, with the set-down sound and one tap.
    private func land() {
        sounds.preload()
        guard !landed else { return }
        withAnimation(reduceMotion ? nil : .spring(duration: 0.55, bounce: 0.08)) { landed = true }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: reduceMotion ? 0 : 450_000_000)
            sounds.play(.down)
            haptics.tap(.soft)
        }
    }
}

// MARK: Side by side (cards on big screens)

private extension CardTableJoinedPage {
    /// What VoiceOver says of the card turned over: the note it carried.
    var cardBackWords: String {
        "\(HolidayCardWords.firstName(pair.card.fromName)) wrote: \(pair.card.note ?? "")"
    }

    /// The card's note side, as it came.
    func cardBack(_ card: MailCard) -> some View {
        CardTableBack(
            paperGrain: CardTableSmallArt.shared.paperGrain,
            paper: card.paper,
            note: pair.card.note ?? "",
            fromName: HolidayCardWords.firstName(pair.card.fromName),
            year: card.year,
            number: card.number,
            signature: card.signature,
            grainOpacity: 0.7,
            strip: card.strip
        )
    }

    /// Side by side on a wide screen: the card on the left, which turns over to the note it carried, and the reply on the
    /// right, turned 2° as it lay down.
    func besideView(width: CGFloat) -> some View {
        HStack(alignment: .top, spacing: Self.besideGap) {
            if let card {
                Button(action: turnCard) {
                    HolidayCardFlip(showBack: cardTurned) {
                        cardFace(card)
                            .frame(width: width, height: width * 1.2)
                    } back: {
                        cardBack(card)
                            .frame(width: width, height: width * 1.2)
                    }
                    .shadow(color: .black.opacity(0.42), radius: 8, x: 2, y: 6)
                    .pointerCardHover(cornerRadius: 3)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(cardTurned ? cardBackWords : cardWords)
                .accessibilityHint("Turns the card over")
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("cardJoinedCard")
            }
            CardTableBack(
                paperGrain: CardTableSmallArt.shared.paperGrain,
                paper: reply?.paper,
                note: pair.reply.note ?? "",
                fromName: HolidayCardWords.firstName(pair.reply.fromName),
                year: reply?.year ?? card?.year ?? 2026,
                number: reply?.number,
                signature: reply?.signature,
                grainOpacity: 0.7,
                strip: card?.strip
            )
            .frame(width: width, height: width * 1.2)
            .shadow(color: .black.opacity(0.45), radius: 10, x: 3, y: 8)
            .rotationEffect(.degrees(2))
            .offset(y: landed || reduceMotion ? 0 : -900)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(HolidayCardWords.firstName(pair.reply.fromName)) wrote back: \(pair.reply.note ?? "")")
            .accessibilityIdentifier("cardJoinedReply")
        }
        .frame(maxWidth: .infinity)
    }

    /// Side by side: the card turns over, with the sound of the card on the table and a light tap.
    func turnCard() {
        cardTurned.toggle()
        sounds.play(.slide)
        haptics.tap(.light)
    }
}
