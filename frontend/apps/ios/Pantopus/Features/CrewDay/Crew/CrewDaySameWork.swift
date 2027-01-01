//
//  CrewDaySameWork.swift
//  Pantopus
//
//  What the crew says once for each price before homes read a saving: that its catalog service is the same work, and whether
//  sales tax is in that price. It can be left open: the day is as good without a saving. Nothing is chosen for the crew.
//

import SwiftUI

struct CrewDaySameWork: View {
    let item: CrewDayListDTO.UsualPrice
    @Binding var price: CrewDayPriceInput
    /// The crew said that this work isn't taxed: then there is nothing to ask about tax.
    let isNotTaxed: Bool

    /// What the server knows of this very price.
    private var stood: CrewDayUsualDTO? {
        price.savedId != nil && price.usual?.itemId == item.id ? price.usual : nil
    }

    private var isSame: Bool {
        switch price.sameWork {
        case .unsaid: stood?.stands ?? false
        case .takenBack: false
        // Said of a catalog price that isn't this one any more: nobody said it of this one.
        case let .said(cents, _): cents == item.priceCents
        }
    }

    private var tax: String? {
        if isNotTaxed { return "none" }
        let answer: String? = switch price.sameWork {
        case .unsaid: stood?.tax
        case .takenBack: nil
        case let .said(_, tax): tax
        }
        return answer == "none" ? nil : answer
    }

    private var amount: String {
        CrewDayMoney.text(item.priceCents)
    }

    private var line: String {
        if !isSame {
            if let stood, !["shown", "confirm"].contains(stood.state) { return stood.text }
            return "You can leave this open. Homes then see your price without a saving."
        }
        guard let tax else { return "Say this, or untick the box above." }
        if tax == "added", stood?.state != "shown" {
            return "Homes can't compare yet, because tax is added to your catalog price. We show it once tax is looked up for each home."
        }
        return "If a price or the work changes, we ask you again."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayChoice(
                title: "This is the same work as \(item.name), \(amount)",
                detail: "The same kind of home, the same tasks, nothing left out.",
                isBox: true,
                isOn: isSame
            ) { if isSame { price.sameWork = .takenBack } else { say(isNotTaxed ? "none" : nil) } }
                .accessibilityIdentifier("crewDay.price.sameWork")
            if isSame, !isNotTaxed {
                CrewDayField(label: "Is sales tax in the \(amount)?", isGroup: true) {
                    VStack(spacing: Spacing.s2) {
                        CrewDayChoice(title: "Yes, it's in it", detail: "A home pays \(amount).", isOn: tax == "inside") { say("inside") }
                            .accessibilityIdentifier("crewDay.price.taxInside")
                        CrewDayChoice(title: "No, it's added", detail: "A home pays \(amount) and tax.", isOn: tax == "added") {
                            say("added")
                        }
                        .accessibilityIdentifier("crewDay.price.taxAdded")
                    }
                }
            }
            CrewDayWords(text: line, isQuiet: true)
        }
    }

    private func say(_ tax: String?) {
        price.sameWork = .said(priceCents: item.priceCents, tax: tax)
    }
}

/// On the day's own page: which prices wait for the crew's word, or lost it. Nothing where every saving stands or none was wanted.
struct CrewDaySavingsWaiting: View {
    let prices: [CrewDayOptionDTO]

    var body: some View {
        ForEach(prices.filter { $0.usual.map { $0.state != "shown" && !$0.text.isEmpty } ?? false }) { price in
            CrewDayLabelled(label: "\(price.label):", text: price.usual?.text ?? "")
        }
    }
}
