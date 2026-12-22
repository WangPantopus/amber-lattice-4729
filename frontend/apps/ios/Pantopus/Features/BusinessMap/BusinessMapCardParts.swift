//
//  BusinessMapCardParts.swift
//  Pantopus
//
//  What the business map's two cards share (the drawn phone screens): the row of buttons, a line of facts with a rule
//  under it, the small grey lines, and what the card's buttons hand back to the screen that holds the map.
//

import MapKit
import SwiftUI

/// What the business map opens on when the door that opened it asked for something ("Order, book & shop", the search
/// across everything, a link).
public enum BusinessMapOpening: Hashable, Sendable {
    /// One place: its card in the sheet, the map at its pin (around where the list looked, for one that only serves an
    /// area).
    case place(BusinessMapSearchListing, around: UserCoordinate?)
    /// One place by its id, from a link to it (`/app/discover?view=map&place=`), which says no name and maybe not where
    /// it is: its card reads both, and the map goes there then.
    case link(id: String, lat: Double?, lng: Double?)
    /// Around where the list looked (`around`), else the person's home, else the phone, looking for `words` when there
    /// are some, with these chips on.
    case nearby(
        words: String?,
        filters: BusinessMapEndpoints.Filters = BusinessMapEndpoints.Filters(),
        around: UserCoordinate?
    )
}

/// What a card asks of the screen around the map.
struct BusinessMapActions {
    /// A business's own page.
    var openBusiness: @MainActor (String) -> Void = { _ in }
    /// A chat with a business (Message).
    var openChat: @MainActor (InboxConversationDestination) -> Void = { _ in }
    /// Create business at "Is this you?", with this candidate chosen (`cat:<pantopus_id>`).
    var claim: @MainActor (String) -> Void = { _ in }
}

/// One button of a card's row: the first is filled in the brand colour.
struct BusinessMapCardButton: Identifiable {
    let id: String
    let title: String
    let icon: PantopusIcon
    let spoken: String
    /// What the button shares, for one whose `action` opens the share sheet: it opens from the button itself.
    var shares: (isOpen: Binding<Bool>, words: String)?
    let action: () -> Void
}

/// The card's row of buttons: one line of equal buttons (the first wider when asked), two per line when the text is
/// large and they would not fit.
struct BusinessMapButtonRow: View {
    let buttons: [BusinessMapCardButton]
    /// The first button takes two shares (Message on a Pantopus business's card).
    var firstWide = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: Spacing.s2), GridItem(.flexible())], spacing: Spacing.s2) {
                ForEach(Array(buttons.enumerated()), id: \.element.id) { index, button in cell(button, filled: index == 0) }
            }
        } else {
            HStack(spacing: Spacing.s2) {
                ForEach(Array(buttons.enumerated()), id: \.element.id) { index, button in
                    cell(button, filled: index == 0)
                        .layoutPriority(index == 0 && firstWide ? 1 : 0)
                        .frame(maxWidth: index == 0 && firstWide ? .infinity : nil)
                }
            }
        }
    }

    @ViewBuilder
    private func cell(_ button: BusinessMapCardButton, filled: Bool) -> some View {
        if let shares = button.shares {
            face(button, filled: filled)
                .systemShareSheet(isPresented: shares.isOpen, detents: [.medium, .large]) { [shares.words] }
        } else {
            face(button, filled: filled)
        }
    }

    private func face(_ button: BusinessMapCardButton, filled: Bool) -> some View {
        Button(action: button.action) {
            Text(button.title)
                .pulseFont(sized: 14, weight: .semibold)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(filled ? Color.white : Theme.Color.appText)
                .frame(maxWidth: .infinity, minHeight: 48)
                .padding(.horizontal, Spacing.s1)
                .background(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .fill(filled ? Theme.Color.primarySolid : Theme.Color.appSurface)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(filled ? Color.clear : Theme.Color.appBorderStrong, lineWidth: 1)
                )
                .contentShape(Rectangle())
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(button.spoken)
        .accessibilityIdentifier("businessMap.card.\(button.id)")
    }
}

/// A line of facts with a rule under it: an address, a phone, a website, an official line.
struct BusinessMapFactRow<Content: View>: View {
    var last = false
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: Spacing.s0) {
            content
                .pulseFont(sized: 15)
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 11)
            if !last { Divider().overlay(Theme.Color.appBorderSubtle) }
        }
    }
}

/// The small grey line at a card's foot ("Business listing · checked November 2026").
struct BusinessMapSmallLine: View {
    let text: String

    var body: some View {
        Text(text)
            .pulseFont(sized: 13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
    }
}

enum BusinessMapOpen {
    /// Directions in Apple Maps, to the business's point.
    @MainActor
    static func directions(to coordinate: CLLocationCoordinate2D, name: String) {
        let item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
        item.name = name
        item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault])
    }

    /// "tel:" for a number as the listing or the owner gave it.
    static func call(_ number: String) -> URL? {
        let digits = number.filter { $0.isNumber || $0 == "+" }
        return digits.isEmpty ? nil : URL(string: "tel:\(digits)")
    }

    /// The December 8 "List your business" link with the name, as a customer texts it from their own phone.
    static func inviteText(name: String) -> String? {
        InviteLinks.businessInviteUrl(name: name).map { "\(InviteLinks.businessInviteMessage) \($0.absoluteString)" }
    }
}
