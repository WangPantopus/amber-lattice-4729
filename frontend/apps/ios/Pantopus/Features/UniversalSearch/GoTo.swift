//
//  GoTo.swift
//  Pantopus
//
//  Search takes people to Pantopus's own screens: "my receipts", "when is garbage day?", "invite my wife". The server reads
//  the words and answers only with what this person may open (`backend/services/goTo`); the screen opens over the search, so
//  Back is the results. In the search across everything and in "Order, book & shop", as on the web (`GoTo.tsx`).
//

import Observation
import SwiftUI

/// The screens the words typed ask for.
@Observable
@MainActor
final class GoToFinder {
    private(set) var places: [GoToPlace] = []
    /// The words `places` answers; nil while they are being asked, so nothing says too early that there are none.
    private(set) var answered: String?

    private let api: APIClient
    private var asking: Task<Void, Never>?

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// The last places stay while the next letter's are on their way.
    func find(_ text: String) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard words != answered else { return }
        asking?.cancel()
        answered = nil
        guard words.count >= UniversalSearchViewModel.minimumQueryLength else {
            places = []
            return
        }
        asking = Task { [weak self, api] in
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled else { return }
            // A server without it, or no connection: the search is whole without these.
            let found = try? await api.request(UniversalSearchEndpoints.goTo(words: words), as: GoToResponse.self).goTo
            guard !Task.isCancelled else { return }
            self?.places = (found ?? []).filter(HubTabRoot.opens)
            self?.answered = found == nil ? nil : words
        }
    }
}

/// "Go to": a row for each, over whatever else the words find.
struct GoToRows: View {
    let places: [GoToPlace]
    let onOpen: @MainActor (GoToPlace) -> Void

    var body: some View {
        if !places.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("GO TO")
                    .font(.system(size: 11, weight: .bold))
                    .kerning(0.9)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityLabel("Go to")
                    .accessibilityAddTraits(.isHeader)
                VStack(spacing: Spacing.s0) {
                    ForEach(places) { place in
                        if place != places.first {
                            Divider()
                                .background(Theme.Color.appBorderSubtle)
                                .padding(.leading, Spacing.s12 + Spacing.s3)
                        }
                        Button { onOpen(place) } label: {
                            GoToRow(icon: Self.icon(place.icon), title: place.title, detail: place.detail)
                        }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("goTo.\(place.key)")
                    }
                }
                .modifier(GoToCard())
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("goTo")
        }
    }

    private static let icons: [String: PantopusIcon] = [
        "alert": .siren, "bag": .shoppingBag, "bell": .bell, "bookmark": .bookmark, "calendar": .calendarDays, "camera": .camera,
        "card": .creditCard, "chart": .barChart3, "chat": .messageCircle, "check": .listChecks, "civic": .landmark, "file": .fileText,
        "gear": .settings, "gift": .gift, "hammer": .hammer, "heart": .heart, "help": .helpCircle, "home": .home, "key": .keyRound,
        "lock": .lock, "mail": .mail, "pay": .handCoins, "pen": .pencil, "people": .users, "person": .user, "pet": .pawPrint,
        "pin": .mapPin, "plans": .partyPopper, "pulse": .activity, "qr": .qrCode, "receipt": .receiptText, "shield": .shieldCheck,
        "sparkles": .sparkles, "star": .star, "store": .store, "tag": .tag, "tax": .scale, "today": .cloudSun, "trash": .trash2,
        "wallet": .wallet
    ]

    static func icon(_ name: String) -> PantopusIcon {
        icons[name] ?? .chevronRight
    }
}

/// The last row of a search that asked for none of our screens: Pantopus AI, with the same words in its box, not sent.
struct SearchAsksPantopusRow: View {
    let words: String
    let onAsk: @MainActor (String) -> Void

    var body: some View {
        Button { onAsk(words) } label: {
            GoToRow(
                icon: .sparkles,
                title: "Ask Pantopus AI",
                detail: "\u{201C}\(words)\u{201D}",
                tint: Theme.Color.magic,
                fill: Theme.Color.magicBg
            )
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("goTo.ask")
        .modifier(GoToCard())
        // A page's own identifier would take the row's place.
        .accessibilityElement(children: .contain)
    }
}

private struct GoToRow: View {
    let icon: PantopusIcon
    let title: String
    let detail: String
    var tint = Theme.Color.primaryInk
    var fill = Theme.Color.primary50

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Icon(icon, size: 18, strokeWidth: 2, color: tint)
                .frame(width: 36, height: 36)
                .background(fill, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if !detail.isEmpty {
                    Text(detail)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .pointerRowHover()
    }
}

/// The card around the rows, as the results' own.
private struct GoToCard: ViewModifier {
    private let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)

    func body(content: Content) -> some View {
        content
            .background(Theme.Color.appSurface)
            .overlay(shape.stroke(Theme.Color.appBorder, lineWidth: 1))
            .clipShape(shape)
    }
}
