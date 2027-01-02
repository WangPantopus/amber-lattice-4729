//
//  CrewDayHomeDetails.swift
//  Pantopus
//
//  Only what the crew needs for a price: which home, what fits it, and anything worth saying. The total shows as soon as
//  it is known. What is still missing is said when the button is pressed, never by a button that can't be.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class CrewDayHomeDetailsModel {
    struct Home: Identifiable, Hashable {
        let id: String
        let line: String
        /// "Camas, WA": two homes on streets of one name are told apart.
        let place: String?

        /// The person's own homes that have an address.
        static func mine() async throws -> [Home] {
            try await HomesStoreReads.myHomes().value.homes.compactMap { mine in
                guard let line = mine.home.address, !line.isEmpty else { return nil }
                let place = [mine.home.city, mine.home.state].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
                return Home(id: mine.id, line: line, place: place.isEmpty ? nil : place)
            }
        }
    }

    static let pick = "Pick your address from the list so we can check the street."

    let code: String
    let options: [CrewDayOptionDTO]
    let dayId: String
    let usesPackages: Bool
    private(set) var packages: CrewDayPackageQuestions?
    private(set) var answers = CrewDayFit()
    private(set) var loadingQuestions = false
    private(set) var questionProblem: String?
    let addOns: [CrewDayOptionDTO]
    private(set) var homes: [Home] = []
    /// One of the person's own homes; nil for an address they type.
    var homeId: String? {
        didSet { if homeId != oldValue { changeHome() } }
    }

    var typed = ""
    var unit = "" {
        didSet { if usesPackages, unit != oldValue { changeHome() } }
    }

    private(set) var address: CrewDayAddressBody?
    /// The address the visit already has, left as it is: it isn't sent again.
    private(set) var isKept = false
    var optionId = "" {
        didSet { if optionId != oldValue { ask() } }
    }

    var addOnIds: [String] = [] {
        didSet { if addOnIds != oldValue { ask() } }
    }

    var note = ""
    /// The crew may see the house number while it works out a price. It starts off, and is the household's to change.
    var sharesAddress = false
    private(set) var answer: CrewDayPriceDTO?
    private(set) var problem: String?
    private(set) var isAsking = false
    /// The button was pressed with something missing: the fields point at it.
    private(set) var pressed = false
    private var asking: Task<Void, Never>?

    /// `today`: only what can join right away. Nobody can come and look first.
    init(
        offer: CrewDayOfferDTO,
        visit: CrewDayVisitDTO? = nil,
        today: CrewDayTodayDTO? = nil,
        packages: CrewDayPackageQuestions? = nil
    ) {
        dayId = offer.id
        self.packages = packages
        usesPackages = packages != nil || visit?.package != nil || offer.priceOptions.contains { $0.package != nil }
        code = offer.code
        options = today.map { now in offer.priceOptions.filter { now.optionIds.contains($0.id) } } ?? offer.priceOptions
        addOns = today == nil ? offer.addOns : offer.addOns.filter { !$0.needsLook }
        if let visit {
            answers = visit.package?.fit ?? CrewDayFit()
            optionId = visit.request?.optionId ?? ""
            addOnIds = visit.request?.addOnIds ?? []
            note = visit.request?.note ?? ""
            sharesAddress = visit.addressShared
            if let kept = visit.address {
                typed = kept.line
                isKept = true
                address = CrewDayAddressBody(
                    line: kept.line,
                    unit: nil,
                    city: kept.city,
                    state: kept.state,
                    zip: kept.zip,
                    latitude: kept.latitude,
                    longitude: kept.longitude
                )
            }
        }
        if !usesPackages, options.count == 1, optionId.isEmpty { optionId = options[0].id }
    }

    /// The crew works out this price itself, so the house number could help it.
    var isPricedByCrew: Bool {
        selectedOption?.needsLook == true || addOns.contains { addOnIds.contains($0.id) && $0.needsLook }
    }

    var selectedOption: CrewDayOptionDTO? {
        if !usesPackages { return options.first { $0.id == optionId } }
        guard let fit = answer?.fit, ["standard", "extended", "estimate"].contains(fit.outcome),
              let package = fit.package, let id = fit.optionId, !id.isEmpty else { return nil }
        return options.first { $0.id == id && $0.package == package }
    }

    /// A different address starts with its own answers and sharing choice. A typed address has no saved answers.
    private func changeHome() {
        sharesAddress = false
        answers = packages?.said.first { $0.homeId == homeId }?.answers ?? CrewDayFit()
        ask()
    }

    func say(_ value: CrewDayAnswer?, to key: String) {
        answers.say(value, to: key)
        ask()
    }

    /// The private visit includes its replies. Its current questions come from the same day's invitation.
    func readQuestions() async {
        guard usesPackages, packages == nil, !loadingQuestions else { return }
        loadingQuestions = true
        questionProblem = nil
        defer { loadingQuestions = false }
        do {
            let day: CrewDayInvitationDTO = try await APIClient.shared.request(CrewDayEndpoints.invitation(code: code))
            guard day.offer.id == dayId, let questions = day.packages, !questions.questions.isEmpty else {
                questionProblem = "The packages changed. Close this and refresh the visit."
                return
            }
            packages = questions
            if !isKept, answers.said.isEmpty { changeHome() } else { ask() }
        } catch {
            questionProblem = CrewDayErrors.message(error)
        }
    }

    var isPicked: Bool {
        address != nil
    }

    /// The person's own homes, the first one picked for them: most ask for the home they live in.
    func readHomes() async {
        await readQuestions()
        guard homes.isEmpty, !isKept else { return ask() }
        homes = await (try? Home.mine()) ?? []
        if address == nil, typed.isEmpty, let first = homes.first { homeId = first.id }
        ask()
    }

    func picked(_ found: NormalizedAddress) {
        isKept = false
        address = CrewDayAddressBody(
            line: found.address ?? typed,
            unit: nil,
            city: found.city,
            state: found.state,
            zip: found.zipcode,
            latitude: found.latitude,
            longitude: found.longitude
        )
        changeHome()
    }

    func edited() {
        guard address != nil || isKept else { return }
        address = nil
        isKept = false
        changeHome()
    }

    func toggle(_ addOn: CrewDayOptionDTO) {
        if addOnIds.contains(addOn.id) { addOnIds.removeAll { $0 == addOn.id } } else { addOnIds.append(addOn.id) }
    }

    /// The button was pressed: answers whether everything is there, and from now on says what isn't.
    func press() -> Bool {
        pressed = true
        // A check that failed (no connection, say) is made again.
        if problem != nil { ask() }
        return missing == nil
    }

    /// What is still missing before it can be sent; nil once nothing is.
    private var missing: String? {
        if homeId == nil, address == nil { return typed.isEmpty ? "Enter your address, then pick it from the list." : Self.pick }
        if let answer, !answer.inArea { return answer.message ?? "This address is outside the route." }
        if isAsking { return "One moment. We're checking your price." }
        if let problem { return problem }
        if usesPackages { return packageProblem }
        return optionId.isEmpty ? "Pick what fits your home." : nil
    }

    private var packageProblem: String? {
        if let questionProblem { return questionProblem }
        if answer?.fit?.outcome == "no" { return answer?.fit?.text ?? "This crew can't do this work here." }
        guard let questions = packages?.questions, !questions.isEmpty,
              questions.allSatisfy({ answers.said.keys.contains($0.key) }) else {
            return "Answer the questions about your home. “Not sure” is fine."
        }
        guard let fit = answer?.fit, fit.missing.isEmpty, let option = selectedOption,
              option.needsLook || isPricedByCrew || answer?.priceCents != nil else {
            return "Check your answers again. We couldn't verify this package for your home."
        }
        return nil
    }

    /// The price for what is picked, once it is known.
    var priced: CrewDayPriceDTO? {
        guard let answer, answer.inArea, selectedOption != nil, !usesPackages || packageProblem == nil else { return nil }
        return answer
    }

    /// `missing`, once the button was pressed; it goes as soon as it is put right.
    var asksFor: String? {
        pressed ? missing : nil
    }

    var body: CrewDayDetailsBody {
        var body = CrewDayDetailsBody(optionId: usesPackages ? nil : optionId, answers: usesPackages ? answers : nil, addOnIds: addOnIds)
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !words.isEmpty { body.note = words }
        // Said either way: left out, the server keeps what was chosen before.
        if isPricedByCrew || usesPackages { body.shareAddress = isPricedByCrew && sharesAddress }
        if isKept { return body }
        if let homeId {
            body.homeId = homeId
        } else if let address {
            let door = unit.trimmingCharacters(in: .whitespaces)
            body.address = CrewDayAddressBody(
                line: address.line,
                unit: door.isEmpty ? nil : door,
                city: address.city,
                state: address.state,
                zip: address.zip,
                latitude: address.latitude,
                longitude: address.longitude
            )
        }
        return body
    }

    /// The price for what is picked. The first option stands in while none is, so an address outside the area is said at
    /// once.
    private func ask() {
        asking?.cancel()
        problem = nil
        // An answer about a package was for the answers before. The crew's own prices stay until the new one is there.
        if usesPackages { answer = nil }
        let option = optionId.isEmpty ? options.first?.id ?? "" : optionId
        guard usesPackages ? packages != nil : !option.isEmpty, homeId != nil || address?.latitude != nil else {
            answer = nil
            isAsking = false
            return
        }
        let body = CrewDayPriceBody(
            homeId: homeId,
            latitude: homeId == nil ? address?.latitude : nil,
            longitude: homeId == nil ? address?.longitude : nil,
            addressLine: homeId == nil ? address?.line : nil,
            optionId: usesPackages ? nil : option,
            answers: usesPackages ? answers : nil,
            addOnIds: addOnIds
        )
        isAsking = true
        asking = Task {
            do {
                let price: CrewDayPriceDTO = try await APIClient.shared.request(CrewDayEndpoints.price(code: code, body))
                guard !Task.isCancelled else { return }
                answer = price
            } catch {
                guard !Task.isCancelled else { return }
                answer = nil
                problem = CrewDayErrors.message(error)
            }
            isAsking = false
        }
    }
}

struct CrewDayHomeDetails: View {
    @Bindable var model: CrewDayHomeDetailsModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            if !model.homes.isEmpty { ownHomes }
            if model.homeId == nil { address }
            if let answer = model.answer, !answer.inArea {
                CrewDayStateCard(tone: "warn", title: "Outside this route", words: answer.message)
                    .accessibilityIdentifier("crewDay.outside")
            }
            CrewDayProblemNote(text: model.problem)
            if model.usesPackages { CrewDayHomeQuestions(model: model) } else { ownPrices }
            if model.selectedOption?.open == false { CrewDayWords(text: "Full for now. You can join the waitlist.", isQuiet: true) }
            if !model.addOns.isEmpty { extras }
            if model.isPricedByCrew {
                CrewDayChoice(
                    title: "Share my address for this price",
                    detail: "Optional. The crew sees your house number until you reserve or close the request.",
                    isBox: true,
                    isOn: model.sharesAddress
                ) { model.sharesAddress.toggle() }
                    .accessibilityIdentifier("crewDay.shareAddress")
            }
            CrewDayTextBox(
                label: "Note for the crew (optional)",
                text: $model.note,
                hint: "Save gate codes for after you book.",
                lines: 2...6,
                identifier: "crewDay.note"
            )
            if let answer = model.priced { price(answer) }
        }
        .task { await model.readHomes() }
    }

    private var ownPrices: some View {
        CrewDayField(
            label: "What fits your home?",
            problem: model.pressed && model.optionId.isEmpty ? "Pick what fits your home." : nil,
            isGroup: true
        ) {
            VStack(spacing: Spacing.s2) {
                ForEach(model.options) { option in
                    CrewDayChoice(
                        title: option.label,
                        detail: option.needsLook ? "The crew sends you a private price" : option.estimate { CrewDayEstimate.text($0) },
                        aside: option.addsTax ? nil : option.priceCents.map(CrewDayMoney.text) ?? "Quote",
                        isOn: model.optionId == option.id
                    ) { model.optionId = option.id }
                        .accessibilityIdentifier("crewDay.option.\(option.id)")
                }
            }
        }
    }

    private var ownHomes: some View {
        CrewDayField(label: "Which home?", isGroup: true) {
            VStack(spacing: Spacing.s2) {
                ForEach(model.homes) { home in
                    CrewDayChoice(title: home.line, detail: home.place, isOn: model.homeId == home.id) { model.homeId = home.id }
                }
                CrewDayChoice(title: "Another address", isOn: model.homeId == nil) { model.homeId = nil }
                    .accessibilityIdentifier("crewDay.home.another")
            }
        }
    }

    private var address: some View {
        FittingColumns(minimum: 220, most: 2, spacing: Spacing.s4) {
            CrewDayAddressField(
                label: "Your address",
                hint: "Private. The crew sees it only close to your visit, or sooner if you share it for a price.",
                unpicked: CrewDayHomeDetailsModel.pick,
                isMissing: model.pressed && !model.isPicked,
                typed: $model.typed,
                isPicked: model.isPicked,
                identifier: "crewDay.address",
                onPick: model.picked,
                onEdit: model.edited
            )
            if !model.isKept {
                CrewDayTextBox(label: "Unit", text: $model.unit, placeholder: "If any", limit: 20, identifier: "crewDay.unit")
            }
        }
    }

    private var extras: some View {
        CrewDayField(label: "Anything else?", isGroup: true) {
            VStack(spacing: Spacing.s2) {
                ForEach(model.addOns) { extra in
                    CrewDayChoice(
                        title: extra.label,
                        detail: extra.estimate { CrewDayEstimate.more($0, addsTax: true) },
                        aside: extra.addsTax ? nil : extra.priceCents.map { "+\(CrewDayMoney.text($0))" } ?? "Quote",
                        isBox: true,
                        isOn: model.addOnIds.contains(extra.id)
                    ) { model.toggle(extra) }
                }
            }
        }
    }

    private func price(_ answer: CrewDayPriceDTO) -> some View {
        CrewDayPanel(title: "Your price", identifier: "crewDay.total") {
            if let total = answer.priceCents, answer.addsTax {
                CrewDayEstimateText(cents: total)
                CrewDayWords(text: CrewDayEstimate.under, isQuiet: true)
            } else if let total = answer.priceCents {
                let picked = [model.selectedOption].compactMap { $0 } + model.addOns.filter { model.addOnIds.contains($0.id) }
                CrewDayRows(rows: CrewDayPriceRows.rows(
                    lines: picked.map { ($0.label, $0.priceCents) },
                    total: total,
                    tax: answer.taxCents
                ))
            } else {
                CrewDayWords(text: answer.message ?? answer.fit?.text ?? "")
                ForEach(answer.fit?.reasons ?? [], id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
            }
        }
    }
}

/// The total beside the button that takes it, at the foot of the sheet while the questions scroll.
struct CrewDayPriceDock: View {
    let model: CrewDayHomeDetailsModel
    let title: String
    /// What the server said of the last try.
    let problem: String?
    let isSending: Bool
    let identifier: String
    let send: @MainActor () async -> Void

    var body: some View {
        CrewDayProblemNote(text: problem ?? model.asksFor)
        CrewDayBeside(spacing: Spacing.s4, alignment: .center) {
            if let total = model.priced?.priceCents, model.priced?.addsTax == true {
                CrewDayEstimateText(cents: total, size: 15.5)
            } else if let total = model.priced?.priceCents {
                VStack(alignment: .leading, spacing: 0) {
                    Text(CrewDayMoney.text(total))
                        .scaledFont(20, weight: .bold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                        .wholePrice()
                    if model.priced?.taxCents ?? 0 > 0 {
                        Text("including tax").scaledFont(12.5).foregroundStyle(Theme.Color.appTextSecondary).fixedSize()
                    }
                }
                .accessibilityElement(children: .combine)
            }
            PrimaryButton(title: title, isLoading: isSending) { if model.press() { await send() } }
                .accessibilityIdentifier(identifier)
        }
        Text("No card needed yet. This doesn't reserve a spot.")
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
    }
}
