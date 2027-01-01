//
//  CrewDayFormPackages.swift
//  Pantopus
//
//  A service offers its own package names, capability questions and photo requirements.
//

import SwiftUI

extension CrewDayFormModel {
    static func price(_ option: CrewDayOptionDTO, repeats: Bool) -> CrewDayPriceInput {
        CrewDayPriceInput(
            savedId: repeats ? nil : option.id,
            label: option.label,
            priceCents: option.needsLook ? nil : option.priceCents,
            needsLook: option.needsLook,
            usualItemId: option.usualItemId,
            usual: repeats ? nil : option.usual,
            package: option.package,
            workMinutes: option.workMinutes,
            between: option.between,
            can: option.can,
            covered: repeats ? nil : option.covered
        )
    }

    var usesPackages: Bool {
        draft.prices.contains { $0.package != nil }
    }

    var currentPrices: [CrewDayPriceInput] {
        draft.prices.filter { $0.package == nil || $0.package == "other" || $0.priceCents != nil || $0.workMinutes != nil }
    }

    var packageProblem: String? {
        guard usesPackages, can("price_options") else { return nil }
        guard let packageChoices else { return "Check the packages for this work or use your own prices." }
        let fixed = currentPrices.filter { $0.package != "other" }
        if fixed.isEmpty { return "Fill in at least one package." }
        for price in fixed {
            guard let cents = price.priceCents, cents > 0, let minutes = price.workMinutes, (10...600).contains(minutes) else {
                return "Give each package a price and 10 to 600 minutes of work, or leave both boxes empty."
            }
        }
        guard let other = draft.prices.first(where: { $0.package == "other" }), let between = other.between,
              (0...120).contains(between) else { return "Enter 0 to 120 minutes to the next stop." }
        if packageChoices.coveredAsk != nil, other.covered != true { return "Confirm your insurance covers this work." }
        return nil
    }

    func readPackageChoices() async {
        let service = draft.service
        guard !service.isEmpty, list?.canEdit == true else { return }
        packageReadFailed = false
        do {
            let page: CrewDayPackagesDTO = try await APIClient.shared.request(
                CrewDayCrewEndpoints.packages(businessId: businessId, service: service)
            )
            guard !Task.isCancelled, draft.service == service else { return }
            guard page.on, page.other != nil, !page.packages.isEmpty else {
                packageChoices = nil
                return
            }
            packageChoices = page
        } catch {
            guard !Task.isCancelled, draft.service == service else { return }
            // Nobody hears of packages that this form doesn't use: the server may not have them at all.
            packageReadFailed = usesPackages && (error as? APIError)?.isPlainNo != true
        }
    }

    /// Prices for one service, including insurance, never become promises about another.
    func resetPackageChoices() {
        packageChoices = nil
        packageReadFailed = false
        otherPrices = nil
        if usesPackages { draft.prices = Draft().prices }
    }

    func togglePackages() {
        let before = draft.prices
        if let otherPrices {
            draft.prices = otherPrices
        } else if usesPackages {
            draft.prices = Draft().prices
        } else if let page = packageChoices, let other = page.other {
            draft.prices = page.packages.map { .init(label: $0.label, package: $0.package) }
            draft.prices.append(.init(label: other.label, needsLook: true, package: "other"))
        } else {
            return
        }
        otherPrices = before
    }
}

struct CrewDayChoosePackages: View {
    let model: CrewDayFormModel

    var body: some View {
        if model.packageReadFailed {
            GhostButton(title: "Try loading packages again") { await model.readPackageChoices() }
        }
        if model.packageChoices != nil || model.usesPackages {
            CrewDayChoice(
                title: "Offer packages",
                detail: "Homes answer a few questions to see a price or ask for a private quote.",
                isBox: true,
                isOn: model.usesPackages
            ) { model.togglePackages() }
                .accessibilityIdentifier("crewDay.editor.packages")
        }
    }
}

struct CrewDayPackageRows: View {
    @Bindable var model: CrewDayFormModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            CrewDayHeading(text: "Packages")
            if let page = model.packageChoices {
                ForEach(page.packages) { name in
                    if let row = model.draft.prices.first(where: { $0.package == name.package }) {
                        CrewDayPackagePrice(name: name, price: $model.draft.prices.row(row))
                    } else {
                        CrewDayIconButton(title: "Add \(name.label)", icon: .plus) {
                            model.draft.prices.append(.init(label: name.label, package: name.package))
                        }
                    }
                }
                if let row = model.draft.prices.first(where: { $0.package == "other" }) {
                    CrewDayPackageTrip(page: page, other: $model.draft.prices.row(row))
                }
                if !page.proof.isEmpty {
                    CrewDayHeading(text: "Photos for the report")
                    CrewDayChecks(items: page.proof.map(\.label))
                }
                if let text = page.taxText { CrewDayWords(text: text, isQuiet: true) }
            } else {
                ForEach(model.draft.prices) { row in CrewDayWords(text: row.label) }
                CrewDayWords(text: "We couldn't check the packages for this work. Try again or use your own prices.")
                GhostButton(title: "Try again") { await model.readPackageChoices() }
            }
        }
    }
}

private struct CrewDayPackagePrice: View {
    let name: CrewDayPackagesDTO.Name
    @Binding var price: CrewDayPriceInput

    var body: some View {
        let tag = "crewDay.editor.package.\(name.package)"
        CrewDayField(label: name.label, isGroup: true) {
            FittingColumns(minimum: 160, most: 2, spacing: Spacing.s3) {
                CrewDayDollarBox(label: "Total, tax included", cents: $price.priceCents, identifier: "\(tag).price")
                CrewDayPackageMinutes(label: "Minutes of work", value: $price.workMinutes, tag: "\(tag).minutes")
            }
        }
    }
}

private struct CrewDayPackageTrip: View {
    let page: CrewDayPackagesDTO
    @Binding var other: CrewDayPriceInput

    var body: some View {
        if let help = page.other {
            CrewDayHeading(text: help.label)
            CrewDayWords(text: help.text, isQuiet: true)
        }
        CrewDayPackageMinutes(label: "Minutes to the next stop", value: $other.between, tag: "crewDay.editor.package.between")
        ForEach(page.can) { ask in
            CrewDayChoice(title: ask.ask, isBox: true, isOn: other.can?[ask.key] == true) {
                var answers = other.can ?? [:]
                answers[ask.key] = answers[ask.key] != true
                other.can = answers
            }
            .accessibilityIdentifier("crewDay.editor.package.can.\(ask.key)")
        }
        if let ask = page.coveredAsk {
            CrewDayChoice(title: ask, isBox: true, isOn: other.covered == true) { other.covered = other.covered != true }
                .accessibilityIdentifier("crewDay.editor.package.covered")
        }
    }
}

struct CrewDayPackageMinutes: View {
    let label: String
    @Binding var value: Int?
    let tag: String

    var body: some View {
        let text = Binding(get: { value.map(String.init) ?? "" }, set: { value = Int($0.filter(\.isNumber).prefix(3)) })
        CrewDayTextBox(label: label, text: text, limit: 3, keyboard: .numberPad, identifier: tag)
    }
}
