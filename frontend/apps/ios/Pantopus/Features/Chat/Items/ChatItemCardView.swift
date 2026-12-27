//
//  ChatItemCardView.swift
//  Pantopus
//
//  The card of anything in Pantopus, as the server worked it out for this
//  reader. One view draws every kind; what differs (words, picture, buttons) is
//  in the card itself.
//

import SwiftUI

enum ChatItemIcon {
    private static let icons: [String: PantopusIcon] = [
        "calendar": .calendar, "clock": .clock, "message": .messageCircle, "moment": .sparkles, "store": .store, "tag": .tag,
        "heart": .heart, "briefcase": .briefcase, "bag": .shoppingBag, "user": .user, "broadcast": .radioTower,
        "newspaper": .newspaper, "receipt": .receiptText, "home": .home, "hand": .hand, "pin": .mapPin, "users": .users
    ]

    static func named(_ name: String) -> PantopusIcon {
        icons[name] ?? .sparkles
    }
}

/// A square for a list or beside a name: the picture, or the kind's icon.
struct ChatItemThumb: View {
    let card: ChatItemCardDTO
    var side: CGFloat = 44

    /// A face or a logo sits beside the name; any other picture runs across the card.
    static let smallPictures: Set<String> = ["person", "beacon", "business", "booking_page"]
    private static let roundPictures: Set<String> = ["person", "beacon"]

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Self.roundPictures.contains(card.kind) ? side / 2 : Radii.md, style: .continuous)
        ZStack {
            shape.fill(Theme.Color.primary50)
            Icon(ChatItemIcon.named(card.icon), size: side * 0.45, color: Theme.Color.primaryInk)
            if let url = card.imageURL.flatMap(URL.init(string:)) {
                CachedAsyncImage(url: url) { phase in
                    if case let .success(image) = phase { image.resizable().scaledToFill() }
                }
                .frame(width: side, height: side)
            }
        }
        .frame(width: side, height: side)
        .clipShape(shape)
        .accessibilityHidden(true)
    }
}

struct ChatItemCardView: View {
    static let width: CGFloat = 272

    let card: ChatItemCardDTO
    let isOutgoing: Bool
    /// The button being answered.
    var busy: String?
    var problem: String?
    let onOpen: @MainActor (String) -> Void
    /// Nil while the message is on its way.
    var onAction: (@MainActor (ChatItemActionDTO) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if !card.available {
                HStack(spacing: Spacing.s2) {
                    Icon(ChatItemIcon.named(card.icon), size: 16, color: Theme.Color.appTextMuted)
                    Text(card.title)
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .padding(Spacing.s3)
                .accessibilityElement(children: .combine)
            } else if let href = card.href {
                Button { onOpen(href) } label: { face }
                    .buttonStyle(.plain)
                    .pointerCardHover(cornerRadius: Radii.xl)
                    .accessibilityHint(card.actionLabel ?? "")
            } else {
                face
            }
            if card.available, !card.actions.isEmpty, let onAction {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                buttons(onAction)
            }
        }
        .frame(width: Self.width, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(shape)
        .overlay(shape.stroke(Theme.Color.appBorder, lineWidth: 1))
        .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
        .accessibilityIdentifier("chatItemCard_\(card.kind)")
    }

    /// A request says what happens without an answer: all its words show. Other cards open what they are about.
    private var mostLines: Int? {
        card.kind == "ask" ? nil : 2
    }

    private var face: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let picture { picture }
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Icon(ChatItemIcon.named(card.icon), size: 14, color: Theme.Color.primaryInk)
                    Text(card.label)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                HStack(alignment: .top, spacing: 10) {
                    if ChatItemThumb.smallPictures.contains(card.kind), card.imageURL != nil { ChatItemThumb(card: card) }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(card.title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(mostLines)
                        if let detail = card.detail {
                            Text(detail)
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(mostLines)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: mostLines == nil)
                }
                if let time = card.startsAt.flatMap(ChatItemTime.label) {
                    HStack(spacing: 6) {
                        Icon(.calendar, size: 14, color: Theme.Color.appTextSecondary)
                        Text(time)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.Color.appText)
                    }
                }
                if card.note != nil || (card.actionLabel != nil && card.href != nil) { foot }
            }
            .padding(Spacing.s3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var picture: AnyView? {
        guard !ChatItemThumb.smallPictures.contains(card.kind), let url = card.imageURL.flatMap(URL.init(string:)) else { return nil }
        return AnyView(
            CachedAsyncImage(url: url) { phase in
                if case let .success(image) = phase {
                    image.resizable().scaledToFill()
                } else {
                    Theme.Color.appSurfaceSunken
                }
            }
            .frame(width: Self.width, height: 136)
            .clipped()
            .accessibilityHidden(true)
        )
    }

    private var foot: some View {
        HStack(spacing: Spacing.s2) {
            if let note = card.note {
                Text(note)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(noteInk)
                    .padding(.horizontal, Spacing.s2)
                    .padding(.vertical, 3)
                    .fixedSize(horizontal: false, vertical: true)
                    .background(noteFill, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            }
            Spacer(minLength: Spacing.s0)
            if let label = card.actionLabel, card.href != nil {
                HStack(spacing: 2) {
                    Text(label).font(.system(size: 12.5, weight: .semibold))
                    Icon(.chevronRight, size: 13, color: Theme.Color.primaryInk)
                }
                .foregroundStyle(Theme.Color.primaryInk)
                .fixedSize()
            }
        }
        .padding(.top, 2)
    }

    private func buttons(_ onAction: @escaping @MainActor (ChatItemActionDTO) -> Void) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            // Three: the answer they most likely want across the card, the others side by side under it.
            let first = card.actions.count > 2 ? card.actions.first : nil
            if let first { button(first, onAction) }
            let rest = card.actions.filter { $0.id != first?.id }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { ForEach(rest) { button($0, onAction) } }
                VStack(spacing: Spacing.s2) { ForEach(rest) { button($0, onAction) } }
            }
            if let problem {
                Text(problem)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(10)
    }

    private func button(_ action: ChatItemActionDTO, _ onAction: @escaping @MainActor (ChatItemActionDTO) -> Void) -> some View {
        Button { onAction(action) } label: {
            Text(busy == action.id ? "One moment…" : action.label)
                .font(.system(size: 13, weight: .semibold))
                .lineLimit(1)
                .fixedSize()
                .foregroundStyle(action.isPrimary ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
                .padding(.horizontal, 10)
                .frame(maxWidth: .infinity, minHeight: 36)
                .background(action.isPrimary ? Theme.Color.primarySolid : Theme.Color.appSurface, in: Capsule())
                .overlay(Capsule().stroke(action.isPrimary ? .clear : Theme.Color.appBorderStrong, lineWidth: 1))
                .hitArea(vertical: 4)
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.pill)
        .disabled(busy != nil)
        .opacity(busy == nil || busy == action.id ? 1 : 0.6)
        .accessibilityIdentifier("chatItemAction_\(action.id)")
    }

    private var noteInk: Color {
        switch card.tone {
        case "good": Theme.Color.success
        case "warn": Theme.Color.warning
        default: Theme.Color.appTextSecondary
        }
    }

    private var noteFill: Color {
        switch card.tone {
        case "good": Theme.Color.successBg
        case "warn": Theme.Color.warningBg
        default: Theme.Color.appSurfaceSunken
        }
    }

    private var shape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: Radii.xl,
            bottomLeadingRadius: isOutgoing ? Radii.xl : 6,
            bottomTrailingRadius: isOutgoing ? 6 : Radii.xl,
            topTrailingRadius: Radii.xl,
            style: .continuous
        )
    }
}

/// "Sat, Dec 26, 6:00 PM", where the reader is.
@MainActor
enum ChatItemTime {
    private static let fractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let whole = ISO8601DateFormatter()

    static func date(_ iso: String) -> Date? {
        fractional.date(from: iso) ?? whole.date(from: iso)
    }

    static func string(_ date: Date) -> String {
        fractional.string(from: date)
    }

    static func label(_ iso: String) -> String? {
        guard let date = date(iso) else { return nil }
        let format = Date.FormatStyle().weekday(.abbreviated).month(.abbreviated).day().hour().minute()
        return date.formatted(Calendar.current.isDate(date, equalTo: .now, toGranularity: .year) ? format : format.year())
    }

    /// Tomorrow evening at six, a fair first guess for something between two people.
    static var firstGuess: Date {
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: .now) ?? .now
        return Calendar.current.date(bySettingHour: 18, minute: 0, second: 0, of: tomorrow) ?? tomorrow
    }
}
