//
//  ListingDetailViewModel+Projection.swift
//  Pantopus
//
//  A listing as `ContentDetailShell` draws it: its cover, price, facts and the dock for whoever reads it.
//

import Foundation

/// What the deal agent changes on the page: nothing with its switch off.
struct ListingDealLook {
    /// The viewer's own card says where it stands, in the server's one word: the app adds none of its own.
    var hasBadge = false
    /// The seller's: how many offers wait for them.
    var waiting: Int?
    /// Both like the terms, and the buyer's offer is the next step.
    var isSettled = false
    /// "Suggest terms first".
    var start: ItemTalkList.Start?
    /// It is given away.
    private(set) var isFree = false

    func given(away isFree: Bool) -> ListingDealLook {
        var look = self
        look.isFree = isFree
        return look
    }
}

extension ListingDetailViewModel {
    var dealLook: ListingDealLook {
        guard DealItemsFlags.shared.isOn else { return ListingDealLook(start: talks?.start) }
        return ListingDealLook(
            hasBadge: (acceptedOffer ?? sold)?.badge != nil,
            waiting: isOwnedByMe ? received.filter { ["pending", "countered"].contains($0.status ?? "") }.count : nil,
            isSettled: settledTalk != nil,
            start: talks?.start
        )
    }

    /// The seller said yes to this one, and it isn't over.
    var sold: ListingOfferDTO? {
        received.first { $0.status == "accepted" }
    }

    /// What My listings shows of this one: a change here (edited, an offer accepted) reads the rows beside it again.
    var listedFacts: [String?]? {
        rawListing.map { listing in
            [listing.title, listing.status, listing.price.map { String($0) }, listing.isFree.map { String($0) }]
        }
    }

    /// The main button writes to whoever looks for it.
    var takesOnlyMessages: Bool {
        !isOwnedByMe && myOffer == nil && !hasCheckoutAction && rawListing.map(Self.takesOnlyMessages) == true
    }

    /// Terms both like, that this buyer hasn't sent yet.
    var settledTalk: String? {
        guard ownOffer == nil, let talk = talks?.talks.first, talk.isLive, talk.state == "agreed" else { return nil }
        return talk.id
    }

    static func project(
        _ listing: ListingDTO,
        viewerUserId: String? = nil,
        checkoutButton: ContentDetailDockButton? = nil,
        myOffer: ListingOfferDTO? = nil,
        deal: ListingDealLook = ListingDealLook(),
        isPuttingBack: Bool = false,
        tradeWith: String? = nil
    ) -> ContentDetailContent {
        let isViewerOwner: Bool = {
            guard let owner = listing.userId, !owner.isEmpty,
                  let viewer = viewerUserId, !viewer.isEmpty
            else { return false }
            return owner == viewer
        }()
        let sold = isSold(listing)
        // An accepted offer or trade holds the listing for that buyer until the handoff.
        let onHold = !sold && listing.status == "pending_pickup"
        let isGone = isOffSale(listing)
        let usual = isViewerOwner && isGone ? offSaleDock(isPuttingBack: isPuttingBack, deal: deal) : dock(
            isViewerOwner: isViewerOwner,
            instead: insteadOfAnOffer(on: listing, myOffer: myOffer),
            checkoutButton: checkoutButton,
            myOffer: myOffer,
            deal: deal.given(away: listing.isFree == true)
        )
        // The two of an accepted trade message each other; the card above says the rest.
        let buttons = tradeWith.map {
            ContentDetailDock(primary: ContentDetailDockButton(label: "Message \($0)", icon: .send))
        } ?? usual
        return ContentDetailContent(
            kind: .listing,
            cover: cover(for: listing, sold: sold),
            statusPill: sold
                ? ContentDetailPill(label: "Sold", icon: .alertCircle, tone: .error)
                : isGone && !isViewerOwner ? ContentDetailPill(label: "Archived", icon: .file, tone: .neutral)
                : onHold && !deal.hasBadge ? ContentDetailPill(label: "Pickup pending", icon: .clock, tone: .warning) : nil,
            hero: ContentDetailHero(
                title: listing.title ?? "Listing",
                categoryChip: nil,
                meta: nil,
                priceLine: priceLine(for: listing),
                // Nobody asks a seller whether a rent is by the week or the month.
                priceCaption: nil,
                priceStrikethrough: sold,
                inlinePills: inlinePills(for: listing),
                priceNote: WantedWords.beside(listing.budget),
                priceSpoken: listing.isLookedFor ? WantedWords.spoken(listing.budget) : nil
            ),
            statStrip: [],
            counterparty: counterparty(for: listing, isViewerOwner: isViewerOwner),
            modules: modules(for: listing, isViewerOwner: isViewerOwner),
            trustCapsules: [],
            dock: sold ? soldDock : buttons
        )
    }

    static func isSold(_ listing: ListingDTO) -> Bool {
        (listing.soldAt != nil) || listing.status == "sold"
    }

    /// Put away: by its seller, by a sale that ended so, or because its time ran out. A private match is a draft, so it isn't one.
    static func isOffSale(_ listing: ListingDTO) -> Bool {
        !isSold(listing) && listing.status == "archived"
    }

    /// Condition · pickup · distance pill row rendered directly under the
    /// price (replaces the old bottom trust-capsule row for listings).
    private static func inlinePills(for listing: ListingDTO) -> [ContentDetailPill] {
        var pills: [ContentDetailPill] = []
        if let condition = conditionLabel(listing.condition) {
            pills.append(ContentDetailPill(label: condition, icon: .sparkles, tone: .success))
        }
        if listing.layer == "rentals" {
            pills.append(ContentDetailPill(label: "Rental", icon: .calendar, tone: .business))
        } else if listing.isFree == true, !listing.isLookedFor {
            pills.append(ContentDetailPill(label: "Free", icon: .heart, tone: .success))
        } else {
            // What the listing says of it, where it says it.
            let handoff = listing.item?.handoff
            if handoff == nil || handoff?.pickup != nil { pills.append(ContentDetailPill(label: "Pickup", icon: .hand, tone: .neutral)) }
            if handoff?.delivery != nil { pills.append(ContentDetailPill(label: "Delivery", icon: .truck, tone: .neutral)) }
        }
        if listing.openToTrades == true, listing.isWanted != true {
            pills.append(ContentDetailPill(label: "Open to trades", icon: .arrowRightLeft, tone: .neutral))
        }
        if let distance = distanceLabel(listing.distanceMeters) {
            pills.append(ContentDetailPill(label: distance, icon: nil, tone: .neutral))
        }
        return pills
    }

    private static func priceLine(for listing: ListingDTO) -> String {
        if listing.isLookedFor { return WantedWords.wanted }
        if listing.isFree ?? false { return "Free" }
        guard let price = listing.price else { return "—" }
        return usd(price)
    }

    /// "$20" or "$20.50", as the price line shows amounts.
    static func usd(_ amount: Double) -> String {
        amount.truncatingRemainder(dividingBy: 1) == 0
            ? "$\(Int(amount))"
            : String(format: "$%.2f", amount)
    }

    private static func cover(for listing: ListingDTO, sold: Bool) -> ContentDetailCover {
        ContentDetailCover(
            imageUrl: (listing.firstImage ?? listing.mediaUrls?.first).flatMap(URL.init(string:)),
            gradient: ListingGradient.from(id: listing.id),
            placeholderIcon: placeholderIcon(category: listing.category, layer: listing.layer),
            pageCount: max(listing.mediaUrls?.count ?? 1, 1),
            activePage: 0,
            sold: sold,
            glassActions: [.share, .bookmark]
        )
    }

    /// The real seller (name, photo, verification) from the listing's creator
    /// identity. The seller viewing their own listing has no one to message here.
    private static func counterparty(for listing: ListingDTO, isViewerOwner: Bool) -> ContentDetailCounterparty {
        let seller = listing.creator
        let name = seller?.resolvedDisplayName ?? "Seller"
        return ContentDetailCounterparty(
            displayName: name,
            initials: GigDetailViewModel.initialsFromName(name),
            avatarUrl: seller?.resolvedAvatarURL,
            identityKind: "personal",
            verified: seller?.resolvedVerified ?? false,
            rating: nil,
            trailing: listing.locationName,
            showsMessageButton: !isViewerOwner
        )
    }

    private static func modules(for listing: ListingDTO, isViewerOwner: Bool) -> [ContentDetailModule] {
        var modules: [ContentDetailModule] = []
        if let body = listing.description, !body.isEmpty {
            modules.append(.description(ContentDetailDescription(
                title: "Description",
                icon: nil,
                body: body
            )))
        }
        var detailRows: [ContentDetailDetailsGrid.Row] = []
        if let condition = conditionLabel(listing.condition) {
            detailRows.append(ContentDetailDetailsGrid.Row(key: "Condition", value: condition))
        }
        detailRows += foodRows(for: listing)
        if let where_ = listing.locationName, !where_.isEmpty {
            detailRows.append(ContentDetailDetailsGrid.Row(key: "Location", value: where_))
        }
        // Its seller gets the point as it is, so a map would show their home: what buyers see is said instead.
        if isViewerOwner, listing.isOnMapForOthers {
            detailRows.append(ContentDetailDetailsGrid.Row(key: "On the map", value: "Buyers see a pin near it"))
        }
        if !detailRows.isEmpty {
            modules.append(.detailsGrid(ContentDetailDetailsGrid(title: "Details", icon: .info, rows: detailRows)))
        }
        if !isViewerOwner, let map = map(for: listing) { modules.append(.locationMap(map)) }
        return modules
    }

    /// About where it is, while its seller lets others see that.
    private static func map(for listing: ListingDTO) -> ContentDetailLocationMap? {
        guard !isSold(listing), listing.isNearPoint, let latitude = listing.latitude, let longitude = listing.longitude else { return nil }
        let near = "About where it is, not the exact spot."
        return ContentDetailLocationMap(
            latitude: latitude,
            longitude: longitude,
            isApproximate: true,
            footnote: listing.listingType == "wanted_request" ? near : "\(near) The seller shares the address after saying yes.",
            category: GigsCategory.from(backendKey: listing.category),
            subject: .listing
        )
    }

    private static let soldDock = ContentDetailDock(
        secondary: ContentDetailDockButton(label: "Seller", icon: .shoppingBag),
        primary: ContentDetailDockButton(label: "Find similar", icon: .search)
    )

    /// Somebody looks for it: there is nothing to buy, and a message is the way to them.
    static func takesOnlyMessages(_ listing: ListingDTO) -> Bool {
        listing.listingType == "wanted_request" && listing.status == "active"
    }

    /// What other people have where "Make offer" was, once the server takes no offers for it: held for somebody, off sale, or
    /// looked for. Their own offer that isn't over keeps its button.
    private static func insteadOfAnOffer(on listing: ListingDTO, myOffer: ListingOfferDTO?) -> ContentDetailDock? {
        let message = ContentDetailDockButton(label: "Message", icon: .send)
        if listing.status == "pending_pickup" {
            return ContentDetailDock(
                secondary: message,
                primary: ContentDetailDockButton(label: "Pickup pending", icon: .clock, enabled: false)
            )
        }
        guard myOffer == nil else { return nil }
        if takesOnlyMessages(listing) { return ContentDetailDock(primary: message) }
        guard isOffSale(listing) else { return nil }
        return ContentDetailDock(secondary: message, primary: ContentDetailDockButton(label: "Not for sale any more", enabled: false))
    }

    /// Its seller's while it is off sale: the way back comes first, and their offers stay within reach.
    private static func offSaleDock(isPuttingBack: Bool, deal: ListingDealLook) -> ContentDetailDock {
        ContentDetailDock(
            secondary: ownersSecond(deal),
            primary: isPuttingBack
                ? ContentDetailDockButton(label: "Putting it back…", icon: .clock, enabled: false)
                : ContentDetailDockButton(label: "Put it back on sale"),
            quiet: ContentDetailDockButton(label: offersLabel(deal))
        )
    }

    private static func ownersSecond(_ deal: ListingDealLook) -> ContentDetailDockButton {
        deal.waiting == nil ? ContentDetailDockButton(label: "Message", icon: .send) : ContentDetailDockButton(label: "Edit", icon: .pencil)
    }

    private static func offersLabel(_ deal: ListingDealLook) -> String {
        deal.waiting.map { $0 > 0 ? "View offers (\($0))" : "View offers" } ?? "View offers"
    }

    private static func dock(
        isViewerOwner: Bool,
        instead: ContentDetailDock?,
        checkoutButton: ContentDetailDockButton?,
        myOffer: ListingOfferDTO?,
        deal: ListingDealLook
    ) -> ContentDetailDock {
        if !isViewerOwner, let checkoutButton {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Message", icon: .send),
                primary: checkoutButton
            )
        }
        // It takes no new offers (the server refuses them); its seller still reaches the ones it had.
        if let instead, !isViewerOwner { return instead }
        // The buyer's open offer replaces "Make offer": "Your offer $20" (free-listing interest has no amount).
        let primaryLabel: String = if isViewerOwner {
            offersLabel(deal)
        } else if deal.isSettled {
            "See the settled terms"
        } else if let amount = myOffer?.amount, amount > 0 {
            "Your offer \(usd(amount))"
        } else if myOffer != nil {
            "Your offer"
        } else {
            // Something given away takes no price: as on the website.
            deal.isFree ? "I'm interested" : "Make offer"
        }
        return ContentDetailDock(
            secondary: ownersSecond(deal),
            primary: ContentDetailDockButton(label: primaryLabel, icon: nil),
            // "Suggest terms first": a discussion before any offer.
            quiet: isViewerOwner || myOffer != nil ? nil : deal.start.map { ContentDetailDockButton(label: $0.label, icon: nil) },
            quietNote: isViewerOwner || myOffer != nil ? nil : deal.start?.line
        )
    }

    private static func placeholderIcon(category: String?, layer: String?) -> PantopusIcon {
        if layer == "vehicles" { return .send }
        if layer == "rentals" { return .calendar }
        switch category ?? "" {
        case "furniture": return .home
        case "electronics": return .lightbulb
        case "clothing": return .shoppingBag
        case "tools": return .hammer
        case "books_media": return .file
        case "free_stuff": return .heart
        default: return .shoppingBag
        }
    }

    private static func conditionLabel(_ condition: String?) -> String? {
        guard let condition else { return nil }
        switch condition {
        case "new": return "New"
        case "like_new": return "Like new"
        case "good": return "Good"
        case "fair": return "Fair"
        case "for_parts": return "For parts"
        default: return condition.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    private static func distanceLabel(_ meters: Double?) -> String? {
        guard let meters else { return nil }
        let miles = meters / 1609.344
        if miles < 0.1 { return "< 0.1 mi" }
        if miles < 10 { return String(format: "%.1f mi", miles) }
        return "\(Int(miles)) mi"
    }

    /// What the seller of food has to say about it: the server sends both for Food & Baked Goods only.
    private static func foodRows(for listing: ListingDTO) -> [ContentDetailDetailsGrid.Row] {
        var rows: [ContentDetailDetailsGrid.Row] = []
        if let ingredients = listing.ingredients, !ingredients.isEmpty {
            rows.append(ContentDetailDetailsGrid.Row(key: "Ingredients", value: ingredients.joined(separator: ", ")))
        }
        if let bestBy = ListingBestByDay.label(listing.bestByDate) {
            rows.append(ContentDetailDetailsGrid.Row(key: "Best by", value: bestBy))
        }
        return rows
    }
}
