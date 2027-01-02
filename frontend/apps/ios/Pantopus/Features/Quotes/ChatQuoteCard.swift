//
//  ChatQuoteCard.swift
//  Pantopus
//
//  A business's quote as its card in a conversation (business Wave C), drawn
//  like the invoice card beside it. The server writes it as a `system` message
//  and reads its state live for the viewer; the card shows what it says: who
//  it is from, what for, the price, when, its state in the server's words, and
//  the buttons the server allows. Tapping the card opens the whole quote.
//  Mirrors Android `ChatQuoteCard` (same tags).
//

import SwiftUI

struct ChatQuoteCardView: View {
    let row: ChatQuoteCardRow
    /// The whole quote: every line, the note, the deposit.
    let onOpen: @MainActor () -> Void
    /// Whether accepting may go on from here: the card doesn't show the quote's note.
    let termsAreRead: @MainActor () async -> Bool
    let onAction: @MainActor (BusinessQuoteAction) -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.quoteOpenBeside) private var openBeside

    private var card: BusinessQuoteCardDTO {
        row.card
    }

    /// This quote is the one in the panel beside the conversation.
    private var isOpenBeside: Bool {
        openBeside == card.id
    }

    var body: some View {
        VStack(alignment: row.side == .outgoing ? .trailing : .leading, spacing: Spacing.s1) {
            cardBody
            if let stamp = row.stamp {
                Text(stamp)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.horizontal, Spacing.s1)
            }
        }
        .frame(maxWidth: .infinity, alignment: row.side == .outgoing ? .trailing : .leading)
        .padding(.vertical, Spacing.s1)
    }

    private var cardBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Button { onOpen() } label: {
                QuoteSummary(card: card)
                    .contentShape(Rectangle())
                    .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the whole quote")
            .accessibilityAddTraits(isOpenBeside ? .isSelected : [])
            .accessibilityIdentifier("chatQuoteCard.open")
            if QuoteButtons.hasAny(card, problem: row.problem) {
                QuoteButtons(
                    card: card,
                    isBusy: row.isBusy,
                    problem: row.problem,
                    termsAreRead: termsAreRead,
                    onAction: onAction
                )
            }
        }
        .padding(Spacing.s3)
        // The invoice card's width; large text takes the whole row.
        .frame(width: dynamicTypeSize.isAccessibilitySize ? nil : 272, alignment: .leading)
        .frame(maxWidth: dynamicTypeSize.isAccessibilitySize ? .infinity : nil, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(isOpenBeside ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOpenBeside ? 2 : 1)
        )
        .shadow(color: Theme.Color.appText.opacity(0.06), radius: 6, y: 2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chatQuoteCard")
    }
}

/// What a quote is, at a glance: from whom, what for, the price and its state, when, and one quiet line. A closed
/// quote is quiet, its title, price and state alone, so the one that still stands is the one that is seen.
struct QuoteSummary: View {
    let card: BusinessQuoteCardDTO
    /// At the top of the whole quote, where nothing is left out.
    var isFull = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(.fileText, size: 15, strokeWidth: 2.2, color: Theme.Color.business)
                    .frame(width: 26, height: 26)
                    .background(Theme.Color.businessBg, in: Circle())
                    .accessibilityHidden(true)
                Text(card.partyLine)
                    .scaledFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(card.title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(card.isOver ? Theme.Color.appTextSecondary : Theme.Color.appText)
                    .lineLimit(3)
                if !isQuiet, let lines = card.linesText {
                    Text(lines)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                }
                if !isQuiet, let source = card.sourceText {
                    Text(source)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("chatQuoteCard.source")
                }
            }
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    price
                    Spacer(minLength: Spacing.s2)
                    QuoteStateChip(card: card)
                }
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    price
                    QuoteStateChip(card: card)
                }
            }
            if !isQuiet, let when = card.whenText {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                    Icon(.calendar, size: 13, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(when)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appText)
                }
            }
            if !isQuiet, let detail = card.detailText {
                Text(detail)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            // The job is still on, its visit unscheduled: until when a new one can be booked.
            if !isQuiet, let visit = card.visitText {
                Text(visit)
                    .scaledFont(12.5, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("chatQuoteCard.visit")
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var isQuiet: Bool {
        card.isOver && !isFull
    }

    private var price: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(card.totalText)
                .scaledFont(card.isOver ? 15 : 22, weight: card.isOver ? .regular : .bold)
                .monospacedDigit()
                .foregroundStyle(card.isOver ? Theme.Color.appTextSecondary : Theme.Color.appText)
                .accessibilityIdentifier("chatQuoteCard.amount")
            if !card.isOver, let before = card.previousTotalText {
                Text("was \(before)")
                    .scaledFont(12.5)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fixedSize()
    }
}

/// The state pill: the server's words; only the colour comes from the state. Drawn like `StatusChip`, growing with the
/// reader's text, and read out as its words alone.
struct QuoteStateChip: View {
    let card: BusinessQuoteCardDTO

    var body: some View {
        HStack(spacing: Spacing.s1) {
            if let icon { Icon(icon, size: 14, color: colors.text) }
            Text(card.label)
                .scaledFont(12)
                .foregroundStyle(colors.text)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s1)
        .background(colors.background, in: RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(card.label)
        .accessibilityIdentifier("chatQuoteCard.status")
    }

    private var colors: (text: Color, background: Color) {
        switch card.state {
        case "sent" where card.isCustomer: (Theme.Color.warning, Theme.Color.warningBg)
        case "accepted", "done": (Theme.Color.success, Theme.Color.successBg)
        default: (Theme.Color.appTextSecondary, Theme.Color.appSurfaceSunken)
        }
    }

    private var icon: PantopusIcon? {
        switch card.state {
        case "sent": .clock
        case "accepted", "done": .check
        case "declined", "withdrawn", "expired": .xCircle
        case "replaced": .repeat2
        default: nil
        }
    }
}

extension BusinessQuoteCardDTO {
    /// "Quote from Marlow & Co." to the customer, "Quote for Priya" to the business.
    var partyLine: String {
        isCustomer
            ? "Quote from \(business?.displayName ?? "a business")"
            : "Quote for \(customer?.displayName ?? "a customer")"
    }

    /// Closed without a yes: drawn quietly.
    var isOver: Bool {
        ["declined", "expired", "withdrawn", "replaced"].contains(state)
    }
}
