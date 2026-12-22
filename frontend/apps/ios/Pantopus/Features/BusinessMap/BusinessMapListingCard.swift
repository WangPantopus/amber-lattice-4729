//
//  BusinessMapListingCard.swift
//  Pantopus
//
//  A listing's card on the business map (plan §2 "The card", contract §6; the drawn `phone-listing` screen): its name,
//  kind and distance, open now and today's hours when known, its buttons (Call · Website · Directions · Invite), its
//  address, phone, website and social pages, official lines on an exact tie, "Business listing · checked …", and "Is
//  this your business? Claim it". Nothing is invented: a line with no fact isn't drawn. A home-based listing never
//  shows a street. Report sits at the foot.
//

import MapKit
import Observation
import SwiftUI

@Observable
@MainActor
final class BusinessMapListingCardModel {
    enum State: Equatable {
        case loading
        case loaded(BusinessListingDetail)
        /// 404: unknown, suppressed, or the switch is off.
        case gone
        case failed
    }

    let listing: BusinessMapListingRef
    private(set) var state: State = .loading
    private(set) var attribution: String?
    private let api: APIClient

    init(listing: BusinessMapListingRef, api: APIClient = .shared) {
        self.listing = listing
        self.api = api
    }

    /// The listing as read, once it is.
    var detail: BusinessListingDetail? {
        if case let .loaded(detail) = state { detail } else { nil }
    }

    /// Reads the card, once. The listing, when it is this call that read it.
    @discardableResult
    func load() async -> BusinessListingDetail? {
        if case .loaded = state { return nil }
        state = .loading
        do {
            let answer: BusinessListingResponse = try await api.request(BusinessMapEndpoints.listing(id: listing.id, at: listing.point))
            attribution = answer.attribution
            state = .loaded(answer.listing)
            return answer.listing
        } catch APIError.notFound {
            state = .gone
            await BusinessMapFlags.shared.recheck()
        } catch {
            state = .failed
        }
        return nil
    }
}

struct BusinessMapListingCard: View {
    let listing: BusinessMapListingRef
    let map: BusinessMapModel
    let actions: BusinessMapActions
    @State private var model: BusinessMapListingCardModel
    @State private var inviting = false
    @State private var reporting = false
    /// How often it was asked for by hand, after a read that failed.
    @State private var tries = 0
    @Environment(\.openURL) private var openURL

    init(listing: BusinessMapListingRef, map: BusinessMapModel, actions: BusinessMapActions) {
        self.listing = listing
        self.map = map
        self.actions = actions
        _model = State(initialValue: BusinessMapListingCardModel(listing: listing))
    }

    /// Its card's name once read, else the name of what opened it: empty for a link, which knows only the id.
    private var name: String {
        model.detail?.name ?? listing.name
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !name.isEmpty { heading }
            // The same row before and after the card's read comes in, so a share opened from its Invite stays open.
            if hasButtons { BusinessMapButtonRow(buttons: buttons(model.detail)) }
            switch model.state {
            case .loading:
                BusinessMapCardSkeleton()
            case let .loaded(detail):
                loaded(detail)
            case .gone:
                BusinessMapSmallLine(text: "This listing isn\u{2019}t on the map any more.")
            case .failed:
                retry
            }
        }
        // Try again reads here too, so a card closed meanwhile no longer moves the map.
        .task(id: tries) { await read() }
        .modifier(reportDialog(.screen))
        .accessibilityIdentifier("businessMap.listingCard")
    }

    private func reportDialog(_ place: DialogPlace) -> BusinessMapReportDialog {
        BusinessMapReportDialog(listing: listing, name: name, isPresented: $reporting, place: place)
    }

    /// The row of buttons is there for every listing with a name (a link's comes with its card) except one that left the
    /// map or is on Pantopus now.
    private var hasButtons: Bool {
        if case .gone = model.state { return false }
        return !name.isEmpty && model.detail?.claimedBy == nil
    }

    /// Reads the card; the map goes to a listing that was opened by its id alone.
    private func read() async {
        guard let detail = await model.load(), !Task.isCancelled else { return }
        map.opened(detail, from: listing)
    }

    /// From the pin's own facts, at once; the card's read fills the rest.
    private var heading: some View {
        let detail = model.detail
        // Once it is read, only its own place counts: a link's may be wrong, and one that serves an area has none.
        let point: CLLocationCoordinate2D? = if let detail { detail.servesArea ? nil : Self.point(detail) } else { listing.coordinate }
        let kind = (detail?.category ?? listing.category).map(BusinessMapWords.kindLabel) ?? BusinessMapGroup(key: listing.group).label
        let meta = [kind, map.distanceLine(to: point)].compactMap { $0 }.joined(separator: " \u{00B7} ")
        let openLine = detail?.openLine
        let open = detail?.openNow ?? listing.openNow
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(name)
                .pulseFont(sized: 22, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(meta)
                .pulseFont(sized: 15)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let line = openLine ?? (open == true ? "Open now" : nil) {
                Text(line)
                    .pulseFont(sized: 15, weight: .semibold)
                    .foregroundStyle(open == true ? Theme.Color.success : Theme.Color.appTextSecondary)
            }
        }
    }

    @ViewBuilder
    private func loaded(_ detail: BusinessListingDetail) -> some View {
        if let claimed = detail.claimedBy {
            // Claimed since the pin was drawn: its business's page stands for it now.
            BusinessMapSmallLine(text: "\(detail.name) is on Pantopus now.")
            Button("Open its page") { actions.openBusiness(claimed.businessUserId) }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("businessMap.card.openClaimed")
        } else {
            facts(detail)
            footer(detail)
        }
    }

    private func buttons(_ detail: BusinessListingDetail?) -> [BusinessMapCardButton] {
        var row: [BusinessMapCardButton] = []
        if let phone = detail?.phoneE164, let url = BusinessMapOpen.call(phone) {
            row.append(.init(id: "call", title: "Call", icon: .phone, spoken: "Call \(name)") { openURL(url) })
        }
        if let site = BusinessMapWords.webURL(detail?.website) {
            row.append(.init(id: "website", title: "Website", icon: .globe, spoken: "Open \(name)\u{2019}s website") { openURL(site) })
        }
        // Only to an address the server gives: a home-based business that keeps its own private has none, nor a point.
        if let detail, !detail.servesArea, detail.street != nil, let point = Self.point(detail) {
            row.append(.init(id: "directions", title: "Directions", icon: .navigation, spoken: "Directions to \(name)") {
                BusinessMapOpen.directions(to: point, name: name)
            })
        }
        let invite = BusinessMapOpen.inviteText(name: name).map { (isOpen: $inviting, words: $0) }
        row.append(.init(id: "invite", title: "Invite", icon: .send, spoken: "Invite \(name) to Pantopus", shares: invite) {
            inviting = true
        })
        return row
    }

    @ViewBuilder
    private func facts(_ detail: BusinessListingDetail) -> some View {
        let lines = factLines(detail)
        if !lines.isEmpty {
            VStack(spacing: Spacing.s0) {
                Divider().overlay(Theme.Color.appBorder)
                ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                    BusinessMapFactRow(last: index == lines.count - 1) { line }
                }
            }
        }
    }

    /// Each fact the listing has, in the drawn order: address, phone, website, social pages, official lines.
    private func factLines(_ detail: BusinessListingDetail) -> [AnyView] {
        var lines: [AnyView] = []
        let place = [detail.city, detail.state].compactMap { $0 }.joined(separator: ", ")
        if detail.servesArea {
            lines.append(AnyView(Text(place.isEmpty ? "Serves this area" : "Serves this area \u{00B7} \(place)")))
        } else if let street = detail.street {
            lines.append(AnyView(Text([street, detail.city].compactMap { $0 }.joined(separator: ", "))))
        }
        if let phone = detail.phoneE164, let url = BusinessMapOpen.call(phone) {
            lines.append(AnyView(link(BusinessMapWords.phone(phone), to: url)))
        }
        if let site = BusinessMapWords.webURL(detail.website) {
            lines.append(AnyView(link(BusinessMapWords.site(site), to: site)))
        }
        let socials = detail.socials.compactMap { network, link in BusinessMapWords.webURL(link).map { (network, $0) } }
            .sorted { $0.0 < $1.0 }
        if !socials.isEmpty {
            lines.append(AnyView(HStack(spacing: Spacing.s3) {
                ForEach(socials, id: \.0) { network, url in
                    link(BusinessMapWords.kindLabel(network), to: url)
                }
            }))
        }
        for line in detail.officialLines {
            let source = [line.sourceLabel, BusinessMapWords.monthYear(line.checkedOn)].compactMap { $0 }.joined(separator: ", ")
            lines.append(AnyView(
                Text("\(line.label): \(line.value)")
                    + Text(source.isEmpty ? "" : " \u{00B7} \(source)").foregroundStyle(Theme.Color.appTextSecondary)
            ))
        }
        return lines
    }

    private func link(_ words: String, to url: URL) -> some View {
        Link(destination: url) { Text(words).pointerHighlight(outset: Spacing.s1) }
            .foregroundStyle(Theme.Color.primary600)
    }

    private func footer(_ detail: BusinessListingDetail) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            let checked = BusinessMapWords.monthYear(detail.sourceDate).map { "checked \($0)" }
            let source = [detail.sourceLabel ?? "Business listing", checked].compactMap { $0 }
            BusinessMapSmallLine(text: source.joined(separator: " \u{00B7} "))
            if let candidate = detail.claimCandidateId {
                Button { actions.claim(candidate) } label: {
                    Text("Is this your business? Claim it")
                        .pulseFont(sized: 16, weight: .bold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity, minHeight: 52)
                        .background(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(Theme.Color.primary50))
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.primarySolid, lineWidth: 2)
                        )
                        .contentShape(Rectangle())
                        .pointerLift(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("businessMap.card.claim")
            }
            Button { reporting = true } label: {
                Text("Report a problem with this listing")
                    .pulseFont(sized: 13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessMap.card.report")
            .dialogsOpenHere { $0.modifier(reportDialog(.button(listing.id))) }
            if let sources = model.attribution ?? map.attribution {
                BusinessMapSmallLine(text: sources)
            }
        }
    }

    private var retry: some View {
        Button { tries += 1 } label: {
            Text("Couldn\u{2019}t load this listing \u{00B7} Try again")
                .pulseFont(sized: 13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessMap.card.retry")
    }

    private static func point(_ detail: BusinessListingDetail) -> CLLocationCoordinate2D? {
        guard let lat = detail.lat, let lng = detail.lng else { return nil }
        return CLLocationCoordinate2D(latitude: lat, longitude: lng)
    }
}

/// The card's lines while its read is out: grey bars in the card's own shape.
struct BusinessMapCardSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach([0.7, 0.45, 0.55], id: \.self) { share in
                RoundedRectangle(cornerRadius: Radii.xs)
                    .fill(Theme.Color.appSurfaceSunken)
                    .frame(height: 14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .scaleEffect(x: share, anchor: .leading)
            }
        }
        .accessibilityHidden(true)
    }
}
