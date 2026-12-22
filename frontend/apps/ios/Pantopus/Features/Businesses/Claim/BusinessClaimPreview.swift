//
//  BusinessClaimPreview.swift
//  Pantopus
//
//  Beside the claim steps on a big screen: the page the picked record starts,
//  or a page that exists as it is (K1, K2), the record itself over that page
//  while it is being proved (K3, K6), then the page as Confirm or fix edits it
//  (K4). It shows nothing a proof adds until the proof is in: an outline says
//  where it goes.
//

import SwiftUI

struct BusinessClaimPreview: View {
    let model: BusinessClaimModel

    var body: some View {
        // The page stays one view through the steps, so each step starts at the column's top.
        VStack(alignment: .leading, spacing: Spacing.s5) {
            if model.isProving, let candidate = model.candidate {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text("The business you're proving", style: .overline)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityAddTraits(.isHeader)
                    ClaimRecordCard(candidate: candidate)
                }
            }
            BusinessPagePreview(title: title, page: model.pageSoFar, stage: model.step)
        }
    }

    private var title: String {
        let isConfirm = model.step == .confirm
        if model.mode == .create { return isConfirm ? "Your page" : "Your page so far" }
        // A page that exists can hold more than this step fills in (its other services, its photos).
        return isConfirm ? "What goes on your page" : "Your page"
    }
}

extension BusinessClaimModel {
    /// The steps that prove the business is theirs.
    var isProving: Bool {
        step == .prove || step == .otherWays
    }

    /// What the page would show so far.
    var pageSoFar: BusinessPageSoFar {
        if step == .confirm { return editedPage }
        var page = mode == .create ? startingPage : pageAsItIs
        // Where the record's lines go once the proof is in: only a licence brings any.
        if isProving, candidate?.licence?.isEmpty == false { page.outlined.insert(.trust) }
        return page
    }

    /// A new page: the name being searched for, then what the picked record says.
    private var startingPage: BusinessPageSoFar {
        var start = BusinessPageSoFar()
        // A result someone else has proved doesn't start this page: the typed name stays, as on the step before.
        guard step != .find, let candidate, !candidate.alreadyClaimed || candidate.claimedByThisBusiness else {
            // The box also takes a phone or a licence number: only words are a name.
            let typed = BusinessPageSoFar.trimmed(query)
            if !typed.contains(where: \.isNumber) { start.name = typed }
            return start
        }
        start.name = candidate.name
        start.locality = candidate.locality
        start.categories = candidate.whatTheyDo.map { [$0] } ?? []
        // The town only: the record's street can be someone's home, which a page never shows.
        start.place = BusinessPageSoFar.place(locality: candidate.locality, street: "")
        return start
    }

    /// The top of a page that exists already, its About and its place, as customers see them now: no verified mark
    /// before the proof. The outline says what the proof adds.
    private var pageAsItIs: BusinessPageSoFar {
        var current = pageWithExistingHeader
        current.name = existingName ?? ""
        current.outlined = [.trust]
        guard let existing else { return current }
        let place = existing.profile?.primaryLocation
        let town = BusinessPageSoFar.locality(city: place?.city ?? "", state: place?.state ?? "")
        current.locality = town.isEmpty
            ? BusinessPageSoFar.locality(city: existing.business.city ?? "", state: existing.business.state ?? "")
            : town
        current.categories = existing.profile?.categories ?? []
        // What of the place a customer gets (a home shows its town alone) is the rule of the page's editor.
        let rest = EditBusinessPageRest(existing, mainPlace: place)
        let said = [existing.profile?.description, rest.bio, existing.business.tagline]
        current.about = said.map { BusinessPageSoFar.trimmed($0 ?? "") }.first { !$0.isEmpty } ?? ""
        current.place = BusinessPageSoFar.place(
            locality: town,
            street: rest.hidesStreet ? "" : place?.streetLine ?? "",
            serviceArea: rest.serviceArea,
            point: rest.point,
            isApproximate: rest.isApproximate
        )
        return current
    }

    /// A page with what these steps don't change at its top: the username it has (a new page's was picked from the
    /// record's name), and an existing page's logo and banner.
    private var pageWithExistingHeader: BusinessPageSoFar {
        var page = BusinessPageSoFar()
        page.handle = existing?.business.username ?? draftUsername ?? ""
        page.logoURL = existing?.business.profilePictureURL.flatMap(URL.init(string:))
        page.bannerURL = existing?.business.coverPhotoURL.flatMap(URL.init(string:))
        return page
    }

    /// The page as Confirm or fix holds it.
    private var editedPage: BusinessPageSoFar {
        var edited = pageWithExistingHeader
        edited.name = BusinessPageSoFar.trimmed(page.name)
        edited.isVerified = isVerified
        edited.locality = page.locality
        edited.categories = page.selectedCategories
        // After "Skip for now" the page has none of the record's lines: only a proof ties the record to the business.
        if isVerified {
            edited.trustLines = page.official
        } else if !page.official.isEmpty {
            edited.outlined.insert(.trust)
        }
        edited.about = BusinessPageSoFar.trimmed(page.description)
        edited.place = page.servesAtAddress
            ? BusinessPageSoFar.place(locality: page.locality, street: page.street)
            : BusinessPageSoFar.serviceArea(page.locality)
        edited.hours = weekOnPage
        edited.services = page.items.filter { $0.isIncluded && !BusinessPageSoFar.trimmed($0.name).isEmpty }.map { item in
            BusinessServiceRow(
                id: item.id,
                name: item.name,
                detail: item.description,
                // The page's own word for a service with no price.
                priceLabel: CatalogPrice.cents(item.price).map { "$\(CatalogPrice.dollarsText($0))" } ?? "Contact"
            )
        }
        return edited
    }

    /// The week as the page will list it: a page's own hours as they are, or the rows these steps save, where a day may
    /// be one span and the closed days may be left out to fit.
    private var weekOnPage: [BusinessHoursRow] {
        guard page.hoursCanSave else { return [] }
        guard page.hoursFound else {
            guard !page.hours.isEmpty else { return [] }
            return BusinessPageSoFar.week(page.hours.map { .init(day: $0.dayOfWeek, open: $0.openTime, close: $0.closeTime) })
        }
        let saved = ClaimHours.save(page.hours)
        let week = BusinessPageSoFar.week(saved.rows.compactMap { row in
            guard let open = row.openTime, let close = row.closeTime else { return nil }
            return .init(day: row.dayOfWeek, open: open, close: close)
        })
        return saved.closedLeftOut ? week.filter { !$0.isClosed } : week
    }
}

// MARK: - Steps listed beside the wizard on a big screen

extension BusinessClaimModel: WizardStepNaming {
    /// The steps' short names, listed down the left of the wizard on a big screen (`WizardShell`).
    var stepNames: [String] {
        Self.stepNameList
    }

    private static let stepNameList = ["Find it", "Prove it's yours", "Your page"]

    /// "Skip for now": nothing is proved, so the list doesn't tick it.
    var skippedSteps: Set<Int> {
        step == .confirm && !isVerified ? [ClaimStep.prove.stepNumber] : []
    }
}
