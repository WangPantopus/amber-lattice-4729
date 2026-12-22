//
//  EditBusinessPagePreview.swift
//  Pantopus
//
//  The business's page beside its editor on a big screen: what is typed, as
//  customers will see it once it is saved. On the open iPhone Duo held
//  sideways the fields end at the fold and the page takes the other side.
//  Phones and narrow windows keep the fields alone.
//

import SwiftUI

/// What the page shows that its editor doesn't edit.
struct EditBusinessPageRest {
    /// Without its "@".
    var handle = ""
    var isVerified = false
    var logoURL: URL?
    var bannerURL: URL?
    /// What About says while there is no description.
    var bio = ""
    /// The town under the name while the main place has none.
    var town = ""
    /// How far the business travels, in the page's words.
    var serviceArea: String?
    /// Where the main place is on the map; nil where the page draws no map.
    var point: BusinessGeoPoint?
    /// The point is near a home, not at it: the page offers no directions.
    var isApproximate = false
    /// Customers see the main place's town and never its street.
    var hidesStreet = false
    /// The week as it was, while the editor reads its hours again; nil when it hadn't been read.
    var hours: [BusinessHoursRow]?
    /// It takes orders for pickup on its page.
    var takesOrders = false
    /// What it offers, in the page's order; nil until it is read.
    var items: [StorefrontItem]?
}

extension EditBusinessPageRest {
    /// The most a page lists while the business takes orders (`MAX_PAGE_ITEMS` in the server's
    /// `businessCommerce/storefront.js`).
    static let mostItems = 300

    /// `mainPlace`: the location the editor edits.
    init(_ detail: BusinessDetailResponse, mainPlace: BusinessLocationDTO?) {
        let business = detail.business
        let profile = detail.profile
        handle = business.username ?? ""
        isVerified = BusinessCardModel.isVerified(
            status: profile?.verificationStatus,
            tier: profile?.identityVerificationTier
        )
        logoURL = business.profilePictureURL.flatMap(URL.init(string:))
        bannerURL = business.coverPhotoURL.flatMap(URL.init(string:))
        bio = BusinessPageSoFar.trimmed(business.bio ?? "")
        town = BusinessProfileViewModel.localityString(business: business, location: nil) ?? ""
        serviceArea = profile?.serviceArea?.displayText
        takesOrders = profile?.commerceSettings?.orderingEnabled == true
        // The server's rule for what a customer gets of a place (`toPublicBusinessLocation`): a home, a mailing address
        // and a business that goes to its customers show their town alone, and only the home is drawn on a map, nearby.
        let kind = BusinessPlaceKind(locationType: mainPlace?.locationType)
        hidesStreet = [.home, .travels, .mailing].contains(kind) && mainPlace?.showExactLocation != true
        isApproximate = hidesStreet && kind == .home
        point = hidesStreet && !isApproximate ? nil : mainPlace?.location
    }
}

extension StorefrontItem {
    /// As the page lists it. Its "Book" and "Ask for a quote" depend on who is looking.
    init(onPage item: BusinessCatalogItemDTO, fields: StorefrontItemFieldsDTO?) {
        let service = BusinessServiceRow(
            id: item.id,
            name: item.name,
            detail: item.description,
            priceLabel: BusinessProfileViewModel.priceLabel(for: item)
        )
        self.init(item, service: service, fields: fields)
    }
}

extension EditBusinessPageContent {
    /// The page once what is typed is saved. The hours and the services show, or say they are empty, once they are read.
    @MainActor
    func page(over rest: EditBusinessPageRest, hoursRead: Bool) -> BusinessPageSoFar {
        var page = BusinessPageSoFar()
        page.name = BusinessPageSoFar.trimmed(name.current)
        page.handle = rest.handle
        page.isVerified = rest.isVerified
        page.logoURL = logoURL ?? rest.logoURL
        page.bannerURL = bannerURL ?? rest.bannerURL
        page.hasWebsite = ExternalLink.webURL(EditBusinessPageMapper.normalizeWebsite(website.current)) != nil
        page.categories = EditBusinessPageMapper.categories(category.current)
        page.about = [writtenAbout, rest.bio, BusinessPageSoFar.trimmed(tagline.current)].first { !$0.isEmpty } ?? ""
        let town = BusinessPageSoFar.locality(city: location.city.current, state: location.state.current)
        page.locality = town.isEmpty && !location.hasAddressEdits ? rest.town : town
        page.place = BusinessPageSoFar.place(
            locality: town,
            street: rest.hidesStreet ? "" : street,
            serviceArea: rest.serviceArea,
            point: rest.point,
            isApproximate: rest.isApproximate
        )
        page.outlined = [.about, .place]
        if let week = hoursRead ? weekOnPage : rest.hours {
            page.hours = week
            page.outlined.insert(.hours)
        }
        if let items = rest.items {
            // A shop by the page's own rule (`Storefront.init`): it takes orders, and something can be ordered.
            if rest.takesOrders, items.contains(where: \.canOrder) {
                page.shop = Array(items.prefix(StorefrontSection.rowsFirst))
            } else {
                page.services = items.prefix(ServicesList.shownFirst).map(\.service)
            }
            // Everything on the page of a business that takes orders; its first ones on another's.
            page.serviceCount = rest.takesOrders ? items.count : min(items.count, BusinessPageSoFar.mostServices)
            page.outlined.insert(.services)
        }
        return page
    }

    private var logoURL: URL? {
        guard case let .filled(_, _, url) = logo else { return nil }
        return url.flatMap(URL.init(string:))
    }

    private var bannerURL: URL? {
        guard case let .filled(_, _, url) = banner else { return nil }
        return url.flatMap(URL.init(string:))
    }

    private var writtenAbout: String {
        guard case let .field(field, _) = description else { return "" }
        return BusinessPageSoFar.trimmed(field.current)
    }

    /// With the suite, as the page writes it: "805 Broadway Street, Suite 500".
    private var street: String {
        [location.address.current, location.suite.current]
            .map(BusinessPageSoFar.trimmed)
            .filter { !$0.isEmpty }
            .joined(separator: ", ")
    }

    /// The days that are set, as a save would send them.
    var weekOnPage: [BusinessHoursRow] {
        let saved = EditBusinessPageMapper.savedWeek(from: hours).filter { $0.isClosed || $0.openTime != nil }
        let days = Set(saved.map { "\($0.dayOfWeek)" })
        let openings: [BusinessPageSoFar.Opening] = saved.compactMap { row in
            guard !row.isClosed, let open = row.openTime, let close = row.closeTime else { return nil }
            // A day nobody touched carries the seconds it was saved with: "09:00:00".
            return .init(day: row.dayOfWeek, open: String(open.prefix(5)), close: String(close.prefix(5)))
        }
        return BusinessPageSoFar.week(openings).filter { days.contains($0.id) }
    }
}

// MARK: - The fields and the page

/// The editor's fields with the page beside them, where a window has room for both.
struct EditBusinessPageBeside<Fields: View>: View {
    /// Told whether the page stands beside the fields.
    @Binding var isBeside: Bool
    let page: @MainActor () -> AnyView
    @ViewBuilder let fields: () -> Fields
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the editor: the fields and the page each keep to their own side of it.
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = layout
        HStack(spacing: Spacing.s0) {
            fields()
                .frame(width: layout.preview > 0 ? layout.step : nil)
                .frame(maxWidth: .infinity)
            if layout.preview > 0 {
                LivePreviewColumn(layout: layout, identifier: "editBusinessPage.livePreview", preview: page)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // Not before its width is known: the loading page has said already how it stands.
        .onChange(of: layout.preview > 0, initial: true) { _, isShown in
            if width > 0 { isBeside = isShown }
        }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: isAllowed ? WizardWideLayout.minimumScreenWidth : .infinity)
    }

    private var isAllowed: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
    }

    /// The widest windows hold the page and both of the fields' columns.
    private var layout: WizardWideLayout {
        WizardWideLayout(
            width: isAllowed ? width : 0,
            hinge: hinge,
            hasRail: false,
            hasPreview: true,
            stepHoldsTwo: true
        )
    }
}

/// The editor on a big screen while it loads: the strip, the fields' columns and the page, where each will be.
struct EditBusinessPageLoading: View {
    @Binding var isBeside: Bool

    var body: some View {
        VStack(spacing: Spacing.s0) {
            Shimmer(height: 32, cornerRadius: 0)
            EditBusinessPageBeside(isBeside: $isBeside) {
                AnyView(page)
            } fields: {
                ScrollView {
                    WideColumns {
                        VStack(alignment: .leading, spacing: Spacing.s4) {
                            Shimmer(height: 180, cornerRadius: Radii.lg)
                                .padding(.bottom, Spacing.s8)
                            Shimmer(width: 180, height: 24)
                            Shimmer(height: 88, cornerRadius: Radii.md)
                            Shimmer(height: 88, cornerRadius: Radii.md)
                        }
                        .padding([.horizontal, .top], Spacing.s4)
                        .placeColumn(.leading, order: 0)
                        VStack(alignment: .leading, spacing: Spacing.s4) {
                            Shimmer(width: 120, height: 24)
                            Shimmer(height: 300, cornerRadius: Radii.lg)
                        }
                        .padding([.horizontal, .top], Spacing.s4)
                        .placeColumn(.trailing, order: 1)
                    }
                }
                .wideColumnsScreen()
            }
        }
    }

    private var page: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Shimmer(height: 150, cornerRadius: Radii.xl)
            Shimmer(width: 200, height: 24)
            Shimmer(height: 72, cornerRadius: Radii.lg)
            Shimmer(height: 220, cornerRadius: Radii.lg)
            Shimmer(height: 120, cornerRadius: Radii.lg)
        }
    }
}
