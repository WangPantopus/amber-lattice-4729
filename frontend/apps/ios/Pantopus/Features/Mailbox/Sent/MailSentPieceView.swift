//
//  MailSentPieceView.swift
//  Pantopus
//
//  A sent card, opened from Sent (Mail canvas, boards "M3-SentCard" and
//  "M4-SentEmail"): Back to Sent, "Your card to <name>" (then, when its
//  email didn't go out, `MailSentEmailBox` with Email it again), the
//  envelope as it lies in their Mailbox, the card you sent (both sides,
//  your note), its trail, and Take it back while it can be. Like real mail,
//  a card never tells its sender when it was opened.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

struct MailSentPieceView: View {
    @State private var viewModel: MailSentPieceViewModel
    /// Beside Sent on the open Duo, Sent itself is the way back (`mailPieceShowsBack`).
    @Environment(\.mailPieceShowsBack) private var showsBack
    /// Back to Sent.
    private let onBack: () -> Void
    /// "Send this card to someone else": the send flow with this card's picture (experience plan Part 6).
    private let onSendThisCard: ((String) -> Void)?
    @State private var showBack = false
    /// A long note's first leaf: 0 on the back, 1 lifted by Read on (plan Part 9).
    @State private var leafLift = 0.0
    /// "See it the way they did": the real moment, full screen.
    @State private var tableContent: CardTableContent?
    @State private var tableSharesSealed = false
    /// "Public link" as last changed in a share sheet on this page; nil until one changes it. The page's Share and the
    /// table are both built from Sent's read, which is from before the change: kept in either of them alone, the other
    /// (and the table opened again) showed the switch off while the card was public.
    @State private var publicChange: CardPublicLink?

    init(viewModel: MailSentPieceViewModel, onSendThisCard: ((String) -> Void)? = nil, onBack: @escaping () -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onSendThisCard = onSendThisCard
        self.onBack = onBack
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            header
            // On an iPad page wide enough the card keeps the main column and what can be done with it, its trail
            // and Take it back sit in a panel beside it.
            MailPadPanelPage { panelWidth in
                switch viewModel.state {
                case let .loaded(piece):
                    paneled(panelWidth: panelWidth) { pieceItself(piece) } aside: { pieceAside(piece) }
                case .loading:
                    paneled(panelWidth: panelWidth) { loadingPiece } aside: { loadingAside }
                case .error, .gone:
                    oneColumn
                }
            } narrow: {
                oneColumn
            }
        }
        .background(Theme.Color.appBg.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .task { await viewModel.load() }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailSentPiece")
        .mailSentToast($viewModel.toast)
        .modifier(CardTablePreviewCover(
            content: $tableContent,
            owner: viewModel,
            closeLabel: "Back to your card",
            isSender: true,
            sharesSealed: tableSharesSealed
        ) { keepPublicChange($0) })
    }

    /// The table's Share or the page's changed "Public link": the new id (nil: private), for both.
    private func keepPublicChange(_ publicId: String?) {
        publicChange = CardPublicLink(cardId: viewModel.id, publicId: publicId)
    }

    /// The card for the table and for Share, with "Public link" as last changed here.
    private func tableCard(_ piece: MailSentPiece, envelope: MailPieceModel) -> CardTableContent {
        var content = CardTableContent(sent: piece, from: envelope.from, mailedOn: envelope.postmarkDate)
        if let publicChange, publicChange.cardId == piece.id { content.publicLink?.publicId = publicChange.publicId }
        return content
    }

    private var oneColumn: some View {
        ScrollView {
            content
                .frame(maxWidth: 560)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s8)
                .frame(maxWidth: .infinity)
        }
        .refreshable { await viewModel.load() }
    }

    private func paneled(
        panelWidth: CGFloat,
        @ViewBuilder main: () -> some View,
        @ViewBuilder aside: () -> some View
    ) -> some View {
        ScrollView {
            HStack(alignment: .top, spacing: WideLayout.gap) {
                VStack(alignment: .leading, spacing: 18) {
                    main()
                }
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
                VStack(alignment: .leading, spacing: 18) {
                    aside()
                }
                // Its own height: the trail's line would otherwise stretch to the card's beside it.
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, Spacing.s1)
                .frame(width: panelWidth)
            }
            .padding(.horizontal, WideLayout.margin)
            .padding(.top, Spacing.s1)
            .padding(.bottom, Spacing.s8)
        }
        .refreshable { await viewModel.load() }
    }

    /// After "Take your card back?": gone from Sent, and back to it.
    private func confirmTakeBack() {
        Task {
            guard await viewModel.takeBack() else { return }
            NotificationCenter.default.post(name: .mailboxSentChanged, object: viewModel.id)
            onBack()
        }
    }

    @ViewBuilder
    private var header: some View {
        if showsBack {
            MailSentBackButton(onBack: onBack)
                // On an iPad, in the window's top-left corner.
                .topBarSpansWindow()
        } else {
            Color.clear.frame(height: Spacing.s4)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loadingPiece
        case let .error(message):
            ErrorState(headline: "Couldn't load your mail", message: message) {
                await viewModel.retry()
            }
            .padding(.top, Spacing.s8)
        case let .gone(message):
            ErrorState(
                // A heading, like "Couldn't load your mail": no closing period.
                headline: HolidayCardWords.withoutPeriod(message),
                message: "Go back to Sent to see the mail you’ve sent.",
                retryTitle: "Back to Sent"
            ) {
                // Sent drops it too, and the flag follows.
                NotificationCenter.default.post(name: .mailboxSentChanged, object: viewModel.id)
                onBack()
            }
            .padding(.top, Spacing.s8)
            .accessibilityIdentifier("mailSentPieceGone")
        case let .loaded(piece):
            loaded(piece)
        }
    }

    private var loadingPiece: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 240, height: 28)
            Shimmer(width: 200, height: 14)
            Shimmer(height: 150, cornerRadius: Radii.sm)
            Shimmer(height: 360, cornerRadius: Radii.sm)
        }
        .padding(.top, Spacing.s2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading your mail")
    }

    /// The panel beside it on an iPad: what can be done with it, then its trail.
    private var loadingAside: some View {
        VStack(spacing: 10) {
            Shimmer(height: 48, cornerRadius: Radii.lg)
            Shimmer(height: 48, cornerRadius: Radii.lg)
            Shimmer(height: 150, cornerRadius: Radii.lg)
        }
        .accessibilityHidden(true)
    }

    private func loaded(_ piece: MailSentPiece) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            pieceItself(piece)
            pieceAside(piece)
        }
    }

    /// Who it's to, the envelope as it lies in their Mailbox and what you sent.
    @ViewBuilder
    private func pieceItself(_ piece: MailSentPiece) -> some View {
        let first = MailSentWords.recipientFirst(piece)
        let envelope = MailPieceModel.sent(piece)
        let delivered = piece.status == .delivered || piece.status == .claimed
        let waiting = piece.byLink ? "Once someone opens your link" : (piece.byEmail ? "Once they claim it" : "Addressed to \(first)")
        let mailbox = delivered ? "In \(HolidayCardWords.possessive(first)) Mailbox" : waiting
        Group {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: piece.byLink && piece.status != .claimed
                    ? "Your card by link"
                    : "Your \(piece.isLetter ? "letter" : "card") to \(piece.toName)")
                    .font(.system(size: 24, weight: .bold))
                    .tracking(-0.36)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(verbatim: MailSentWords.sentLine(piece))
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, Spacing.s1)
            // A card that travels: how far it has gone, and its journey (travelling card plan Part 6).
            if let travel = piece.travel {
                MailSentTravelLine(travel: travel)
            }
            // An email that didn't go out shows first, before the envelope and the card.
            MailSentEmailBox(piece: piece, viewModel: viewModel)
            section(mailbox) {
                MailPieceView(model: envelope)
                // While nobody has opened it, its link can still be copied.
                if piece.byLink, piece.canTakeBack {
                    CardTableLinkActions(cardId: piece.id, link: nil, fromName: envelope.from, thankYou: piece.card.thankYou)
                }
            }
            if piece.isLetter {
                section("The letter you sent") {
                    SentLetterText(piece: piece)
                }
            } else {
                section("The card you sent") { theCard(piece, envelope: envelope) }
            }
        }
    }

    /// What can be done with it, its trail and Take it back: after it on a phone, beside it on an iPad.
    @ViewBuilder
    private func pieceAside(_ piece: MailSentPiece) -> some View {
        let envelope = MailPieceModel.sent(piece)
        Group {
            if LaunchFeatures.cardTable, !piece.isLetter {
                let content = tableCard(piece, envelope: envelope)
                VStack(spacing: 10) {
                    HolidayCardPaperButton(title: "See it the way they did", fullWidth: true) {
                        tableSharesSealed = piece.sealed
                        tableContent = content
                    }
                    .accessibilityIdentifier("mailSentSeeIt")
                    if let travel = piece.travel {
                        MailSentJourneyButton(travel: travel)
                    }
                    // Never a photo card's (cards-next 4.2).
                    if !content.isPhotoCard {
                        CardTableSentShareButton(content: content, sharesSealed: piece.sealed) { keepPublicChange($0) }
                    }
                }
            }
            sendAgain(piece)
            joinedButton(piece)
            trail(piece)
            if piece.canTakeBack || piece.cardReply?.canTakeBack == true {
                takeBack(piece)
            } else if let error = viewModel.takeBackError {
                errorLine(error)
            }
        }
    }

    /// The picture side (turning over to the back) and the back with your note.
    private func theCard(_ piece: MailSentPiece, envelope: MailPieceModel) -> some View {
        let note = MailPieceModel.firstText(piece.note) ?? ""
        let from = envelope.from
        let front = HolidayCardFront(
            design: piece.card.design,
            caption: piece.card.caption,
            paper: piece.card.paper,
            height: piece.card.height,
            year: piece.card.year,
            // Before the carrier's postmark, the day you sent it (as the web).
            mailedOn: envelope.isPostmarked
                ? envelope.postmarkDate
                : MailDates.parse(piece.sentAt).map { MailDates.postmarkDay($0, calendar: .current) },
            // A photo card (cards-next 4.2): your photo in its frame.
            photoFront: CardPhotoFrontSpec(front: piece.card.front, photo: piece.card.photo, strip: piece.card.strip) {
                .sent(cardId: piece.id, fileId: $0.fileId)
            },
            strip: piece.card.strip
        )
        .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
        .shadow(color: MailPaper.cardShadow.opacity(0.28), radius: 15, x: 0, y: 14)
        func backFace(_ leaf: CardTableLeaf) -> some View {
            HolidayCardBack(
                paper: piece.card.paper,
                fromName: from,
                year: piece.card.year,
                noteText: note,
                leaf: leaf,
                strip: piece.card.strip
            ) { width in
                HolidayCardReadNote(text: note, number: piece.card.number, cardWidth: width, leaf: leaf)
            }
            .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
        }
        let back = backFace(.whole).shadow(color: MailPaper.cardShadow.opacity(0.28), radius: 15, x: 0, y: 14)
        return VStack(spacing: 18) {
            // A long note runs onto a second leaf on the card that turns over (plan Part 9); the still under it stays one side.
            HolidayCardFlip(showBack: showBack) {
                front
            } back: {
                HolidayCardTurningBack(note: note, lift: leafLift) { backFace($0) }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Your card: \(HolidayCardWords.captionSentence(piece.card.caption)) On the back: \(note)")
            .rotationEffect(.degrees(-1))
            HolidayCardTurnButton(showBack: $showBack, leafLift: $leafLift, note: note)
                .accessibilityIdentifier("mailSentPieceTurn")
            front.hidden()
                .overlay { back }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("On the back: \(note) From \(HolidayCardWords.withoutPeriod(from)).")
                .rotationEffect(.degrees(1))
            ownMedia(piece, from: from)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, Spacing.s1)
    }

    /// Where it has been: done steps filled, the rest hollow with "· not
    /// yet", and the lock note.
    private func trail(_ piece: MailSentPiece) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text("Its trail")
                .font(.system(size: 11, weight: .semibold))
                .tracking(0.66)
                .textCase(.uppercase)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.bottom, Spacing.s3)
                .accessibilityAddTraits(.isHeader)
            ForEach(Array(piece.trail.enumerated()), id: \.offset) { index, step in
                trailStep(step, piece: piece, isLast: index == piece.trail.count - 1)
            }
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.lock, size: 15, color: Theme.Color.appTextStrong)
                    .padding(.top, 1)
                Text("Mail never tells you when it was opened.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .padding(.top, Spacing.s4)
            .accessibilityElement(children: .combine)
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailSentTrail")
    }

    private func trailStep(_ step: MailSentPiece.TrailStep, piece: MailSentPiece, isLast: Bool) -> some View {
        let detail = MailSentWords.trailDetail(step)
        return HStack(alignment: .top, spacing: 14) {
            ZStack(alignment: .top) {
                if !isLast {
                    Rectangle()
                        .fill(Theme.Color.appBorder)
                        .frame(width: 2)
                        .padding(.top, 8)
                        .frame(maxHeight: .infinity)
                }
                Circle()
                    .fill(step.done ? dotColor(step) : Theme.Color.appSurface)
                    .overlay(Circle().strokeBorder(step.done ? Color.clear : Theme.Color.appTextMuted, lineWidth: 2))
                    .frame(width: 14, height: 14)
                    .padding(.top, 3)
            }
            .frame(width: 14)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(verbatim: MailSentWords.trailTitle(step, piece: piece))
                    .font(.system(size: 15, weight: step.done ? .semibold : .regular))
                    .foregroundStyle(step.done ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if let detail {
                    Text(verbatim: detail)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .padding(.bottom, isLast ? 0 : Spacing.s4)
        }
        .accessibilityElement(children: .combine)
    }
}

private extension MailSentPieceView {
    func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(verbatim: title)
                .font(.system(size: 11, weight: .semibold))
                .tracking(0.66)
                .textCase(.uppercase)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }

    /// Sealed in wax red, with them in green, a card back unopened in grey,
    /// the carrier and the email in ink (the web's colors).
    func dotColor(_ step: MailSentPiece.TrailStep) -> Color {
        switch step.step {
        case "sealed": MailPaper.wax
        case "delivered", "joined", "opens": Theme.Color.success
        case "returned", "not_delivered": Theme.Color.appTextMuted
        default: Theme.Color.appTextStrong
        }
    }

    func errorLine(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("mailSentPieceError")
    }
}

/// "‹ Sent" at the top of the page.
private struct MailSentBackButton: View {
    let onBack: () -> Void

    var body: some View {
        Button(action: onBack) {
            HStack(spacing: 2) {
                Icon(.chevronLeft, size: 24, color: Theme.Color.primary600)
                Text("Sent")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(Theme.Color.primary600)
            }
            .padding(.leading, Spacing.s1)
            .padding(.trailing, Spacing.s2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back to Sent")
        .accessibilityIdentifier("mailSentPieceBack")
        .padding(.horizontal, Spacing.s1)
        .padding(.top, Spacing.s2)
    }
}

private struct SentLetterText: View {
    let piece: MailSentPiece

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if let subject = piece.subject { Text(verbatim: subject).font(.headline) }
            Text(verbatim: piece.note ?? "")
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s5)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg))
    }
}

private extension MailSentPieceView {
    /// Your own photo beside the card, never covered (memories plan step 4).
    @ViewBuilder
    func ownMedia(_ piece: MailSentPiece, from: String) -> some View {
        // A photo card's photo is its front, not beside it (cards-next 4.2).
        let photo = piece.card.front == nil ? piece.card.photo : nil
        if photo != nil || piece.card.voice != nil {
            CardMediaBeside(
                photo: photo,
                voice: piece.card.voice,
                from: .sent(cardId: piece.id),
                number: piece.card.number,
                moodName: piece.card.mood,
                day: piece.envelope.postmarkedOn ?? piece.sentAt,
                fromName: from,
                forName: piece.toName
            )
            .padding(.top, -Spacing.s6)
            .accessibilityIdentifier("mailSentPhoto")
        }
    }
}

private extension MailSentPieceView {
    /// "Changed your mind?" while it can still come back.
    func takeBack(_ piece: MailSentPiece) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                Icon(.calendarClock, size: 20, color: MailPaper.cardLink)
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    Text("Changed your mind?")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(MailPaper.cardText)
                    Text(verbatim: MailSentWords.takeBackLine(piece))
                        .font(.system(size: 13))
                        .foregroundStyle(MailPaper.cardTextMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    viewModel.confirmsTakeBack = true
                } label: {
                    ZStack {
                        Text("Take it back").opacity(viewModel.takingBack ? 0 : 1)
                        if viewModel.takingBack { ProgressView().tint(MailPaper.wax) }
                    }
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(MailPaper.wax)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(MailPaper.wax, lineWidth: 1.5))
                    .contentShape(Rectangle())
                    .pointerHighlight()
                }
                .buttonStyle(.plain)
                .disabled(viewModel.takingBack)
                .accessibilityIdentifier("mailSentPieceTakeBack")
                .confirmationDialog(
                    piece.cardReply == nil ? "Take your card back?" : "Take your reply back?",
                    isPresented: $viewModel.confirmsTakeBack,
                    titleVisibility: .visible
                ) {
                    Button("Take it back", role: .destructive, action: confirmTakeBack)
                        .accessibilityIdentifier("mailSentTakeBackConfirm")
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text(MailSentWords.takeBackConfirm(piece, postage: HolidayCardWords.postageOn))
                }
            }
            if let error = viewModel.takeBackError {
                errorLine(error)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .background(MailPaper.cardNote, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(MailPaper.cardRowLine, lineWidth: 1))
    }

    /// The card and its reply as one joined card (experience plan Part 3): your reply ("See it the way they did"), or
    /// the reply to your card ("Nora wrote back").
    @ViewBuilder
    func joinedButton(_ piece: MailSentPiece) -> some View {
        if let pair = viewModel.replyPair {
            let title = piece.cardReply != nil ? "See it the way they did" : CardReplyWords.slip(pair.reply.fromName)
            HolidayCardPaperButton(title: title, fullWidth: true) { viewModel.joined = pair }
                .accessibilityIdentifier("mailSentJoined")
                .fullScreenCover(item: $viewModel.joined) { pair in
                    // Your card with their reply, or their card with yours.
                    CardTableJoinedPage(pair: pair, cardIsYours: piece.cardReply == nil, closeLabel: "Back to your card") {
                        viewModel.joined = nil
                    }
                }
        }
    }

    /// "Send this card to someone else" (experience plan Part 6), when another card can go now with its picture.
    @ViewBuilder
    func sendAgain(_ piece: MailSentPiece) -> some View {
        if !piece.isLetter, viewModel.canSendAnother, viewModel.offers(piece.card.design), let onSendThisCard {
            HolidayCardPaperButton(title: "Send this card to someone else", fullWidth: true) {
                onSendThisCard(piece.card.design)
            }
            .accessibilityIdentifier("mailSentSendAgain")
        }
    }
}
