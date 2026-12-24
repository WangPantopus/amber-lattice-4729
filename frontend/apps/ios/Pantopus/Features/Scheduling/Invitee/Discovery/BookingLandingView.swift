//
//  BookingLandingView.swift
//  Pantopus
//
//  C5 Booking Landing / Booker Profile (Stream I5). Public, full-screen invitee
//  landing built to the Calendarly design: a host-pillar gradient banner with an
//  overlapping avatar, a pillar-colored headline and a "Book a time" event-type
//  list. Renders loading / loaded / paused / empty / error, wrapped in the offline
//  banner. Tapping an event type hands off to C6.
//

import SwiftUI

struct BookingLandingView: View {
    @State private var viewModel: BookingLandingViewModel
    @Environment(\.dismiss) private var dismiss

    init(viewModel: BookingLandingViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    var body: some View {
        content
            .background(Theme.Color.appBg)
            .navigationBarBackButtonHidden(true)
            .toolbar(.hidden, for: .navigationBar)
            .task { await viewModel.load() }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("scheduling.bookingLanding")
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loadingScroll
        case let .loaded(view):
            landing(view.page) {
                eventTypeSection(view.eventTypes)
                packageSection(view)
            }
        case let .paused(view):
            landing(view.page) { pausedCard(hostFirstName(view.page)) }
        case let .empty(view):
            landing(view.page) { emptyCard }
        case let .error(message):
            errorScroll(message)
        }
    }

    // MARK: - Landing scaffold (banner + header + middle + footer)

    private func landing(_ page: PublicPageView, @ViewBuilder middle: @escaping () -> some View) -> some View {
        let ownerType = page.ownerType
        return ScrollView {
            VStack(spacing: Spacing.s0) {
                banner(ownerType)
                // Where the screen holds two phone-wide columns: the host's card on the left, the services and
                // packages on the right, both over the banner; elsewhere one column in this order.
                WideColumns {
                    headerCard(page, ownerType: ownerType)
                        .schedulingSection(.leading, order: 0, spacing: Spacing.s3, alignment: .center)
                    Group { middle() }
                        .schedulingSection(.trailing, order: 1, spacing: Spacing.s3, alignment: .center)
                }
                .wideColumnsMargins(14)
                .padding(.top, -Self.bannerOverlap)
                .padding(.bottom, Spacing.s6)
            }
        }
        .ignoresSafeArea(edges: .top)
        .wideColumnsScreen()
        .overlay(alignment: .topLeading) { backButton }
    }

    /// How far the host's card stands up over the banner.
    private static let bannerOverlap: CGFloat = 34

    private func banner(_ ownerType: String?) -> some View {
        LinearGradient(
            colors: DiscoveryTheme.bannerColors(forOwnerType: ownerType),
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        .frame(height: 96 + 44) // extend under the status bar
        .frame(maxWidth: .infinity)
    }

    // MARK: - Header card

    private func headerCard(_ page: PublicPageView, ownerType: String?) -> some View {
        let accent = DiscoveryTheme.accent(forOwnerType: ownerType)
        return VStack(alignment: .leading, spacing: Spacing.s0) {
            HStack(alignment: .top) {
                HostAvatar(
                    urlString: page.avatarURL,
                    initials: String((page.title ?? "·").prefix(2)),
                    colors: DiscoveryTheme.avatarColors(forOwnerType: ownerType)
                )
                .offset(y: -36)
                .padding(.bottom, -28)
                Spacer(minLength: Spacing.s0)
            }
            Text(page.title ?? "Booking")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, Spacing.s2)
            if let tagline = page.tagline, !tagline.isEmpty {
                Text(tagline)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(accent)
                    .padding(.top, Spacing.s1)
            }
            if let intro = page.intro, !intro.isEmpty {
                Text(intro)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .padding(.top, Spacing.s2)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(card())
    }

    // MARK: - Event-type list

    private func eventTypeSection(_ eventTypes: [PublicEventTypeView]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            // Beside the host's card the list starts under the banner: its label is words on the page, not on the picture.
            SchedulingSplitOnly { Color.clear.frame(height: Self.bannerOverlap + Spacing.s2) }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                sectionLabel("Book a time")
                ForEach(eventTypes) { eventType in
                    EventTypeCardRow(eventType: eventType) { viewModel.selectEventType(eventType) }
                }
            }
        }
    }

    /// What a business sells by the pack, under its services.
    @ViewBuilder
    private func packageSection(_ view: PublicBookView) -> some View {
        if let packages = view.packages, !packages.isEmpty, view.page.ownerId != nil {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                sectionLabel("Packages")
                ForEach(packages) { package in
                    PackageCardRow(package: package) { viewModel.selectPackage(package, page: view.page) }
                }
            }
        }
    }

    private func sectionLabel(_ text: String) -> some View {
        Text(text, style: .overline)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .padding(.horizontal, Spacing.s1)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: - Calm state cards (paused / empty)

    private func pausedCard(_ firstName: String) -> some View {
        DiscoveryNotice(
            icon: .moon,
            title: "This page isn't taking bookings right now",
            message: "Check back later, or reach out to \(firstName) directly."
        )
    }

    private var emptyCard: some View {
        DiscoveryNotice(
            icon: .calendarOff,
            title: "Nothing to book right now",
            message: "Check back soon.",
            dashed: true,
            iconRounded: true
        )
    }

    // MARK: - Loading + error

    private var loadingScroll: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                Color(Theme.Color.appSurfaceSunken)
                    .frame(height: 96 + 44)
                // In the columns the page arrives in: the host's card, then the services.
                WideColumns {
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        Circle().fill(Theme.Color.appSurfaceSunken)
                            .frame(width: 64, height: 64)
                            .offset(y: -36)
                            .padding(.bottom, -28)
                        Shimmer(width: 150, height: 16).padding(.top, Spacing.s3)
                        Shimmer(width: 120, height: 12).padding(.top, Spacing.s2)
                        Shimmer(height: 11).padding(.top, Spacing.s2)
                    }
                    .padding(14)
                    .background(card())
                    .schedulingSection(.leading, order: 0, spacing: Spacing.s3)
                    SchedulingSplitOnly {
                        Shimmer(width: 90, height: 11).padding(.top, Self.bannerOverlap + Spacing.s2)
                    }
                    .schedulingSection(.trailing, order: 1, spacing: Spacing.s0)
                    ForEach(2..<5, id: \.self) { order in
                        Shimmer(height: 64, cornerRadius: Radii.xl)
                            .schedulingSection(.trailing, order: order, spacing: Spacing.s3)
                    }
                }
                .wideColumnsMargins(14)
                .padding(.top, -Self.bannerOverlap)
            }
        }
        .ignoresSafeArea(edges: .top)
        .wideColumnsScreen()
        .accessibilityLabel("Loading booking page")
    }

    private func errorScroll(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer(minLength: Spacing.s0)
            Icon(.link2Off, size: 26, strokeWidth: 1.75, color: Theme.Color.appTextSecondary)
                .frame(width: 60, height: 60)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(Circle())
            Text(message)
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
            Text("It may have been turned off or moved. Double-check the link with whoever sent it.")
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 240)
            Button { Task { await viewModel.refresh() } } label: {
                Text("Try again")
                    .pantopusTextStyle(.small)
                    .fontWeight(.bold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .pointerHighlightsWords()
                    .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 13)
            }
            .buttonStyle(.plain)
            .padding(.top, Spacing.s2)
            Spacer(minLength: Spacing.s0)
        }
        .centeredClearOfFold()
        .padding(.horizontal, Spacing.s8)
        .overlay(alignment: .topLeading) { backButton }
    }

    // MARK: - Shared chrome

    private var backButton: some View {
        Button { dismiss() } label: {
            Icon(.chevronLeft, size: 18, color: Theme.Color.appText)
                .frame(width: 34, height: 34)
                .background(Theme.Color.appSurface)
                .clipShape(Circle())
                .shadow(color: .black.opacity(0.12), radius: 4, y: 1)
                .pointerLift(cornerRadius: Radii.pill)
                .hitAreaOnBigScreens(horizontal: 5, vertical: 5)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
        .padding(.leading, Spacing.s4)
        .padding(.top, Spacing.s2)
        // On an iPad Back sits in the window's top-left corner rather than at the reading column's edge.
        .frame(maxWidth: .infinity, alignment: .leading)
        .topBarSpansWindow()
    }

    private func card() -> some View {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
            .fill(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
    }

    private func hostFirstName(_ page: PublicPageView) -> String {
        DiscoveryTheme.firstName(from: page.title)
    }
}

// MARK: - Host avatar

private struct HostAvatar: View {
    let urlString: String?
    let initials: String
    let colors: [Color]

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            ZStack {
                LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing)
                if let urlString, let url = URL(string: urlString) {
                    CachedAsyncImage(url: url) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        initialsText
                    }
                } else {
                    initialsText
                }
            }
            .frame(width: 64, height: 64)
            .clipShape(Circle())
            .overlay(Circle().strokeBorder(Theme.Color.appSurface, lineWidth: 3))
            // No verified check: the public page payload carries no host
            // verification.
        }
    }

    private var initialsText: some View {
        Text(initials)
            .font(.system(size: 23, weight: .bold))
            .foregroundStyle(Theme.Color.appTextInverse)
    }
}

// MARK: - Event-type card row

struct EventTypeCardRow: View {
    let eventType: PublicEventTypeView
    let action: () -> Void

    private var durationLabel: String? {
        (eventType.defaultDuration ?? eventType.durations?.first).map(EdgeFormat.duration)
    }

    /// A business's service says where in the server's words.
    private var locationLabel: String? {
        eventType.whereText ?? DiscoveryLocation.label(mode: eventType.locationMode, detail: eventType.locationDetail)
    }

    private var icon: PantopusIcon {
        eventType.whereText == nil ? DiscoveryLocation.icon(mode: eventType.locationMode) : .mapPin
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, color: Theme.Color.appTextStrong)
                    .frame(width: 38, height: 38)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(eventType.name)
                        .pantopusTextStyle(.small)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                    HStack(spacing: Spacing.s2) {
                        if let durationLabel {
                            HStack(spacing: Spacing.s1) {
                                Icon(.clock, size: 11, color: Theme.Color.appTextSecondary)
                                Text(durationLabel)
                                    .pantopusTextStyle(.caption)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                        }
                        if eventType.whereText == nil, let locationLabel { modeChip(locationLabel, icon: icon) }
                    }
                    ForEach([eventType.whereText, eventType.priceLine].compactMap { $0 }, id: \.self) { line in
                        Text(line)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.leading)
                    }
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .fill(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                            .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                    )
            )
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(
            [eventType.name, durationLabel, locationLabel, eventType.priceLine].compactMap { $0 }.joined(separator: ", ")
        )
        .accessibilityIdentifier("scheduling.bookingLanding.eventType")
    }

    private func modeChip(_ text: String, icon: PantopusIcon) -> some View {
        HStack(spacing: Spacing.s1) {
            Icon(icon, size: 10, strokeWidth: 2.4, color: Theme.Color.primary700)
            Text(text, style: .overline)
                .foregroundStyle(Theme.Color.primary700)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
    }
}

#if DEBUG
#Preview("Loaded") {
    NavigationStack { BookingLandingView(viewModel: .previewLoaded()) }
}

#Preview("Paused") {
    NavigationStack { BookingLandingView(viewModel: .previewPaused()) }
}

#Preview("Empty") {
    NavigationStack { BookingLandingView(viewModel: .previewEmpty()) }
}

#Preview("Error") {
    NavigationStack { BookingLandingView(viewModel: .previewError()) }
}
#endif
