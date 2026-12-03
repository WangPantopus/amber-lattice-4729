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

        // Each box takes the server's preferred line; every other source's value is offered beside it.
        let shownPhone = candidate.phoneMasked ? nil : candidate.phoneDisplay?.claimTrimmed
        let candidates: [ClaimTextField: String?] = [
            .name: candidate.name,
            .phone: shownPhone,
            .website: candidate.websiteDomain?.claimTrimmed
        ]
        let fallbacks = candidates.compactMapValues { $0 }
        for field in ClaimTextField.allCases {
            var list = options(field, preview: preview, resultTag: resultTag)
            if let fallback = fallbacks[field],
               !list.contains(where: { ClaimNames.comparable($0.value) == ClaimNames.comparable(fallback) }) {
                list.append(ClaimFieldOption(value: fallback, tag: resultTag))
            }
            page.options[field] = list
            if let best = list.first { page.use(best, for: field) }
        }

        page.categories = categoryChips(candidate: candidate, preview: preview)
        let typed = preview?.first("entity_type")?.text ?? preview?.suggestedEntityType
        page.businessType = BusinessEntityType(key: typed) ?? candidate.startingBusinessType

        fillLocation(&page, candidate: candidate, preview: preview, resultTag: resultTag)
        fillHours(&page, preview: preview)

        page.items = (preview?.suggestedCatalogItems ?? []).prefix(6).map { item in
            ClaimStarterItem(
                id: UUID().uuidString,
                name: item.name,
                price: item.priceCents.map(CatalogPrice.dollarsText) ?? "",
                kind: BusinessCatalogKind.from(item.kind).rawValue,
                // Suggestions (most are AI drafts from the website) start unticked: Publish never adds one unasked.
                isIncluded: false,
                description: item.description
            )
        }
        page.official = preview?.official ?? []
        return page
    }

    /// Every source's non-empty value for a field, best first, each once. A record's masked phone is never offered.
    private static func options(
        _ field: ClaimTextField,
        preview: BusinessEnrichPreview?,
        resultTag: ClaimSourceTag
    ) -> [ClaimFieldOption] {
        var seen = Set<String>()
        return (preview?.fields ?? []).filter { $0.key == field.rawValue }.compactMap { line -> ClaimFieldOption? in
            guard let text = line.text?.claimTrimmed, !text.contains("•") else { return nil }
            let value = field == .description ? String(text.prefix(CreateBusinessFieldLimits.maxDescription)) : text
            guard seen.insert(ClaimNames.comparable(value)).inserted else { return nil }
            return ClaimFieldOption(value: value, tag: ClaimSourceTag(line) ?? resultTag)
        }
    }

    /// The page's own values win over the sources' (shown as "Your page"); the sources fill only blanks and are
    /// offered beside the owner's. A line the owner hid in the business file stays hidden (empty) until they fill it.
    static func keepExisting(_ page: inout ClaimPageDraft, detail: BusinessDetailResponse) {
        let yours = ClaimSourceTag(label: "Your page", checkedOn: nil)
        let profile = detail.profile
        let overrides = profile?.attributes?["file_overrides"]?.dictValue ?? [:]
        let hidden = Set(overrides.compactMap { key, value in
            value.dictValue?["state"]?.stringValue == "hidden" ? ClaimTextField(rawValue: key) : nil
        })
        let saved: [ClaimTextField: String?] = [
            .name: detail.business.name,
            .phone: profile?.publicPhone,
            .email: profile?.publicEmail,
            .website: profile?.website,
            .description: profile?.description
        ]
        let own = saved.compactMapValues { $0?.claimTrimmed }
        // A hidden line stays hidden even if a value came back behind it (as on the web): the box starts empty and
        // the sources are only offered.
        for field in ClaimTextField.allCases {
            if hidden.contains(field) {
                page.use(ClaimFieldOption(value: "", tag: yours), for: field)
                page.hiddenFields.insert(field)
            } else if let value = own[field] {
                page.use(ClaimFieldOption(value: value, tag: yours), for: field)
            }
        }
        page.phoneSource = page.phone.isEmpty ? nil : page.phoneSource
        page.emailSource = page.email.isEmpty ? nil : page.emailSource
        page.websiteSource = page.website.isEmpty ? nil : page.websiteSource
        page.descriptionSource = page.description.isEmpty ? nil : page.descriptionSource
        if let type = BusinessEntityType(key: profile?.businessType) { page.businessType = type }
        let existing = (profile?.categories ?? []).compactMap(\.claimTrimmed)
        if !existing.isEmpty {
            let others = page.categories.filter { chip in !existing.contains { $0.lowercased() == chip.id } }
                .map { ClaimCategoryChip(name: $0.name, isOn: false) }
            page.categories = existing.map { ClaimCategoryChip(name: $0, isOn: true) } + others
        }
    }

    /// Claim mode: hours the page already has stay, marked as the page's own, and are saved again only if the owner
    /// changes them.
    static func keepExistingHours(_ page: inout ClaimPageDraft, rows: [BusinessHoursDTO]) {
        guard !rows.isEmpty else { return }
        page.hours = rows.filter { $0.isClosed != true }
            .compactMap { row -> ClaimHoursRange? in
                let open = String((row.openTime ?? "").prefix(5))
                let close = String((row.closeTime ?? "").prefix(5))
                guard open.count == 5, close.count == 5 else { return nil }
                return ClaimHoursRange(dayOfWeek: row.dayOfWeek, openTime: open, closeTime: close)
            }
            .sorted { ($0.dayOfWeek, $0.openTime) < ($1.dayOfWeek, $1.openTime) }
        page.hoursSource = ClaimSourceTag(label: "Your page", checkedOn: nil)
        page.hoursFound = false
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

    /// A day can come with two openings (lunch and dinner): both stay, one row each, as Locations & Hours keeps them.
    private static func fillHours(_ page: inout ClaimPageDraft, preview: BusinessEnrichPreview?) {
        let suggested = preview?.suggestedHours ?? []
        guard !suggested.isEmpty else { return }
        page.hours = ClaimHours.ranges(from: suggested)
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
            _ = try await api.request(
                BusinessesEndpoints.setLocationHours(
                    businessId: businessId,
                    locationId: locationId,
                    body: SetBusinessHoursRequest(hours: ClaimHours.save(page.hours).rows)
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
