//
//  BusinessClaimPage.swift
//  Pantopus
//
//  Confirm or fix (board K4): the page as the record, the listing and the
//  business's own website give it, and the saves that make it the page.
//  Nothing a source says is saved until the owner taps Publish or Save as
//  draft (plan rule 4: the owner's word is final).
//

import Foundation

enum ClaimPagePrefill {
    /// The first line the server prefers for each key; the find result fills what the preview leaves out.
    static func page(candidate: BusinessFindCandidate, preview: BusinessEnrichPreview?) -> ClaimPageDraft {
        var page = ClaimPageDraft()
        let resultTag = ClaimSourceTag(label: candidate.sourceLabel, checkedOn: candidate.checkedOn)

        let name = preview?.first("name")
        page.name = name?.text ?? candidate.name
        page.nameSource = ClaimSourceTag(name) ?? resultTag

        page.categories = categoryChips(candidate: candidate, preview: preview)
        let typed = preview?.first("entity_type")?.text ?? preview?.suggestedEntityType
        page.businessType = BusinessEntityType(key: typed) ?? candidate.startingBusinessType

        if let phone = preview?.first("public_phone"), let text = phone.text, !text.contains("•") {
            page.phone = text
            page.phoneSource = ClaimSourceTag(phone)
        } else if !candidate.phoneMasked, let shown = candidate.phoneDisplay, !shown.isEmpty {
            page.phone = shown
            page.phoneSource = resultTag
        }
        if let email = preview?.first("public_email"), let text = email.text {
            page.email = text
            page.emailSource = ClaimSourceTag(email)
        }
        if let website = preview?.first("website"), let text = website.text {
            page.website = text
            page.websiteSource = ClaimSourceTag(website)
        } else if let domain = candidate.websiteDomain {
            page.website = domain
            page.websiteSource = resultTag
        }
        if let description = preview?.first("description"), let text = description.text {
            page.description = String(text.prefix(CreateBusinessFieldLimits.maxDescription))
            page.descriptionSource = ClaimSourceTag(description)
        }

        fillLocation(&page, candidate: candidate, preview: preview, resultTag: resultTag)
        fillHours(&page, preview: preview)

        page.items = (preview?.suggestedCatalogItems ?? []).prefix(6).map { item in
            ClaimStarterItem(
                id: UUID().uuidString,
                name: item.name,
                price: item.priceCents.map(CatalogPrice.dollarsText) ?? "",
                kind: BusinessCatalogKind.from(item.kind).rawValue,
                isIncluded: true,
                description: item.description
            )
        }
        page.official = preview?.official ?? []
        return page
    }

    /// The page's own values win over the sources' (shown as "Your page"); the sources fill only blanks.
    static func keepExisting(_ page: inout ClaimPageDraft, detail: BusinessDetailResponse) {
        let yours = ClaimSourceTag(label: "Your page", checkedOn: nil)
        let profile = detail.profile
        if let name = detail.business.name?.claimTrimmed {
            page.name = name
            page.nameSource = yours
        }
        if let phone = profile?.publicPhone?.claimTrimmed {
            page.phone = phone
            page.phoneSource = yours
        }
        if let email = profile?.publicEmail?.claimTrimmed {
            page.email = email
            page.emailSource = yours
        }
        if let website = profile?.website?.claimTrimmed {
            page.website = website
            page.websiteSource = yours
        }
        if let description = profile?.description?.claimTrimmed {
            page.description = description
            page.descriptionSource = yours
        }
        if let type = BusinessEntityType(key: profile?.businessType) { page.businessType = type }
        let existing = (profile?.categories ?? []).compactMap(\.claimTrimmed)
        if !existing.isEmpty {
            let others = page.categories.filter { chip in !existing.contains { $0.lowercased() == chip.id } }
                .map { ClaimCategoryChip(name: $0.name, isOn: false) }
            page.categories = existing.map { ClaimCategoryChip(name: $0, isOn: true) } + others
        }
    }

    private static func categoryChips(candidate: BusinessFindCandidate, preview: BusinessEnrichPreview?) -> [ClaimCategoryChip] {
        var chips: [ClaimCategoryChip] = []
        func add(_ name: String, on: Bool) {
            let trimmed = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(CreateBusinessFieldLimits.maxCategory))
            guard !trimmed.isEmpty, !chips.contains(where: { $0.id == trimmed.lowercased() }) else { return }
            chips.append(ClaimCategoryChip(name: trimmed, isOn: on))
        }
        // The server's preferred categories line is picked; every other suggestion is offered, off.
        let fields = preview?.fields.filter { $0.key == "categories" } ?? []
        for (index, field) in fields.enumerated() {
            let names: [String] = switch field.value {
            case let .array(items): items.compactMap(\.stringValue)
            case let .string(text): [text]
            default: []
            }
            names.forEach { add($0, on: index == 0) }
        }
        if let what = candidate.whatTheyDo { add(what, on: chips.allSatisfy { !$0.isOn }) }
        preview?.suggestedCategories.forEach { add($0, on: false) }
        return Array(chips.prefix(12))
    }

    private static func fillLocation(
        _ page: inout ClaimPageDraft,
        candidate: BusinessFindCandidate,
        preview: BusinessEnrichPreview?,
        resultTag: ClaimSourceTag
    ) {
        let location = preview?.location
        page.street = location?.street ?? candidate.street ?? ""
        page.city = location?.city ?? candidate.city ?? ""
        page.state = location?.state ?? candidate.state ?? ""
        page.zip = location?.zipcode ?? candidate.zipcode ?? ""
        page.latitude = location?.lat
        page.longitude = location?.lng
        page.homeLike = location?.homeLike ?? (candidate.street == nil && candidate.isPublicRecord)
        // A home's street is never shown: a home-like record starts as a service area with no street at all.
        if page.homeLike { page.street = "" }
        page.servesAtAddress = !page.street.isEmpty && location?.serviceAreaSuggested != true
        let addressField = preview?.first("address")
        page.locationSource = ClaimSourceTag(addressField) ?? resultTag
    }

    private static func fillHours(_ page: inout ClaimPageDraft, preview: BusinessEnrichPreview?) {
        let suggested = preview?.suggestedHours ?? []
        guard !suggested.isEmpty else { return }
        page.hours = (0..<7).map { day in
            guard let row = suggested.first(where: { $0.dayOfWeek == day }) else {
                return BusinessHoursDay(dayOfWeek: day, openTime: "", closeTime: "", isClosed: true)
            }
            let open = String((row.openTime ?? "").prefix(5))
            let close = String((row.closeTime ?? "").prefix(5))
            return BusinessHoursDay(
                dayOfWeek: day,
                openTime: open,
                closeTime: close,
                isClosed: row.isClosed || open.isEmpty || close.isEmpty
            )
        }
        page.hoursFound = true
        if let label = suggested.first?.sourceLabel {
            page.hoursSource = ClaimSourceTag(
                label: label,
                checkedOn: nil,
                isSuggestion: suggested.first?.source == "website_ai_draft"
            )
        }
    }
}

/// Saves Confirm or fix onto the draft: the profile, where it works, its hours and the starter services.
struct ClaimPageSaver {
    let api: APIClient
    let businessId: String
    let knownLocationId: String?

    func save(_ page: ClaimPageDraft) async throws {
        try await saveProfile(page)
        let locationId = try await saveLocation(page)
        if let locationId, page.hoursFound {
            let rows = page.hours.map { day in
                SetBusinessHoursDayRequest(
                    dayOfWeek: day.dayOfWeek,
                    openTime: day.isClosed ? nil : day.openTime.nilIfBlank,
                    closeTime: day.isClosed ? nil : day.closeTime.nilIfBlank,
                    isClosed: day.isClosed
                )
            }
            _ = try await api.request(
                BusinessesEndpoints.setLocationHours(
                    businessId: businessId,
                    locationId: locationId,
                    body: SetBusinessHoursRequest(hours: rows)
                ),
                as: BusinessLocationHoursResponse.self
            )
        }
        for item in page.items where item.isIncluded {
            let body = BusinessCatalogItemRequest(
                name: item.name.trimmingCharacters(in: .whitespacesAndNewlines),
                description: item.description,
                kind: item.kind,
                status: BusinessCatalogStatus.active.rawValue,
                priceCents: CatalogPrice.cents(item.price),
                priceMaxCents: nil,
                priceUnit: nil,
                durationMinutes: nil,
                isFeatured: false,
                categoryId: nil,
                // One key per suggested item, so a retried save never adds it twice.
                clientRequestId: item.id
            )
            _ = try await api.request(BusinessCatalogEndpoints.createItem(businessId: businessId, body: body))
        }
    }

    private func saveProfile(_ page: ClaimPageDraft) async throws {
        // Only what the page holds is sent: an empty box here never clears what the business already saved.
        var patch = UpdateBusinessRequest()
        patch.name = page.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let categories = Array(page.selectedCategories.prefix(10))
        if !categories.isEmpty { patch.categories = categories }
        patch.businessType = page.businessType.rawValue
        patch.description = page.description.claimTrimmed.map { String($0.trimmingCharacters(in: .whitespacesAndNewlines).prefix(5000)) }
        patch.publicPhone = page.phone.claimTrimmed.map { String($0.trimmingCharacters(in: .whitespacesAndNewlines).prefix(20)) }
        let email = page.email.trimmingCharacters(in: .whitespacesAndNewlines)
        if !email.isEmpty, AuthValidation.email(email) == nil { patch.publicEmail = email }
        patch.website = EditBusinessPageMapper.normalizeWebsite(page.website)
        if !page.servesAtAddress {
            var area: [String: JSONValue] = [:]
            if !page.city.isEmpty { area["city"] = .string(page.city) }
            if !page.state.isEmpty { area["state"] = .string(page.state) }
            if let lat = page.latitude, let lng = page.longitude {
                area["center_lat"] = .number(lat)
                area["center_lng"] = .number(lng)
            }
            if !area.isEmpty { patch.serviceArea = area }
        }
        _ = try await api.request(
            BusinessesEndpoints.updateBusiness(businessId: businessId, body: patch),
            as: BusinessMutationMessageResponse.self
        )
    }

    /// The location hours hang on: the one create-full made, the business's primary, or a new one for a street the
    /// owner typed. A service area keeps the location it has (with no street shown) and adds none.
    private func saveLocation(_ page: ClaimPageDraft) async throws -> String? {
        let existing = try await primaryLocationId()
        let street = page.street.trimmingCharacters(in: .whitespacesAndNewlines)
        guard page.servesAtAddress, street.count >= 3, !page.city.isEmpty else { return existing }
        if let existing {
            _ = try await api.request(
                BusinessesEndpoints.updateLocation(
                    businessId: businessId,
                    locationId: existing,
                    body: UpdateBusinessLocationRequest(
                        address: street,
                        city: page.city,
                        state: page.state.nilIfBlank,
                        zipcode: page.zip.nilIfBlank
                    )
                ),
                as: BusinessMutationMessageResponse.self
            )
            return existing
        }
        let created: CreateBusinessLocationResponse = try await api.request(
            BusinessesEndpoints.createLocation(
                businessId: businessId,
                body: CreateBusinessLocationRequest(
                    address: street,
                    city: page.city,
                    state: page.state.nilIfBlank,
                    zipcode: page.zip.nilIfBlank
                )
            )
        )
        return created.location?.id
    }

    private func primaryLocationId() async throws -> String? {
        if let knownLocationId { return knownLocationId }
        let detail: BusinessDetailResponse = try await api.request(BusinessesEndpoints.business(businessId: businessId))
        return detail.profile?.primaryLocation?.id
            ?? detail.locations.first { $0.isPrimary == true }?.id
            ?? detail.locations.first?.id
    }
}

private extension String {
    var nilIfBlank: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
