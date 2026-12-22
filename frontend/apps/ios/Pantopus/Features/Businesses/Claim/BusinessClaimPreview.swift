//
//  BusinessClaimPreview.swift
//  Pantopus
//
//  Beside the claim steps on a big screen: the page the picked record starts
//  (K1, K2), the record itself while it is being proved (K3, K6), then the
//  page as Confirm or fix edits it (K4).
//

import SwiftUI

struct BusinessClaimPreview: View {
    let model: BusinessClaimModel

    var body: some View {
        if model.step == .prove || model.step == .otherWays, let candidate = model.candidate {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("The business you're proving", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                ClaimRecordCard(candidate: candidate)
            }
        } else {
            BusinessPagePreview(title: title, page: model.pageSoFar)
        }
    }

    private var title: String {
        if model.step == .confirm { return "Your page" }
        return model.mode == .create ? "Your page so far" : "Your page once it's proved"
    }
}

extension BusinessClaimModel {
    /// What the page would show so far.
    var pageSoFar: BusinessPageSoFar {
        if step == .confirm { return editedPage }
        return mode == .create ? startingPage : provedPage
    }

    /// A new page: the name being searched for, then what the picked record says.
    private var startingPage: BusinessPageSoFar {
        var start = BusinessPageSoFar()
        guard step != .find, let candidate else {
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

    /// A page that exists already: what proving it adds.
    private var provedPage: BusinessPageSoFar {
        var proved = BusinessPageSoFar()
        proved.name = existingName ?? ""
        proved.isVerified = true
        proved.outlined = [.trust]
        return proved
    }

    /// The page as Confirm or fix holds it.
    private var editedPage: BusinessPageSoFar {
        var edited = BusinessPageSoFar()
        edited.name = BusinessPageSoFar.trimmed(page.name)
        edited.isVerified = isVerified
        edited.locality = page.locality
        edited.categories = page.selectedCategories
        edited.trustLines = page.official
        edited.about = BusinessPageSoFar.trimmed(page.description)
        edited.place = page.servesAtAddress
            ? BusinessPageSoFar.place(locality: page.locality, street: page.street)
            : BusinessPageSoFar.serviceArea(page.locality)
        if page.hoursCanSave, page.hoursFound {
            edited.hours = BusinessPageSoFar.week(
                page.hours.map { .init(day: $0.dayOfWeek, open: $0.openTime, close: $0.closeTime) }
            )
        }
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
}

// MARK: - Steps listed beside the wizard on a big screen

extension BusinessClaimModel: WizardStepNaming {
    /// The steps' short names, listed down the left of the wizard on a big screen (`WizardShell`).
    var stepNames: [String] {
        Self.stepNameList
    }

    private static let stepNameList = ["Find it", "Prove it's yours", "Your page"]
}
