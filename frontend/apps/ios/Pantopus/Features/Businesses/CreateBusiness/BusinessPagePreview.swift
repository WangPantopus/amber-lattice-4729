//
//  BusinessPagePreview.swift
//  Pantopus
//
//  A business's public page as it will look, from what is filled in so far:
//  shown beside the steps that create or claim a business on a big screen
//  (`WizardShell.livePreview`) and beside the page's editor. It is drawn with
//  the page's own parts; a part with nothing in it yet is an outline that says
//  what goes there. It shows what is being edited: a part that is out of sight
//  comes into view as it changes.
//

import SwiftUI

/// What the page would show so far.
struct BusinessPageSoFar: Equatable {
    /// A part that shows as an outline while there is nothing in it.
    enum Part {
        case trust, about, hours, place, services
    }

    /// Where an edit shows on the page.
    enum Spot: Hashable {
        case top
        case part(Part)
    }

    /// One time the business opens on one day (0 is Sunday), as "09:00" to "17:00".
    struct Opening {
        let day: Int
        let open: String
        let close: String
    }

    var name = ""
    /// Without its "@".
    var handle = ""
    /// "Camas, WA".
    var locality = ""
    var isVerified = false
    /// The pictures of a page that exists already.
    var logoURL: URL?
    var bannerURL: URL?
    /// Whether "Website" is among the buttons under the header; nil where nothing beside the preview sets it, and the
    /// buttons aren't drawn.
    var hasWebsite: Bool?
    var categories: [String] = []
    var trustLines: [BusinessTrustLine] = []
    var about = ""
    var hours: [BusinessHoursRow] = []
    var place: BusinessServiceArea?
    var services: [BusinessServiceRow] = []
    /// What a business that takes orders sells: its page lists it over About, and has no Services.
    var shop: [StorefrontItem] = []
    /// How many the page lists behind "See all", where `services` or `shop` holds only the first of them.
    var serviceCount: Int?
    /// The empty parts to outline: those the steps beside the preview fill in.
    var outlined: Set<Part> = [.about, .hours, .place]
}

extension BusinessPageSoFar {
    /// The most services a page lists (`PAGE_ITEMS` in the server's `businessCommerce/storefront.js`).
    static let mostServices = 20

    static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// "Camas, WA", or what there is of it.
    static func locality(city: String, state: String) -> String {
        [city, state].map(trimmed).filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// Where customers come, as the page words it: the town over the street, or the street alone until the town is in,
    /// with how far the business travels and the map of a place that has them.
    static func place(
        locality: String,
        street: String,
        serviceArea: String? = nil,
        point: BusinessGeoPoint? = nil,
        isApproximate: Bool = false
    ) -> BusinessServiceArea? {
        let street = trimmed(street)
        guard !(locality.isEmpty && street.isEmpty && serviceArea == nil) else { return nil }
        return BusinessServiceArea(
            title: [locality, street].first { !$0.isEmpty } ?? "Service area",
            detail: locality.isEmpty || street.isEmpty ? nil : street,
            serviceArea: serviceArea,
            latitude: point?.lat,
            longitude: point?.lng,
            isApproximate: isApproximate
        )
    }

    /// A business that goes to its customers: its town, and no street.
    static func serviceArea(_ locality: String) -> BusinessServiceArea? {
        guard !locality.isEmpty else { return nil }
        return BusinessServiceArea(title: "Service area", detail: nil, serviceArea: locality, latitude: nil, longitude: nil)
    }

    /// The week as the page lists it: "9 AM – 5 PM", a line for each time it opens that day, or "Closed".
    static func week(_ openings: [Opening]) -> [BusinessHoursRow] {
        let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        return days.enumerated().map { day, name in
            let times = openings.filter { $0.day == day }.sorted { $0.open < $1.open }.map { opening in
                opening.open == "00:00" && opening.close >= "23:59"
                    ? "Open 24 hours"
                    : "\(BusinessHolidayRow.clock(opening.open)) – \(BusinessHolidayRow.clock(opening.close))"
            }
            return BusinessHoursRow(
                id: "\(day)",
                dayLabel: name,
                timeLabel: times.isEmpty ? "Closed" : times.joined(separator: "\n"),
                isClosed: times.isEmpty
            )
        }
    }

    /// Where the page was edited since `before`: nil when it is the same, and when nobody edited it: a part of it was
    /// read (`outlined`), or several changed at once, as when the edits are discarded.
    func spotEdited(since before: BusinessPageSoFar) -> Spot? {
        guard outlined == before.outlined else { return nil }
        var spots: [Spot] = []
        if name != before.name || handle != before.handle || categories != before.categories
            || hasWebsite != before.hasWebsite || logoURL != before.logoURL || bannerURL != before.bannerURL {
            spots.append(.top)
        }
        if trustLines != before.trustLines { spots.append(.part(.trust)) }
        if about != before.about { spots.append(.part(.about)) }
        if hours != before.hours { spots.append(.part(.hours)) }
        // The town is in the header too: typing it shows the place, where the street beside it goes.
        if place != before.place { spots.append(.part(.place)) }
        if services != before.services || shop != before.shop || serviceCount != before.serviceCount {
            spots.append(.part(.services))
        }
        return spots.count == 1 ? spots.first : nil
    }
}

struct BusinessPagePreview: View {
    /// Said over the page: "Your page so far".
    let title: String
    let page: BusinessPageSoFar
    /// The logo picked and not uploaded yet.
    var logo: UIImage?
    /// The step of a wizard the page is beside: another one starts at the top of the page.
    var stage: AnyHashable?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// What the preview shows, and at which step.
    private struct Shown: Equatable {
        let page: BusinessPageSoFar
        let logo: ObjectIdentifier?
        let stage: AnyHashable?
    }

    var body: some View {
        ScrollViewReader { column in
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(title, style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                    .id(BusinessPageSoFar.Spot.top)
                VStack(spacing: Spacing.s0) {
                    header
                    VStack(alignment: .leading, spacing: Spacing.s0) { sections }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.bottom, Spacing.s5)
                }
                .background(Theme.Color.appBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
                // A picture of the page: its buttons do nothing, and don't dim while the editor beside it saves.
                .allowsHitTesting(false)
                .environment(\.isEnabled, true)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("businessPagePreview")
            .onChange(of: Shown(page: page, logo: logo.map { ObjectIdentifier($0) }, stage: stage)) { before, now in
                follow(before, now, in: column)
            }
        }
    }

    /// Brings what was just edited into view, where it isn't yet: its part, or the top for the header, a picked logo
    /// and the next step of a wizard.
    private func follow(_ before: Shown, _ now: Shown, in column: ScrollViewProxy) {
        let startsOver = before.stage != now.stage || before.logo != now.logo
        guard let spot = startsOver ? BusinessPageSoFar.Spot.top : now.page.spotEdited(since: before.page) else { return }
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
            // The title at the column's end would be past the top, so the column stops at its own margin over it. A
            // part comes in by its nearest edge, and stays put when it is all in view.
            column.scrollTo(spot, anchor: spot == .top ? .bottom : nil)
        }
    }

    private var header: some View {
        BizBannerHeader(
            name: page.name.isEmpty ? "Your business name" : page.name,
            handle: page.handle.isEmpty ? nil : "@\(page.handle)",
            locality: page.locality.isEmpty ? nil : page.locality,
            logoIcon: page.name.isEmpty ? .building2 : nil,
            logoImageURL: page.logoURL,
            logoImage: logo,
            bannerImageURL: page.bannerURL,
            verified: page.isVerified,
            // No shield on the chip for an unverified business, as on the page.
            chipIcon: page.isVerified ? .shieldCheck : nil
        )
    }

    @ViewBuilder private var sections: some View {
        if let hasWebsite = page.hasWebsite {
            buttons(.preview(hasWebsite: hasWebsite, namesCategories: !page.categories.isEmpty))
        }
        if !page.categories.isEmpty {
            BizCategoryRow(categories: BusinessProfileViewModel.categoryChips(page.categories))
                .padding(.top, page.hasWebsite == nil ? 14 : Spacing.s3)
        }
        section("License, bond and insurance", .trust, isFilled: !page.trustLines.isEmpty) {
            BusinessTrustCard(lines: page.trustLines, source: nil, checkedOn: nil)
        }
        if !page.shop.isEmpty {
            section("Order for pickup", .services, seeAll: seeAllServices, isFilled: true) { shop }
        }
        section("About", .about, isFilled: !page.about.isEmpty) {
            Text(page.about)
                .font(.system(size: 13.5))
                .tracking(-0.05)
                .foregroundStyle(Theme.Color.appTextStrong)
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        section("Hours", .hours, isFilled: !page.hours.isEmpty) {
            HoursTable(status: nil, rows: page.hours)
        }
        section("Service area", .place, isFilled: page.place != nil) {
            if let place = page.place { placeCard(place) }
        }
        if page.shop.isEmpty {
            section("Services", .services, seeAll: seeAllServices, isFilled: !page.services.isEmpty) {
                ServicesList(services: page.services)
            }
        }
    }

    /// Read as one: its Add buttons are only drawn here.
    private var shop: some View {
        StorefrontRows(items: page.shop, actions: StorefrontActions())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(page.shop.map { "\($0.name), \($0.service.priceLabel)" }.joined(separator: "; "))
    }

    /// The buttons a customer finds under the header, read as one line: they are only drawn here.
    private func buttons(_ links: BusinessProfileLinks) -> some View {
        let names = ["Follow", links.onEndorse == nil ? nil : "Endorse", links.onWebsite == nil ? nil : "Website"]
        return ProfileLinksRow(links: links)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Buttons: \(names.compactMap { $0 }.formatted())")
            .padding(.top, 14)
    }

    /// Read as one: its Directions button is only drawn here.
    private func placeCard(_ place: BusinessServiceArea) -> some View {
        ServiceAreaCard(area: place)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([place.title, place.detail, place.serviceArea].compactMap { $0 }.joined(separator: ", "))
    }

    private var seeAllServices: String? {
        guard let count = page.serviceCount, count > max(page.services.count, page.shop.count) else { return nil }
        return "See all \(count)"
    }

    /// A part of the page under its title: what it holds, or its outline.
    @ViewBuilder private func section(
        _ title: String,
        _ part: BusinessPageSoFar.Part,
        seeAll: String? = nil,
        isFilled: Bool,
        @ViewBuilder content: () -> some View
    ) -> some View {
        if isFilled || page.outlined.contains(part) {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                BizSectionHeader(title: title, seeAll: isFilled ? seeAll : nil)
                if isFilled { content() } else { outline(part) }
            }
            .id(BusinessPageSoFar.Spot.part(part))
        }
    }

    private func outline(_ part: BusinessPageSoFar.Part) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(icon(part), size: 14, color: Theme.Color.appTextMuted)
                .accessibilityHidden(true)
            Text(words(part))
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
        )
        .accessibilityElement(children: .combine)
    }

    private func icon(_ part: BusinessPageSoFar.Part) -> PantopusIcon {
        switch part {
        case .trust: .shield
        case .about: .fileText
        case .hours: .clock
        case .place: .mapPin
        case .services: .tag
        }
    }

    private func words(_ part: BusinessPageSoFar.Part) -> String {
        switch part {
        case .trust: "Once you've proved it's yours, what your official record says shows here."
        case .about: "What you write about your business shows here."
        case .hours: "Your opening hours show here."
        case .place: "Where customers find you shows here."
        case .services: "What you offer and its price show here."
        }
    }
}

#Preview("Business page so far") {
    ScrollView {
        VStack(spacing: Spacing.s6) {
            BusinessPagePreview(title: "Your page so far", page: BusinessPageSoFar())
            BusinessPagePreview(
                title: "Your page so far",
                page: BusinessPageSoFar(
                    name: "Tide Pool Cleaning",
                    handle: "tidepool",
                    locality: "Camas, WA",
                    categories: ["House cleaning"],
                    hours: BusinessPageSoFar.week((1...5).map { .init(day: $0, open: "09:00", close: "17:00") })
                )
            )
        }
        .padding(Spacing.s4)
    }
    .background(Theme.Color.appSurfaceSunken)
}
