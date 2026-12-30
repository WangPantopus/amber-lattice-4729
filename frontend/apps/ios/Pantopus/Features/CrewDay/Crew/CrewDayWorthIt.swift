//
//  CrewDayWorthIt.swift
//  Pantopus
//
//  For the crew alone, under its prices: what an hour leaves it by itself and on this trip, before and after the discount. The
//  server works it out while the form is filled in and keeps nothing. What nobody said is named, and nothing has to be said.
//

import SwiftUI

struct CrewDayWorthIt: View {
    @Bindable var model: CrewDayFormModel
    @State private var worth: CrewDayWorthItDTO?
    @State private var problem: String?

    var body: some View {
        let asked = model.worthAsked
        // What it stands on goes on being read while there is nothing to show.
        VStack(spacing: Spacing.s0) {
            if asked != nil, worth != nil || problem != nil { panel }
        }
        .task(id: asked) { await read(asked) }
    }

    private func read(_ asked: CrewDayWorthItBody?) async {
        guard let asked else { return }
        try? await Task.sleep(for: .milliseconds(700))
        guard !Task.isCancelled else { return }
        do {
            let answer: CrewDayWorthItDTO = try await APIClient.shared.request(
                CrewDayCrewEndpoints.worth(businessId: model.businessId, asked)
            )
            guard !Task.isCancelled else { return }
            worth = answer
            problem = nil
        } catch {
            guard !Task.isCancelled else { return }
            switch error as? APIError {
            // A server without it yet, or somebody who may not see money: nothing is shown.
            case .forbidden, .notFound, .clientError, .unauthorized:
                worth = nil
                problem = nil
            default: problem = CrewDayErrors.message(error)
            }
        }
    }

    private var panel: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                CrewDayHeading(text: "Is this discount worth it?")
                if let worth {
                    CrewDayWords(text: "\(worth.homesText) \(worth.text)")
                    if let problem { CrewDayWords(text: "\(problem) What you see may be old.") }
                } else if let problem {
                    CrewDayWords(text: problem)
                }
            }
            if let worth {
                ForEach(Array(worth.prices.enumerated()), id: \.offset) { _, price in self.price(price) }
                minutes
                if !worth.missing.isEmpty { lines("What we don't know", worth.missing) }
                if !worth.counted.isEmpty {
                    DisclosureGroup {
                        lines(nil, worth.counted).padding(.top, Spacing.s1)
                    } label: {
                        Text("What it goes by").scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                    }
                    .tint(Theme.Color.appTextSecondary)
                }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.form.worthIt")
    }

    private func price(_ price: CrewDayWorthItDTO.Price) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayBeside {
                Text(price.label)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                CrewDayChip(text: price.verdict.title, tone: tone(price.verdict.key))
            }
            CrewDayRows(rows: price.ways.map { way in
                .init(
                    label: name(way),
                    value: way.hourCents.map { "\(CrewDayMoney.text($0)) an hour" } ?? "Hour not known",
                    under: "\(CrewDayMoney.text(way.homeCents)) for a home"
                )
            })
            CrewDayWords(text: price.verdict.text)
            if !price.change.isEmpty {
                CrewDayLabelled(label: "What would change that:", text: price.change.joined(separator: ". Or: ") + ".")
            }
        }
    }

    private func tone(_ verdict: String) -> String {
        switch verdict {
        case "better": "good"
        case "worse": "warn"
        default: "neutral"
        }
    }

    private func name(_ way: CrewDayWorthItDTO.Way) -> String {
        switch way.key {
        case "by_itself": "By itself"
        case "route_before": "On this trip, catalog price"
        case "route_after": "On this trip, your price"
        default: way.text
        }
    }

    private var minutes: some View {
        FittingColumns(minimum: 130, most: 2, spacing: Spacing.s3) {
            box("Driving, minutes", "There and back.", $model.draft.drive, "crewDay.form.drive")
            box("Set-up, minutes", "Once a trip.", $model.draft.setup, "crewDay.form.setup")
        }
    }

    private func box(_ label: String, _ hint: String, _ text: Binding<String>, _ identifier: String) -> some View {
        CrewDayTextBox(
            label: label,
            text: text,
            placeholder: "Optional",
            hint: hint,
            limit: 3,
            keyboard: .numberPad,
            identifier: identifier
        )
        .onChange(of: text.wrappedValue) { _, now in
            let digits = now.filter { ("0"..."9").contains($0) }
            if digits != now { text.wrappedValue = digits }
        }
    }

    private func lines(_ title: String?, _ lines: [String]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let title { Text(title).scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText) }
            ForEach(lines, id: \.self) { CrewDayWords(text: $0) }
        }
    }
}
