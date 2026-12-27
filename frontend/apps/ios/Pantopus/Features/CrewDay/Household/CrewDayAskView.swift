//
//  CrewDayAskView.swift
//  Pantopus
//
//  "Ask for a day": of one crew (from its page), or of any. Nobody else hears who asked.
//

import SwiftUI

@Observable
@MainActor
final class CrewDayAskModel {
    static let services: [(key: String, label: String)] = [
        ("gutter_cleaning", "Gutter cleaning"), ("leaf_cleanup", "Leaf cleanup"), ("roof_moss", "Roof moss"),
        ("window_washing", "Window washing"), ("pressure_washing", "Pressure washing"), ("holiday_lights", "Holiday lights"),
        ("other", "Something else")
    ]

    struct Month: Identifiable, Hashable {
        let id: String
        let label: String
    }

    let businessId: String?
    private(set) var homes = CrewDayPhase<[CrewDayHomeDetailsModel.Home]>.loading
    var homeId = ""
    var service = "gutter_cleaning"
    var months: Set<String> = []
    var note = ""
    private(set) var isSending = false
    var problem: String?

    init(businessId: String?) {
        self.businessId = businessId
    }

    /// This month and the five after it, on the phone's calendar.
    let choices: [Month] = {
        let calendar = Calendar(identifier: .gregorian)
        let start = calendar.dateInterval(of: .month, for: Date())?.start ?? Date()
        return (0..<6).compactMap { calendar.date(byAdding: .month, value: $0, to: start) }.map { date in
            let parts = calendar.dateComponents([.year, .month], from: date)
            return Month(
                id: String(format: "%04d-%02d", parts.year ?? 0, parts.month ?? 0),
                label: date.formatted(.dateTime.month(.wide))
            )
        }
    }()

    /// "Something else" says nothing by itself: the right crews hear by these words.
    var mustSay: Bool {
        service == "other"
    }

    func load() async {
        do {
            let mine = try await HomesStoreReads.myHomes().value.homes
            let found = mine.compactMap { mine in
                mine.home.address.flatMap { $0.isEmpty ? nil : CrewDayHomeDetailsModel.Home(id: mine.id, line: $0) }
            }
            homes = .loaded(found)
            if homeId.isEmpty { homeId = found.first?.id ?? "" }
        } catch {
            if homes.value == nil { homes = .failed(CrewDayErrors.message(error)) }
        }
    }

    func send() async -> Bool {
        guard !isSending, !homeId.isEmpty else { return false }
        isSending = true
        problem = nil
        defer { isSending = false }
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            _ = try await APIClient.shared.request(CrewDayEndpoints.ask(CrewDayAskBody(
                service: service,
                businessId: businessId,
                homeId: homeId,
                months: months.isEmpty ? ["any"] : months.sorted(),
                note: words.isEmpty ? nil : words
            )), as: CrewDayMadeDTO.self)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            problem = CrewDayErrors.message(error)
            return false
        }
    }
}

struct CrewDayAskView: View {
    @State private var model: CrewDayAskModel
    private let crewName: String?
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(businessId: String?, crewName: String?, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayAskModel(businessId: businessId))
        self.crewName = crewName
        self.onBack = onBack
        self.open = open
    }

    private static let anyCrewWords =
        " Local crews that do this work hear about your street, and the first to open a day answers you."

    private var who: String {
        model.businessId == nil ? "a local crew" : crewName ?? "this crew"
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Ask for a day", onBack: onBack, action: nil, scalesType: true)
            if let homes = model.homes.value {
                CrewDayColumns {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        Text("Ask \(who) for a day")
                            .scaledFont(24, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        CrewDayWords(
                            text: "One crew does several homes on one trip. If they say yes, you get an invitation to share. You "
                                + "don't chase replies or collect money, and nothing is booked until you accept a price."
                                + (model.businessId == nil ? Self.anyCrewWords : ""),
                            isQuiet: true
                        )
                    }
                    .crewDaySection(.leading, 0)
                    if homes.isEmpty { noHome.crewDaySection(.leading, 1) } else { form(homes) }
                }
            } else {
                CrewDayPhaseNote(phase: model.homes, gone: "Nothing here") { await model.load() }
            }
        }
        .task { await model.load() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.askForDay")
    }

    private var noHome: some View {
        CrewDayPanel {
            CrewDayWords(text: "Add your home first, so the crew knows which street.")
            PrimaryButton(title: "Add my home") { open(.addHome) }
        }
    }

    @ViewBuilder
    private func form(_ homes: [CrewDayHomeDetailsModel.Home]) -> some View {
        CrewDayField(label: "What kind of work?", isGroup: true) {
            FittingColumns(minimum: 170, spacing: Spacing.s2) {
                ForEach(CrewDayAskModel.services, id: \.key) { service in
                    CrewDayChoice(title: service.label, isOn: model.service == service.key) { model.service = service.key }
                }
            }
        }
        .crewDaySection(.leading, 1)
        VStack(alignment: .leading, spacing: Spacing.s5) {
            if homes.count > 1 {
                CrewDayField(label: "Which street?", isGroup: true) {
                    VStack(spacing: Spacing.s2) {
                        ForEach(homes) { home in
                            CrewDayChoice(title: home.line, isOn: model.homeId == home.id) { model.homeId = home.id }
                        }
                    }
                }
            }
            CrewDayField(label: "When?", hint: "Leave empty for any time.", isGroup: true) {
                CrewDayPills(choices: model.choices.map { ($0.id, $0.label) }, isOn: { model.months.contains($0) }, pick: { month in
                    if model.months.contains(month) { model.months.remove(month) } else { model.months.insert(month) }
                })
            }
            CrewDayTextBox(
                label: model.mustSay ? "What work do you need?" : "Anything they should know? (optional)",
                text: $model.note,
                hint: "They see your street and this note, not your name or house.",
                lines: 2...6,
                identifier: "crewDay.askForDay.note"
            )
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(title: "Ask for a day", isLoading: model.isSending) {
                if await model.send() { open(.replacing(.mine)) }
            }
            .accessibilityIdentifier("crewDay.askForDay.send")
        }
        .crewDaySection(.trailing, 2)
    }
}

/// A few short choices in rows of pills.
struct CrewDayPills<Value: Hashable>: View {
    let choices: [(value: Value, words: String)]
    let isOn: (Value) -> Bool
    let pick: @MainActor (Value) -> Void
    @Environment(\.mainButtonKind) private var kind
    /// Grows with the text, so a word never breaks inside its pill.
    @ScaledMetric(relativeTo: .body) private var least: CGFloat = 104

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: least), spacing: Spacing.s2)], alignment: .leading, spacing: Spacing.s2) {
            ForEach(choices, id: \.value) { choice in
                let on = isOn(choice.value)
                Button { pick(choice.value) } label: {
                    Text(choice.words)
                        .scaledFont(14.5, weight: .semibold)
                        .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, Spacing.s2)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(
                            on ? (kind == .business ? Theme.Color.businessSolid : Theme.Color.primarySolid) : Theme.Color.appSurface,
                            in: RoundedRectangle(cornerRadius: 22, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 22, style: .continuous)
                                .stroke(on ? .clear : Theme.Color.appBorderStrong, lineWidth: 1)
                        )
                        .contentShape(Rectangle())
                        .pointerLift(cornerRadius: 22)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}
