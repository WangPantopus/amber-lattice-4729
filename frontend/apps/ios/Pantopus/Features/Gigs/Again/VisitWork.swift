//
//  VisitWork.swift
//  Pantopus
//
//  What goes along with a private request beside its words: the finished task's own list, and the other answers of that task.
//  Both people read it before anybody says yes. The website and Android say the same.
//

import SwiftUI

/// The finished task's own list. Nothing where there is none.
struct VisitItems<Below: View>: View {
    let items: [GigItemDTO]?
    @ViewBuilder let below: Below

    var body: some View {
        let lines = (items ?? []).compactMap(VisitItemWords.line)
        if !lines.isEmpty {
            DealOverline(text: "Items")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(lines.enumerated()), id: \.offset) { at, line in
                    if at > 0 { PlaceRowDivider() }
                    DealRow(label: line, value: "", identifier: "visit.item")
                }
            }
            below
        }
    }
}

/// "Good to know", as on the task's own page. The list stands above it already, and what the picked helper alone may read has no
/// place here.
struct VisitAnswers: View {
    let answers: [GigAnswerDTO]?

    private var rows: [ContentDetailFacts.Row] {
        (answers ?? [])
            .filter { $0.key != "items" && $0.helperOnly != true }
            .map { ContentDetailFacts.Row(id: $0.key, label: $0.label, value: $0.value, isLocked: false) }
    }

    var body: some View {
        if !rows.isEmpty {
            DealOverline(text: "Good to know")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                GigFactsList(facts: ContentDetailFacts(title: "Good to know", rows: rows, note: nil))
                    .padding(.vertical, Spacing.s3)
            }
        }
    }
}

enum VisitItemWords {
    /// "Milk (2 cartons, up to $8, from Safeway)". One without a name says the rest: "Up to $8, from Safeway". Nil: there is
    /// nothing in it.
    static func line(_ item: GigItemDTO) -> String? {
        let name = trimmed(item.name)
        let budget = trimmed(item.budgetCap)
        let store = trimmed(item.preferredStore)
        let more = [trimmed(item.notes), budget.isEmpty ? "" : most(budget), store.isEmpty ? "" : "from \(store)"]
            .filter { !$0.isEmpty }
            .joined(separator: ", ")
        if name.isEmpty { return more.isEmpty ? nil : more.prefix(1).uppercased() + more.dropFirst() }
        return more.isEmpty ? name : "\(name) (\(more))"
    }

    /// "up to $1,200"; what is no plain sum is said as it was typed.
    private static func most(_ budget: String) -> String {
        let sum = (budget.hasPrefix("$") ? trimmed(String(budget.dropFirst())) : budget)
            .replacingOccurrences(of: ",(?=[0-9]{3}([^0-9]|$))", with: "", options: .regularExpression)
        guard sum.range(of: "^[0-9]+(\\.[0-9]+)?$", options: .regularExpression) != nil,
              let dollars = Double(sum), dollars < 1_000_000_000 else { return "budget: \(budget)" }
        return "up to \(DealMoney.text(cents: Int((dollars * 100).rounded())))"
    }

    private static func trimmed(_ text: String?) -> String {
        (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
