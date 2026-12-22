//
//  MailSentShelf.swift
//  Pantopus
//
//  Sent, under the Mailbox's drawer chips (Mail canvas, board "M2-Sent"):
//  "What you've sent, newest first." The cards still waiting for the 7 a.m.
//  pickup lie in a sunken well, their envelopes not postmarked yet, each
//  with Take it back; then the rest by the day they were sent, each
//  envelope as they got it (postmarked, never torn open), its picture and
//  where it is now. Never when it was opened.
//

import SwiftUI

struct MailSentShelf: View {
    let viewModel: MailSentViewModel
    let onOpen: (MailSentPiece) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text("What you’ve sent, newest first.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
            content
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailSent")
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            MailPieceGrid {
                ForEach(0..<(WideLayout.isBigScreen ? 6 : 3), id: \.self) { _ in
                    Shimmer(height: 150, cornerRadius: Radii.sm)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading what you’ve sent")
        case .empty:
            EmptyState(
                icon: .send,
                headline: "Nothing sent yet.",
                subcopy: "Letters and cards you send show up here, with when they arrive.",
                cta: nil
            )
            .padding(.top, Spacing.s8)
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("mailSentEmpty")
        case let .error(message):
            ErrorState(headline: "Couldn't load your mail", message: message) {
                await viewModel.retry()
            }
            .padding(.top, Spacing.s8)
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("mailSentError")
        case .loaded:
            loaded
        }
    }

    private var loaded: some View {
        Group {
            if WideLayout.mayBeBigScreen {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    waitingWell
                    let days = viewModel.days
                    if !days.isEmpty {
                        MailPieceGrid(spacing: Self.gap) {
                            ForEach(days) { day in
                                // The grid's gap runs under a title too; a title sits nearer its first piece.
                                mailDay(title: dayTitle(day.title).padding(.bottom, Self.underTitle - Self.gap)) {
                                    ForEach(day.pieces) { piece in
                                        dayRow(piece)
                                    }
                                }
                            }
                        }
                        .padding(.top, viewModel.waiting.isEmpty ? 0 : Self.gap)
                    }
                    footer
                        .padding(.top, Self.gap)
                }
            } else {
                LazyVStack(alignment: .leading, spacing: Self.gap) {
                    waitingWell
                    ForEach(viewModel.days) { day in
                        VStack(alignment: .leading, spacing: Self.underTitle) {
                            dayTitle(day.title)
                            VStack(alignment: .leading, spacing: Self.gap) {
                                ForEach(day.pieces) { piece in
                                    dayRow(piece)
                                }
                            }
                        }
                    }
                    footer
                }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s4)
    }

    /// Between the pieces.
    private static let gap: CGFloat = 22
    /// Between a day's title and its first piece.
    private static let underTitle: CGFloat = 10

    /// The cards the 7 a.m. pickup hasn't taken yet, in their sunken well.
    @ViewBuilder
    private var waitingWell: some View {
        let waiting = viewModel.waiting
        if !waiting.isEmpty {
            VStack(alignment: .leading, spacing: Self.underTitle) {
                dayTitle("Waiting for pickup")
                Group {
                    let rows = ForEach(waiting) { row($0) }
                    if WideLayout.mayBeBigScreen {
                        MailPieceGrid { rows }
                    } else {
                        VStack(alignment: .leading, spacing: Spacing.s4) { rows }
                    }
                }
                .padding(Spacing.s3)
                .background(MailPaper.counter, in: RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
                .overlay(alignment: .top) {
                    // The well's lit lip, as on the Counter.
                    RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous)
                        .strokeBorder(.white.opacity(0.7), lineWidth: 1)
                        .mask(alignment: .top) { Rectangle().frame(height: 2) }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("mailSentWaiting")
            }
        }
    }

    /// A day's piece; the last one asks for the next page.
    private func dayRow(_ piece: MailSentPiece) -> some View {
        row(piece)
            .onAppear {
                if piece.id == viewModel.items.last?.id {
                    Task { await viewModel.loadMoreIfNeeded() }
                }
            }
    }

    private func dayTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 11, weight: .semibold))
            .tracking(0.7)
            .textCase(.uppercase)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }

    private func row(_ piece: MailSentPiece) -> some View {
        MailSentRow(
            piece: piece,
            isTakingBack: viewModel.takingBack == piece.id,
            error: viewModel.takeBackError?.id == piece.id ? viewModel.takeBackError?.message : nil,
            confirmsTakeBack: Binding(
                get: { viewModel.confirmsTakeBack?.id == piece.id },
                set: { if !$0, viewModel.confirmsTakeBack?.id == piece.id { viewModel.confirmsTakeBack = nil } }
            ),
            onOpen: { onOpen(piece) },
            onTakeBack: { viewModel.confirmsTakeBack = piece },
            onConfirmTakeBack: { Task { await viewModel.takeBack(piece) } }
        )
    }

    /// The next page's spinner, or why it didn't come.
    @ViewBuilder
    private var footer: some View {
        if let error = viewModel.loadMoreError {
            VStack(spacing: Spacing.s2) {
                Text(error)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                Button("Try again") { Task { await viewModel.retryLoadMore() } }
                    .font(.system(size: 14, weight: .semibold))
                    .frame(minHeight: 44)
                    .mailWordHighlight()
                    .accessibilityIdentifier("mailSentLoadMoreRetry")
            }
            .frame(maxWidth: .infinity)
        } else if viewModel.next != nil {
            ProgressView()
                .frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityLabel("Loading more of what you’ve sent")
        }
    }
}

/// A sent card: its envelope as they got it, its picture and where it is
/// now, opening its page; Take it back while it can be.
private struct MailSentRow: View {
    let piece: MailSentPiece
    let isTakingBack: Bool
    let error: String?
    /// "Take your card back?" for this card, from its own button.
    @Binding var confirmsTakeBack: Bool
    let onOpen: () -> Void
    let onTakeBack: () -> Void
    let onConfirmTakeBack: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .bottomTrailing) {
                Button(action: onOpen) {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        MailPieceView(model: .sent(piece))
                            .mailOpenOutline(id: piece.id)
                        HStack(spacing: 10) {
                            if let thumb = CardFrontThumb.shown(piece.card.frontThumb) {
                                // A photo card: its own photo in its frame (the round on).
                                CardFrontThumbFace(thumb: thumb, year: piece.card.year, strip: piece.card.strip)
                                    .frame(width: 30)
                                    .clipShape(RoundedRectangle(cornerRadius: 2, style: .continuous))
                                    .shadow(color: MailPaper.cardShadow.opacity(0.25), radius: 3, x: 0, y: 2)
                                    .rotationEffect(.degrees(-3))
                            } else if !piece.isLetter {
                                HolidayCardPictureView(
                                    design: piece.card.design, paper: piece.card.paper, height: piece.card.height, thumb: true
                                )
                                .frame(width: 30)
                                .clipShape(RoundedRectangle(cornerRadius: 2, style: .continuous))
                                .shadow(color: MailPaper.cardShadow.opacity(0.25), radius: 3, x: 0, y: 2)
                                .rotationEffect(.degrees(-3))
                            }
                            VStack(alignment: .leading, spacing: Spacing.s0) {
                                Text(verbatim: MailSentWords.toLine(piece))
                                    .foregroundStyle(Theme.Color.appTextStrong)
                                Text(verbatim: MailSentWords.statusLine(piece))
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            .font(.system(size: 13))
                            .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: piece.canTakeBack ? 116 : Spacing.s0)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(MailPieceButtonStyle())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(MailSentWords.toLine(piece)). \(MailSentWords.statusLine(piece)).")
                .accessibilityHint("Shows the mail and its trail.")
                .accessibilityAddTraits(.isButton)
                .mailOpenSelection(id: piece.id)
                .accessibilityIdentifier("mailSentRow.\(piece.id)")
                .mailRowEffects(id: piece.id)
                if piece.canTakeBack {
                    Button(action: onTakeBack) {
                        ZStack {
                            Text("Take it back").opacity(isTakingBack ? 0 : 1)
                            if isTakingBack { ProgressView() }
                        }
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .disabled(isTakingBack)
                    .accessibilityLabel("Take it back")
                    .accessibilityIdentifier("mailSentTakeBack.\(piece.id)")
                    .confirmationDialog("Take your card back?", isPresented: $confirmsTakeBack, titleVisibility: .visible) {
                        Button("Take it back", role: .destructive, action: onConfirmTakeBack)
                            .accessibilityIdentifier("mailSentTakeBackConfirm")
                        Button("Cancel", role: .cancel) {}
                    } message: {
                        Text(MailSentWords.takeBackConfirm(piece, postage: HolidayCardWords.postageOn))
                    }
                }
            }
            if let error {
                Text(verbatim: error)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
