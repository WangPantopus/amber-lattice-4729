//
//  BusinessMapBusinessCard.swift
//  Pantopus
//
//  A business on Pantopus, on the business map (plan §2 "The card"; the drawn `phone-on-pantopus` screen): its logo,
//  name, "On Pantopus · Verified", kind, distance and today's hours from the owner, its reviews from customers, its
//  buttons (Message · Call · Directions · Follow), what it says about itself, its services and prices, its official
//  lines, and "On Pantopus since …". It reads what the business's own page reads (`BusinessProfileViewModel`), so the
//  card and the page never say two things; a line with no fact isn't drawn.
//
//  Waves B and C on the card (contract §11): the business's live Moment as one row that opens the Moments viewer on
//  its ring, Book or Ask for a quote as the first button when the business takes either, and services that open
//  booking or a quote for themselves. Never a customer's button for the business's own team.
//

import MapKit
import SwiftUI

struct BusinessMapBusinessCard: View {
    let marker: BusinessMapMarker
    let map: BusinessMapModel
    let actions: BusinessMapActions
    @State private var page: BusinessProfileViewModel
    @State private var following = BusinessFollowModel()
    @State private var bookingStart: ServiceBookingStart?
    /// Where the live Moment plays when the tabs' stage can't show it (as a profile picture's ring does).
    @State private var ownStage = MomentsRingStage()
    @State private var openingMoment = false
    /// The last tap on the live Moment couldn't read its ring.
    @State private var liveFailed = false
    /// Why the last tap on Message, Ask for a quote or Follow did nothing, in the business page's own words.
    @State private var tapFailure: String?
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.momentsRingStage) private var tabsStage

    init(marker: BusinessMapMarker, map: BusinessMapModel, actions: BusinessMapActions) {
        self.marker = marker
        self.map = map
        self.actions = actions
        // The card's read is not a page view: its opening is counted on its own (`map_card_open`, Wave F).
        _page = State(initialValue: BusinessProfileViewModel(businessId: marker.businessUserId, countsView: false))
    }

    private var content: BusinessProfileContent? {
        if case let .loaded(content) = page.state { content } else { nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading
            if let content {
                if let summary = content.reviewSummary, summary.count >= 1 {
                    (Text(String(format: "%.1f", summary.average)).fontWeight(.bold).foregroundStyle(Theme.Color.appText)
                        + Text(" \u{00B7} \(summary.count) review\(summary.count == 1 ? "" : "s") from customers"))
                        .pulseFont(sized: 14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let live = content.liveMoments.first { liveMoment(live) }
                BusinessMapButtonRow(buttons: buttons(content), firstWide: !content.viewerOnTeam)
                if let tapFailure {
                    BusinessMapSmallLine(text: tapFailure)
                        .accessibilityIdentifier("businessMap.card.tapFailure")
                }
                about(content)
                footer(content)
            } else if case .loading = page.state {
                if let live = marker.latestMoment { liveMoment(live) }
                BusinessMapCardSkeleton()
            } else {
                BusinessMapSmallLine(text: "Couldn\u{2019}t load this business.")
                openPage
            }
        }
        .task(id: marker.businessUserId) { await page.load() }
        .task(id: marker.businessUserId) { await following.read(businessId: marker.businessUserId) }
        // Back from the viewer: read the card again, so a Moment that ended or was muted there leaves it.
        .onChange(of: watching) { was, now in
            if was, !now { Task { await page.refresh() } }
        }
        .fullScreenCover(item: $bookingStart) { start in
            ServiceBookingFlow(start: start) { bookingStart = nil }
        }
        .showsMomentsRingViewer(on: ownStage)
        .accessibilityIdentifier("businessMap.businessCard")
    }

    /// The Moments viewer is open over the map (on the tabs' stage or the card's own).
    private var watching: Bool {
        ownStage.watching != nil || tabsStage?.watching != nil
    }

    private var heading: some View {
        // At the accessibility sizes the logo goes above the name, which then has the card's width.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 14))
        return layout {
            logo
            VStack(alignment: .leading, spacing: 3) {
                Text(content?.header.displayName ?? marker.name)
                    .pulseFont(sized: 22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text((content?.header.isVerified ?? marker.verified) ? "On Pantopus \u{00B7} Verified" : "On Pantopus")
                    .pulseFont(sized: 14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                metaLine
            }
            if let content, followBesideName(content) {
                Spacer(minLength: Spacing.s0)
                followMini(content)
            }
        }
    }

    /// "Coffee shop · 0.2 mi · Open until 7 PM".
    private var metaLine: some View {
        let item = BusinessMapItem.business(marker)
        let meta = [item.kind, map.distanceLine(to: item.coordinate)].compactMap { $0 }.joined(separator: " \u{00B7} ")
        let status = content?.status
        var line = Text(meta)
        if let status {
            let words = status.isOpen ? "Open \u{00B7} \(status.statusDetail.lowercased())" : status.chipLabel
            line = line + Text(" \u{00B7} ") + Text(words).fontWeight(.semibold)
                .foregroundStyle(status.isOpen ? Theme.Color.success : Theme.Color.appTextSecondary)
        }
        return line
            .pulseFont(sized: 14)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private var logo: some View {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
            .fill(Theme.Color.primarySolid)
            .frame(width: 56, height: 56)
            .overlay {
                Text(String(marker.name.prefix(1)).uppercased())
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(.white)
            }
            .overlay {
                if let url = content?.header.logoImageURL ?? marker.profilePictureUrl.flatMap(URL.init(string:)) {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .accessibilityHidden(true)
    }

    private func buttons(_ content: BusinessProfileContent) -> [BusinessMapCardButton] {
        let follow = followBesideName(content) ? nil : follow(content)
        return [primary(content)].compactMap { $0 } + others(content) + [follow].compactMap { $0 }
    }

    @ViewBuilder
    private func about(_ content: BusinessProfileContent) -> some View {
        if let about = content.about {
            Text(about)
                .pulseFont(sized: 14)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(3)
                .fixedSize(horizontal: false, vertical: true)
        }
        let services = Array(content.services.prefix(3))
        let trust = content.trustLines
        if !services.isEmpty || !trust.isEmpty {
            VStack(spacing: Spacing.s0) {
                Divider().overlay(Theme.Color.appBorder)
                ForEach(Array(services.enumerated()), id: \.element.id) { index, service in
                    serviceRow(service, content: content, last: index == services.count - 1 && trust.isEmpty)
                }
                ForEach(Array(trust.enumerated()), id: \.element.id) { index, line in
                    let checked = BusinessMapWords.monthYear(line.checkedOn ?? content.trustCheckedOn)
                    let source = [line.sourceLabel ?? content.trustSource, checked].compactMap { $0 }.joined(separator: ", ")
                    BusinessMapFactRow(last: index == trust.count - 1) {
                        Text(line.text) + Text(source.isEmpty ? "" : " \u{00B7} \(source)").foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
        }
    }

    /// A service opens booking for itself where it books online here, else Ask for a quote for it (Wave C).
    @ViewBuilder
    private func serviceRow(_ service: BusinessServiceRow, content: BusinessProfileContent, last: Bool) -> some View {
        let words = HStack {
            Text(service.name).lineLimit(2)
            Spacer(minLength: Spacing.s2)
            Text(service.priceLabel).fontWeight(.semibold)
        }
        let tap: (() -> Void)? = {
            guard !content.viewerOnTeam else { return nil }
            if let booking = service.booking {
                return {
                    count(.book)
                    bookingStart = .service(booking)
                }
            }
            if service.asksQuote { return { askQuote(service) } }
            return nil
        }()
        if let tap {
            Button(action: tap) {
                BusinessMapFactRow(last: last) {
                    HStack(spacing: Spacing.s2) {
                        words
                        Icon(.chevronRight, size: 14, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                    }
                }
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(service.booking != nil ? "Books this service" : "Asks for a quote")
            .accessibilityIdentifier("businessMap.card.service.\(service.id)")
        } else {
            BusinessMapFactRow(last: last) { words }
        }
    }

    @ViewBuilder
    private func footer(_ content: BusinessProfileContent) -> some View {
        let since = BusinessMapWords.monthYear(page.onPantopusSince).map { "On Pantopus since \($0)" }
        let line = [since, content.header.locality].compactMap { $0 }.joined(separator: " \u{00B7} ")
        if !line.isEmpty { BusinessMapSmallLine(text: line) }
        openPage
    }

    private func openItsPage() {
        // The page's views say it was found on the Business Map (Wave F).
        BusinessPageOpenSource.mark(.businessMap, businessKey: marker.businessUserId)
        actions.openBusiness(marker.businessUserId)
    }

    private var openPage: some View {
        Button { openItsPage() } label: {
            Text("See the whole page")
                .pulseFont(sized: 14, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessMap.card.openPage")
    }
}

// MARK: - Buttons (Wave C, contract §11)

extension BusinessMapBusinessCard {
    /// Where Book opens (contract §11): the first service booked here, as the business page's own Book does, else the
    /// booking page while it has a service that takes no money to book, or bookings that take money are on in this build.
    private func bookStart(_ content: BusinessProfileContent) -> ServiceBookingStart? {
        guard !content.viewerOnTeam, let booking = content.bookingPage else { return nil }
        if let slug = content.dock.bookingPageSlug { return .page(slug: slug) }
        let takesBookings = SchedulingFeatureFlags.paidEnabled || (booking.freeServiceCount ?? 0) > 0
        return LaunchFeatures.publicScheduling && takesBookings ? .page(slug: booking.slug) : nil
    }

    /// The first, filled button: Book, else Ask for a quote, else nil (Message is then first).
    private func primary(_ content: BusinessProfileContent) -> BusinessMapCardButton? {
        let name = content.header.displayName
        // It takes orders (Wave D): its page opens, where its items are.
        if !content.viewerOnTeam, content.storefront != nil {
            return .init(id: "order", title: "Order", icon: .shoppingBag, spoken: "Order from \(name)") { openItsPage() }
        }
        if let start = bookStart(content) {
            return .init(id: "book", title: "Book", icon: .calendar, spoken: "Book \(name)") {
                count(.book)
                bookingStart = start
            }
        }
        if !content.viewerOnTeam, content.dock.asksQuote {
            return .init(id: "quote", title: "Ask for a quote", icon: .fileText, spoken: "Ask \(name) for a quote") {
                askQuote(nil)
            }
        }
        return nil
    }

    /// The buttons after the first: Message, Call and Directions as the facts allow.
    private func others(_ content: BusinessProfileContent) -> [BusinessMapCardButton] {
        var row: [BusinessMapCardButton] = []
        let name = content.header.displayName
        if !content.viewerOnTeam {
            row.append(.init(id: "message", title: "Message", icon: .messageCircle, spoken: "Message \(name)") {
                count(.message)
                openChat { await page.resolveChatDestination() }
            })
        }
        if let phone = content.phoneNumber, let url = BusinessMapOpen.call(phone) {
            row.append(.init(id: "call", title: "Call", icon: .phone, spoken: "Call \(name)") {
                count(.call)
                openURL(url)
            })
        }
        if let point = page.directionsPoint {
            row.append(.init(id: "directions", title: "Directions", icon: .navigation, spoken: "Directions to \(name)") {
                count(.directions)
                BusinessMapOpen.directions(to: CLLocationCoordinate2D(latitude: point.lat, longitude: point.lng), name: name)
            })
        }
        return row
    }

    private func follow(_ content: BusinessProfileContent) -> BusinessMapCardButton? {
        guard !content.viewerOnTeam else { return nil }
        let name = content.header.displayName
        let follows = following.isFollowing
        return .init(
            id: "follow",
            title: follows ? "Following" : "Follow",
            icon: .userPlus,
            spoken: follows ? "Following \(name)" : "Follow \(name)"
        ) { followBusiness() }
    }

    /// At most four buttons: with five, Follow goes beside the name, one tap away (contract §11).
    private func followBesideName(_ content: BusinessProfileContent) -> Bool {
        follow(content) != nil && primary(content) != nil && others(content).count >= 3
    }
}

// MARK: - Follow, quotes and the live Moment (Waves B and C)

extension BusinessMapBusinessCard {
    private func followMini(_ content: BusinessProfileContent) -> some View {
        let follows = following.isFollowing
        return Button { followBusiness() } label: {
            Text(follows ? "Following" : "Follow")
                .pulseFont(sized: 13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 32)
                .background(Capsule().fill(follows ? Theme.Color.primary50 : Theme.Color.appSurface))
                .overlay(Capsule().stroke(Theme.Color.primarySolid, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(follows ? "Following \(content.header.displayName)" : "Follow \(content.header.displayName)")
        .accessibilityIdentifier("businessMap.card.follow")
    }

    /// Ask for a quote, for the business or one service: its chat opens with the words waiting, unsent.
    private func askQuote(_ service: BusinessServiceRow?) {
        count(.quote)
        openChat { await page.resolveQuoteDestination(service: service) }
    }

    /// Opens the chat, or says why it didn't open.
    private func openChat(_ resolve: @escaping @MainActor () async -> InboxConversationDestination?) {
        tapFailure = nil
        page.toastMessage = nil
        Task {
            if let destination = await resolve() {
                actions.openChat(destination)
            } else {
                tapFailure = page.toastMessage
            }
        }
    }

    private func followBusiness() {
        tapFailure = nil
        Task {
            tapFailure = await following.toggle(businessId: marker.businessUserId)
        }
    }

    /// A tap on the card that counts for the business's funnel (Wave F): fire-and-forget, never for its own team.
    private func count(_ event: BusinessPublicEvent) {
        guard content?.viewerOnTeam != true else { return }
        BusinessBeacon.send(event, businessId: marker.businessUserId, source: .businessMap)
    }

    /// "4h left", "40m left", as the Moments viewer says it; nil once it has ended.
    private static func timeLeft(_ moment: BusinessLiveMoment, now: Date = Date()) -> String? {
        guard let ends = moment.expiresAtDate else { return nil }
        let minutes = Int(ceil(ends.timeIntervalSince(now) / 60))
        guard minutes > 0 else { return nil }
        return minutes > 59 ? "\(Int(ceil(Double(minutes) / 60)))h left" : "\(minutes)m left"
    }

    @ViewBuilder
    private func liveMoment(_ moment: BusinessLiveMoment) -> some View {
        if let left = Self.timeLeft(moment) {
            Button { watchLive() } label: {
                HStack(spacing: Spacing.s3) {
                    liveThumb(moment)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Live \u{00B7} \(left)")
                            .pulseFont(sized: 12, weight: .bold)
                            .foregroundStyle(Theme.Color.primaryInk)
                        if let line = moment.line, !line.isEmpty {
                            Text(line)
                                .pulseFont(sized: 14)
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                        }
                        if let chip = moment.actionLabel {
                            Text(chip)
                                .pulseFont(sized: 12, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .lineLimit(1)
                                .padding(.horizontal, Spacing.s2)
                                .padding(.vertical, 2)
                                .background(Capsule().fill(Theme.Color.primary50))
                        }
                    }
                    Spacer(minLength: Spacing.s0)
                    Icon(.chevronRight, size: 16, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                }
                .padding(10)
                .background(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(Theme.Color.appSurface))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .disabled(openingMoment)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Live Moment, \(left). \(moment.line ?? "")")
            .accessibilityHint("Opens their Moments")
            .accessibilityIdentifier("businessMap.card.liveMoment")
            if liveFailed {
                BusinessMapSmallLine(text: "Couldn\u{2019}t open this Moment. Try again.")
            }
        }
    }

    private func liveThumb(_ moment: BusinessLiveMoment) -> some View {
        let colors = MomentsPalette.card(moment.background)
        return RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(moment.kind == "text"
                ? AnyShapeStyle(LinearGradient(colors: [colors.top, colors.bottom], startPoint: .top, endPoint: .bottom))
                : AnyShapeStyle(Theme.Color.primary50))
            .frame(width: 44, height: 44)
            .overlay {
                if moment.kind != "text", let url = moment.thumbnailUrl.flatMap(URL.init(string:)) {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityHidden(true)
    }

    /// Plays the business's ring in the Moments viewer, as a tap on a profile picture's ring does.
    private func watchLive() {
        openingMoment = true
        liveFailed = false
        Task {
            defer { openingMoment = false }
            do {
                guard let ring = try await page.liveRing() else {
                    // Nothing left to watch (it ended, or was muted elsewhere): the card says so by reading again.
                    await page.refresh()
                    return
                }
                if let tabsStage, tabsStage.canShow {
                    tabsStage.play(ring, scheme: colorScheme)
                } else {
                    ownStage.play(ring, scheme: colorScheme)
                }
            } catch {
                liveFailed = true
            }
        }
    }
}
