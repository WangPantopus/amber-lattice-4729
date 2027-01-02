//
//  ServiceWaysViews.swift
//  Pantopus
//
//  A service's ways as a customer sees them: under the service on its business's page, in a sheet from a menu's row, and
//  on a booking link that can't be used now. "Walk in" shows the address and hours, and sends nothing.
//

import SwiftUI

/// One way: its button's words, and what it does beside them.
struct ServiceWayLine: View {
    let label: String
    let detail: String?
    var isBooking = false
    var leavesPantopus = false

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // With the largest text the words go under the button.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(spacing: Spacing.s2))
        layout {
            HStack(spacing: Spacing.s1) {
                Text(label)
                    .scaledFont(12.5, weight: .semibold)
                    .multilineTextAlignment(.leading)
                if leavesPantopus { Icon(.externalLink, size: 12, color: ink) }
            }
            .foregroundStyle(ink)
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 32)
            .background(isBooking ? Theme.Color.businessSolid : Theme.Color.businessBg, in: Capsule())
            .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: true)
            if let detail {
                Text(detail)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }

    private var ink: Color {
        isBooking ? Theme.Color.appTextInverse : Theme.Color.business
    }
}

/// A service's ways, one under the other in the server's order.
struct ServiceWaysList: View {
    let service: String
    let ways: [ServiceWay]
    let onPick: @MainActor (ServiceWay) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(ways) { way in
                Button { onPick(way) } label: {
                    ServiceWayLine(
                        label: way.label,
                        detail: way.detail,
                        isBooking: way.isBooking,
                        leavesPantopus: way.leavesPantopus
                    )
                    .contentShape(Rectangle())
                    .pointerRowHover(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityLabel([way.label, service, way.detail].compactMap(\.self).joined(separator: ", "))
                .accessibilityHint(way.leavesPantopus ? "Opens outside Pantopus" : "")
                .accessibilityIdentifier("serviceWay.\(way.key)")
            }
        }
    }
}

// MARK: - On a business's page

/// What a tap on a service's way does on the page it is on. Set by `OpensServiceWays` for the page's lifetime, so two
/// values are always the same action; nil in the owner's preview beside the editor, where nothing opens.
struct ServiceWayOpener: Equatable {
    let open: @MainActor (BusinessServiceRow, ServiceWay) -> Void
    /// A menu's row has room for one button: it opens all of them.
    let choose: @MainActor (BusinessServiceRow) -> Void

    static func == (_: Self, _: Self) -> Bool {
        true
    }
}

extension EnvironmentValues {
    @Entry var serviceWayOpener: ServiceWayOpener?
}

/// Opens a service's ways on the business's page `viewModel` has.
struct OpensServiceWays: ViewModifier {
    let viewModel: BusinessProfileViewModel
    let onBook: @MainActor (BusinessServiceBooking) -> Void
    let onAskQuote: @MainActor (BusinessServiceRow) -> Void
    /// Its website, or the phone.
    let onOpen: @MainActor (URL) -> Void

    private struct Picked {
        let service: BusinessServiceRow
        let way: ServiceWay
    }

    @State private var choosing: BusinessServiceRow?
    /// Picked in the sheet: it opens once that has closed.
    @State private var picked: Picked?
    @State private var visit: WalkInVisit?

    func body(content: Content) -> some View {
        content
            .environment(\.serviceWayOpener, ServiceWayOpener(open: open) { choosing = $0 })
            .sheet(item: $choosing, onDismiss: openPicked) { service in
                ServiceWaysSheet(service: service) { way in
                    picked = Picked(service: service, way: way)
                    choosing = nil
                }
            }
            .sheet(item: $visit) { WalkInSheet(visit: $0) }
    }

    private func openPicked() {
        guard let picked else { return }
        self.picked = nil
        open(picked.service, picked.way)
    }

    private func open(_ service: BusinessServiceRow, _ way: ServiceWay) {
        switch way.action {
        case let .book(booking):
            onBook(booking)
        case let .walkIn(places):
            guard case let .loaded(page) = viewModel.state else { return }
            visit = WalkInVisit(service: service.name, business: page.header.displayName, ids: places, among: page.walkInPlaces)
        case .estimate:
            onAskQuote(service)
        case let .call(number):
            viewModel.beacon(.call)
            onOpen(number)
        case let .website(page):
            viewModel.beacon(.website)
            onOpen(page)
        }
    }
}

/// Every way of one service of a menu.
private struct ServiceWaysSheet: View {
    let service: BusinessServiceRow
    let onPick: @MainActor (ServiceWay) -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(service.name)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text(service.priceLabel)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                ServiceWaysList(service: service.name, ways: service.ways, onPick: onPick)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spacing.s4)
            .padding(.top, Spacing.s2)
        }
        .background(Theme.Color.appBg)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .closesOnEscape { dismiss() }
        .accessibilityIdentifier("serviceWays")
    }
}

// MARK: - Walk in

/// Where a service can be had without booking, and when it is open.
struct WalkInSheet: View {
    let visit: WalkInVisit

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                // A second place stands beside the first on a wide sheet.
                WideColumns {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(visit.service)
                            .scaledFont(17, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        Text("Come by while \(visit.business) is open. Nothing is booked or sent, so no place is held for you.")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .placeColumn(.leading, order: 0)
                    ForEach(Array(visit.places.enumerated()), id: \.element.id) { index, place in
                        OtherLocationCards(location: place)
                            .padding(.top, Spacing.s4)
                            .placeColumn(
                                index.isMultiple(of: 2) ? .leading : .trailing,
                                order: index + 1,
                                trimsTop: index == 1 ? Spacing.s4 : 0
                            )
                    }
                }
                .wideColumnsMargins()
                .padding(.vertical, Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Walk in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("walkIn.done")
                }
            }
        }
        .presentationDragIndicator(.visible)
        .presentationSizingPageOnIPad()
        .closesOnEscape("Done") { dismiss() }
        .accessibilityIdentifier("walkIn")
    }
}

extension StorefrontItemControl {
    /// One way is its own button; several open in a sheet.
    @ViewBuilder
    func waysButton(_ service: BusinessServiceRow) -> some View {
        if service.ways.count == 1, let way = service.ways.first {
            outlined(way.label) { wayOpener?.open(service, way) }
                .accessibilityLabel("\(way.label), \(item.name)")
                .accessibilityIdentifier("serviceWay.\(way.key)")
        } else {
            outlined("Choose how") { wayOpener?.choose(service) }
                .accessibilityLabel("Choose how to get \(item.name)")
                .accessibilityIdentifier("storefront.item.ways")
        }
    }
}
