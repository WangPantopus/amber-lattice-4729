//
//  BusinessPagePreview.swift
//  Pantopus
//
//  A business's public page as it will look, from what is filled in so far:
//  shown beside the steps that create or claim a business on a big screen
//  (`WizardShell.livePreview`). It is drawn with the page's own parts; a part
//  with nothing in it yet is an outline that says what goes there.
//

import SwiftUI

/// What the page would show so far.
struct BusinessPageSoFar: Equatable {
    /// A part that shows as an outline while there is nothing in it.
    enum Part {
        case trust, about, hours, place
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
    var categories: [String] = []
    var trustLines: [BusinessTrustLine] = []
    var about = ""
    var hours: [BusinessHoursRow] = []
    var place: BusinessServiceArea?
    var services: [BusinessServiceRow] = []
    /// The empty parts to outline: those the steps beside the preview fill in.
    var outlined: Set<Part> = [.about, .hours, .place]
}

extension BusinessPageSoFar {
    static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// "Camas, WA", or what there is of it.
    static func locality(city: String, state: String) -> String {
        [city, state].map(trimmed).filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// Where customers come, as the page words it: the town over the street, or the street alone until the town is in.
    static func place(locality: String, street: String) -> BusinessServiceArea? {
        let street = trimmed(street)
        guard !(locality.isEmpty && street.isEmpty) else { return nil }
        return BusinessServiceArea(
            title: locality.isEmpty ? street : locality,
            detail: locality.isEmpty || street.isEmpty ? nil : street,
            serviceArea: nil,
            latitude: nil,
            longitude: nil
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
}

struct BusinessPagePreview: View {
    /// Said over the page: "Your page so far".
    let title: String
    let page: BusinessPageSoFar
    /// The logo picked and not uploaded yet.
    var logo: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title, style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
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
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessPagePreview")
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
        if !page.categories.isEmpty {
            BizCategoryRow(categories: BusinessProfileViewModel.categoryChips(page.categories))
                .padding(.top, 14)
        }
        section("Licence, bond and insurance", .trust, isFilled: !page.trustLines.isEmpty) {
            BusinessTrustCard(lines: page.trustLines, source: nil, checkedOn: nil)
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
            if let place = page.place { ServiceAreaCard(area: place) }
        }
        if !page.services.isEmpty {
            BizSectionHeader(title: "Services")
            ServicesList(services: page.services)
        }
    }

    /// A part of the page under its title: what it holds, or its outline.
    @ViewBuilder private func section(
        _ title: String,
        _ part: BusinessPageSoFar.Part,
        isFilled: Bool,
        @ViewBuilder content: () -> some View
    ) -> some View {
        if isFilled {
            BizSectionHeader(title: title)
            content()
        } else if page.outlined.contains(part) {
            BizSectionHeader(title: title)
            outline(part)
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
        }
    }

    private func words(_ part: BusinessPageSoFar.Part) -> String {
        switch part {
        case .trust: "Once you've proved it's yours, what your official record says shows here."
        case .about: "What you write about your business shows here."
        case .hours: "Your opening hours show here."
        case .place: "Where customers find you shows here."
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
