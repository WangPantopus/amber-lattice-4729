//
//  PlanFindDateForm.swift
//  Pantopus
//
//  Plans for the holidays, find a date on the host form (08-extras section 2, board 26): "Let guests pick the date"
//  under "Add to this plan". On, the form's "When" card gives way to two to five times the host offers, each with
//  "Remove", and "Add a time" (up to 5). Everyone invited ticks the ones that work; the host picks one later. Off
//  (`plans_find_date`, a playdate, or a plan that repeats): the row isn't drawn and the plan has one time as today.
//

import SwiftUI

/// One offered time, as the host set it.
struct PlanDateOptionDraft: Identifiable, Equatable {
    let id = UUID()
    var start: Date
    var end: Date

    /// The most times a host offers.
    static let most = 5
    static let tooFew = "Add at least two times for guests to pick from, or switch off \u{201C}Let guests pick the date\u{201D}."
}

/// Board 26's card: the switch, the times with "Remove", and "Add a time" with "Up to 5".
struct PlanFindDateFormCard: View {
    @Bindable var model: PlanComposerModel

    var body: some View {
        PlanFormCard {
            PlanExtraSwitchRow(
                icon: .calendarCheck,
                title: "Let guests pick the date",
                subtitle: "They tick what works; you choose",
                isOn: Binding(get: { model.privacy.dateOptions != nil }, set: { on in
                    // The time already on the form is the first one offered.
                    let first = PlanDateOptionDraft(start: model.start, end: model.end)
                    model.privacy.dateOptions = on ? (model.privacy.dateOptions ?? [first]) : nil
                })
            )
            .accessibilityIdentifier("planFindDate")
            if model.privacy.dateOptions != nil {
                Divider().overlay(Theme.Color.appBorder)
                PlanOfferedTimesRows(
                    options: Binding(get: { model.privacy.dateOptions ?? [] }, set: { model.privacy.dateOptions = $0 }),
                    daysAhead: model.daysAhead,
                    fallback: PlanDateOptionDraft(start: model.start, end: model.end)
                )
            }
        }
    }
}

/// The offered times, each with "Remove", and "Add a time" with "Up to 5": the host form's (board 26) and, while a
/// plan is picking, the Change screen's (08-extras section 2), where at least two stay.
struct PlanOfferedTimesRows: View {
    @Binding var options: [PlanDateOptionDraft]
    let daysAhead: Int
    /// Where "Add a time" starts when no time is offered yet.
    let fallback: PlanDateOptionDraft
    /// "Remove" is off at this many (the Change screen keeps two; the host form says why it can't post instead).
    var keepsAtLeast = 0
    @State private var adding = false

    var body: some View {
        VStack(spacing: 0) {
            ForEach(options) { option in
                HStack(spacing: Spacing.s3) {
                    Text(PlanFormat.when(start: option.start, end: option.end))
                        .planFont(.body)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button("Remove") { options.removeAll { $0.id == option.id } }
                        .planButton(.text, size: .small)
                        .fixedSize()
                        .disabled(options.count <= keepsAtLeast)
                        .accessibilityLabel("Remove \(PlanFormat.when(start: option.start, end: option.end))")
                        .accessibilityIdentifier("planFindDateRemove")
                }
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: 52)
                Divider().overlay(Theme.Color.appBorder)
            }
            HStack(spacing: Spacing.s3) {
                Button { adding = true } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.plus, size: 18, color: Theme.Color.primary600)
                        Text("Add a time").planFont(.bodyStrong).foregroundStyle(Theme.Color.primary600)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                    .planRowInCard()
                }
                .buttonStyle(.plain)
                .disabled(options.count >= PlanDateOptionDraft.most)
                .opacity(options.count >= PlanDateOptionDraft.most ? 0.5 : 1)
                .accessibilityIdentifier("planFindDateAdd")
                Text("Up to 5").planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
            }
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 52)
        }
        .sheet(isPresented: $adding) {
            PlanAddTimeSheet(daysAhead: daysAhead, last: options.last ?? fallback) { option in
                options.append(option)
                adding = false
            }
        }
    }
}

/// "Add a time": when it starts and ends, within a private plan's limits (up to 60 days ahead, 15 minutes to
/// 8 hours long).
private struct PlanAddTimeSheet: View {
    let daysAhead: Int
    let onAdd: (PlanDateOptionDraft) -> Void

    @State private var start: Date
    @State private var end: Date
    /// The time the sheet opened on.
    @State private var opened: [Date]
    @Environment(\.dismiss) private var dismiss

    init(daysAhead: Int, last: PlanDateOptionDraft, onAdd: @escaping (PlanDateOptionDraft) -> Void) {
        self.daysAhead = daysAhead
        self.onAdd = onAdd
        // The day after the last time offered, as long as it.
        let next = [last.start.addingTimeInterval(86400), last.end.addingTimeInterval(86400)]
        _start = State(initialValue: next[0])
        _end = State(initialValue: next[1])
        _opened = State(initialValue: next)
    }

    /// A day or a time is picked that isn't added yet.
    private var isChanged: Bool {
        [start, end] != opened
    }

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(title: "Add a time", leading: .close, escapeCloses: !isChanged) { dismiss() }
            ScrollView {
                PlanAddTimeCard(start: $start, end: $end, daysAhead: daysAhead)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s2)
            }
            Button("Add this time", action: add)
                .planButton(.primary)
                .sendsOnCommandReturn("Add this time", perform: add)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .accessibilityIdentifier("planFindDateAddThis")
        }
        .background(Theme.Color.appBg)
        .keepsTypedWords(isChanged)
        .presentationDetentsFittingContentOnIPad([.medium])
        .onChange(of: start) { old, new in end = end.addingTimeInterval(new.timeIntervalSince(old)) }
    }

    private func add() {
        onAdd(PlanDateOptionDraft(start: start, end: end))
    }
}

/// The day and the times. The month is open where the sheet is a card as tall as what is in it (an iPad): half a phone's
/// or the Duo's screen has no room for one.
private struct PlanAddTimeCard: View {
    @Binding var start: Date
    @Binding var end: Date
    let daysAhead: Int
    @Environment(\.sheetIsFittedCard) private var isFittedCard

    var body: some View {
        let days = Date()...Date().addingTimeInterval(TimeInterval(daysAhead) * 86400)
        PlanFormCard {
            PlanMonthBesideTimes(start: $start, range: days, picksDay: isFittedCard, stacks: true, expectedWidth: 480) { month in
                PlanDateRow(
                    label: "Starts",
                    date: $start,
                    components: [.date, .hourAndMinute],
                    range: days,
                    hasMonth: month.isOpen
                )
                Divider().overlay(Theme.Color.appBorder)
                PlanDateRow(
                    label: "Ends",
                    date: $end,
                    components: [.hourAndMinute],
                    range: start.addingTimeInterval(15 * 60)...start.addingTimeInterval(8 * 3600)
                )
            }
        }
    }
}
