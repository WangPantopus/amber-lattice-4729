//
//  GigRepeatVisitPreview.swift
//  Pantopus
//

import SwiftUI

/// The poster's scratch schedule lives only as long as this receipt. No task or booking is created.
struct GigRepeatVisitPreview: View {
    let detail: GigDetailViewModel

    var body: some View {
        if let gig = detail.repeatVisitSource {
            if let source = VisitSource(gig) {
                VisitEntry(source: source, detail: detail).id(source)
            } else {
                Text("Repeat visits can’t be previewed from this receipt.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s5)
            }
        }
    }
}

/// Replacing a helper, receipt or signed-in session also replaces every input, including the budget.
private struct VisitSource: Hashable {
    let session: Int
    let task: String
    let helper: String
    let name: String
    let payment: String
    let completed: Date
    let confirmed: Date
    let zone: String
    let minutes: Int

    @MainActor init?(_ gig: GigDTO) {
        guard let receipt = gig.repeatReceipt, receipt.completionProblemAt == nil,
              let person = receipt.acceptedBy, person.type == "local", !person.id.isEmpty,
              person.id == gig.acceptedBy, person.id != gig.userId,
              let label = person.displayName?.trimmingCharacters(in: .whitespacesAndNewlines),
              !label.isEmpty, label != "Pantopus member",
              let finished = GigDetailViewModel.parseTimestamp(receipt.workerCompletedAt),
              let confirmation = GigDetailViewModel.parseTimestamp(gig.ownerConfirmedAt),
              let paymentID = gig.paymentId, !paymentID.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              ["captured_hold", "transfer_scheduled", "transfer_pending", "transferred"].contains(gig.paymentStatus ?? "")
        else { return nil }

        session = AuthManager.shared.requestSessionGeneration
        task = gig.id
        helper = person.id
        name = label
        payment = paymentID
        completed = finished
        confirmed = confirmation
        zone = TimeZone(identifier: gig.timeZone ?? "")?.identifier ?? ""
        minutes = [30, 60, 120, 240].first { Double($0) == (gig.estimatedDuration ?? 0) * 60 } ?? 0
    }
}

private struct VisitEntry: View {
    let source: VisitSource
    let detail: GigDetailViewModel
    @State private var showing = false
    @State private var draft: VisitDraft
    @State private var budget = ""
    @State private var skip = 0

    init(source: VisitSource, detail: GigDetailViewModel) {
        self.source = source
        self.detail = detail
        _draft = State(initialValue: VisitDraft(source: source))
    }

    private var current: Bool {
        guard let gig = detail.repeatVisitSource else { return false }
        return VisitSource(gig) == source
    }

    var body: some View {
        Button {
            if current { showing = true }
        } label: {
            HStack {
                Icon(.calendarDays, size: 19, color: Theme.Color.primary700)
                Text("Preview repeat visits with \(source.name)").scaledFont(15, weight: .semibold)
            }
            .foregroundStyle(Theme.Color.primary700)
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder))
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s3)
        .accessibilityIdentifier("gigDetail.repeatPreview")
        .sheet(isPresented: $showing) {
            if current {
                VisitEditor(name: source.name, draft: $draft, budget: $budget, skip: $skip)
                    .presentationSizingPageOnIPad()
            }
        }
        .onChange(of: current) { _, active in if !active { showing = false } }
    }
}

private struct VisitDraft: Equatable {
    enum Cadence: String, CaseIterable {
        case weekly = "Every week"
        case fortnightly = "Every 2 weeks"
        case monthly = "Every month"
    }

    /// Date pickers edit the numbers on the clock in a fixed calendar, independent of the device zone.
    static let clock: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()

    var zone: String
    var first: Date
    var choseFirst = false
    var minutes: Int
    var cadence = Cadence.fortnightly
    var count = 12
    var through: Date?

    init(source: VisitSource) {
        zone = source.zone
        minutes = source.minutes
        let now = Date()
        let timeZone = TimeZone(identifier: source.zone) ?? .current
        let wall = now.addingTimeInterval(TimeInterval(timeZone.secondsFromGMT(for: now)))
        first = Self.clock.startOfDay(for: wall).addingTimeInterval(7 * 86400 + 9 * 3600)
    }

    var monthlyAlternative: Date? {
        let day = Self.clock.component(.day, from: first)
        guard choseFirst, cadence == .monthly, day > 28 else { return nil }
        return Self.clock.date(byAdding: .day, value: 28 - day, to: first)
    }

    func occurrence(_ index: Int) -> Date? {
        if cadence == .monthly { return Self.clock.date(byAdding: .month, value: index, to: first) }
        return Self.clock.date(byAdding: .day, value: (cadence == .weekly ? 7 : 14) * index, to: first)
    }

    struct Visit: Identifiable {
        let id: Int
        let start: Date
        let day: String
        let hours: String
        let cutoffLabel: String
        var cutoff: Date {
            start.addingTimeInterval(-86400)
        }
    }

    enum Projection {
        case invalid(String)
        case dates([Visit])
    }

    func project() -> Projection {
        guard choseFirst, !zone.isEmpty, let timeZone = TimeZone(identifier: zone), minutes > 0 else {
            return .invalid("Choose the time zone, first visit and length to see all the dates.")
        }
        guard monthlyAlternative == nil else { return .invalid("Some months are shorter. Choose a first visit from the 1st to the 28th.") }
        let clock = Self.clock
        if let through {
            guard let last = clock.date(byAdding: .month, value: 6, to: first),
                  clock.compare(first, to: through, toGranularity: .day) != .orderedDescending,
                  clock.compare(through, to: last, toGranularity: .day) != .orderedDescending
            else { return .invalid("Choose an end date within six months of the first visit.") }
        }

        let day = formatter("EEE MMM d y", in: timeZone)
        let hour = formatter("jm z", in: timeZone)
        var visits: [Visit] = []
        for index in 0..<(through == nil ? count : 27) {
            guard let local = occurrence(index), clock.component(.year, from: local) <= 9999 else {
                return .invalid("Choose an earlier first visit.")
            }
            if let through, clock.compare(local, to: through, toGranularity: .day) == .orderedDescending { break }
            guard index < 26 else { return .invalid("That would include more than 26 visits. Choose an earlier end date.") }
            let matches = starts(for: local, in: timeZone)
            guard let start = matches.first, matches.count == 1 else {
                let issue = matches.isEmpty ? "doesn’t exist" : "occurs twice"
                let wanted = formatter("EEE MMM d y jm", in: .gmt).string(from: local)
                return .invalid("\(wanted) \(issue) in \(zone). Choose a different time or date.")
            }
            let end = start.addingTimeInterval(TimeInterval(minutes * 60))
            let cutoff = start.addingTimeInterval(-86400)
            let date = day.string(from: start)
            let nextDay = day.string(from: end) == date ? "" : day.string(from: end) + ", "
            visits.append(Visit(
                id: index + 1,
                start: start,
                day: date,
                hours: "\(hour.string(from: start)) – \(nextDay)\(hour.string(from: end))",
                cutoffLabel: "\(day.string(from: cutoff)), \(hour.string(from: cutoff))"
            ))
        }
        return visits.count < 2 ? .invalid("Include at least two visits.") : .dates(visits)
    }

    /// Probe both sides of a clock change. A gap has no matching instant and a fold has two.
    private func starts(for local: Date, in timeZone: TimeZone) -> Set<Date> {
        Set([-86400.0, 86400.0].compactMap { delta in
            let offset = timeZone.secondsFromGMT(for: local.addingTimeInterval(delta))
            let start = local.addingTimeInterval(-TimeInterval(offset))
            return timeZone.secondsFromGMT(for: start) == offset ? start : nil
        })
    }

    private func formatter(_ template: String, in timeZone: TimeZone) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Self.clock
        formatter.timeZone = timeZone
        formatter.setLocalizedDateFormatFromTemplate(template)
        return formatter
    }
}

private struct VisitEditor: View {
    let name: String
    @Binding var draft: VisitDraft
    @Binding var budget: String
    @Binding var skip: Int
    @State private var showZone = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scene

    var body: some View {
        NavigationStack {
            ScrollView {
                WideColumns {
                    card {
                        Text("Visits with \(name)").scaledFont(20, weight: .bold)
                        Text("Private draft. Nothing is sent, booked or charged. Availability hasn’t been checked.")
                        note("You can reopen this draft until you leave this task.")
                    }
                    .schedulingSection(.leading, order: 0)
                    firstVisit.schedulingSection(.leading, order: 1)
                    recurrence.schedulingSection(.leading, order: 2)
                    preview.schedulingSection(.trailing, order: 3)
                }
                .wideColumnsMargins()
                .padding(.vertical, Spacing.s4)
            }
            .wideColumnsScreen()
            .background(Theme.Color.appBg)
            .navigationTitle("Preview repeat visits")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
        .onChange(of: draft) { _, _ in skip = 0 }
        .dismissesOnEscape()
        .sheet(isPresented: $showZone) {
            TimezoneSelectorSheet(
                selectedIdentifier: draft.zone,
                onSelect: { zone in
                    draft.zone = zone
                    showZone = false
                },
                onDone: { showZone = false }
            )
            .presentationDetentsFittingContentOnIPad([.large])
        }
        .accessibilityIdentifier("gigDetail.repeatEditor")
    }

    private var firstVisit: some View {
        card {
            Button {
                showZone = true
            } label: {
                Label {
                    Text(draft.zone.isEmpty ? "Choose the visit time zone" : "Visit time zone · \(draft.zone) · Change")
                } icon: { Icon(.calendarClock, size: 18, color: Theme.Color.primary700) }
                    .scaledFont(15, weight: .semibold)
                    .frame(minHeight: 44)
                    .pointerHighlight(outset: Spacing.s1)
            }
            Group {
                DatePicker("First visit", selection: $draft.first, displayedComponents: .date)
                DatePicker("Start time", selection: $draft.first, displayedComponents: .hourAndMinute)
            }
            .environment(\.timeZone, .gmt)
            .environment(\.calendar, VisitDraft.clock)
            .onChange(of: draft.first) { _, _ in draft.choseFirst = true }
            if !draft.choseFirst {
                Button("Use this date and time") { draft.choseFirst = true }
                    .frame(minHeight: 44)
            }
            LabeledContent("Length of each visit") {
                Picker("Visit length", selection: $draft.minutes) {
                    Text("Choose a length").tag(0)
                    ForEach([30, 60, 120, 240], id: \.self) { minutes in
                        Text(EventTypeFormat.duration(minutes)).tag(minutes)
                    }
                }
                .labelsHidden()
            }
            Text("Budget per visit ($, optional)").scaledFont(15, weight: .semibold)
            TextField("Enter amount", text: $budget)
                .textFieldStyle(.roundedBorder)
                .keyboardType(.decimalPad)
                .accessibilityLabel("Budget per visit in dollars")
            if !budget.isEmpty, cents == nil { note("Enter a positive amount up to $999,999.99.") }
        }
    }

    private var recurrence: some View {
        card {
            Text("How often").scaledFont(16, weight: .semibold)
            ChipPicker(
                options: VisitDraft.Cadence.allCases.map { .init($0.rawValue) },
                selection: Binding<String?>(get: { draft.cadence.rawValue }, set: { choice in
                    if let choice, let cadence = VisitDraft.Cadence(rawValue: choice) { draft.cadence = cadence }
                }), style: .tinted
            )
            Divider()
            Text("For how long").scaledFont(16, weight: .semibold)
            ChipPicker(
                options: [6, 12, 26].map { .init(id: String($0), label: "\($0) visits") } + [.init("End date")],
                selection: Binding<String?>(get: { draft.through == nil ? String(draft.count) : "End date" }, set: { term in
                    guard let term else { return }
                    if let count = Int(term) {
                        draft.count = count
                        draft.through = nil
                    } else {
                        draft.through = VisitDraft.clock.date(byAdding: .month, value: 3, to: draft.first)
                    }
                }), style: .tinted
            )
            if let last = draft.through {
                // The outgoing picker can still read or write while the visit count replaces it.
                let end = Binding(
                    get: { draft.through ?? last },
                    set: { if draft.through != nil { draft.through = $0 } }
                )
                DatePicker("Last day to include", selection: end, displayedComponents: .date)
                    .environment(\.timeZone, .gmt)
                    .environment(\.calendar, VisitDraft.clock)
            } else {
                LabeledContent("Number of visits") {
                    Picker("Number of visits", selection: $draft.count) {
                        ForEach(2...26, id: \.self) { Text("\($0) visits").tag($0) }
                    }
                    .labelsHidden()
                }
            }
        }
    }

    @ViewBuilder private var preview: some View {
        switch draft.project() {
        case let .invalid(reason):
            card {
                Text(reason).foregroundStyle(Theme.Color.warning)
                if let alternative = draft.monthlyAlternative, let zone = TimeZone(identifier: draft.zone),
                   alternative > Date().addingTimeInterval(TimeInterval(zone.secondsFromGMT())) {
                    Button("Use the 28th of each month") { draft.first = alternative }
                        .frame(minHeight: 44)
                }
            }
        case let .dates(visits):
            if let first = visits.first, let last = visits.last {
                let selected = visits.first { $0.id == skip }
                let updates = [Date.distantPast, first.start, selected?.cutoff].compactMap { $0 }.sorted()
                TimelineView(.explicit(updates)) { context in
                    let now = scene == .active ? Date() : context.date
                    if first.start <= now {
                        card { Text("Choose a first visit in the future.") }
                    } else {
                        summary(visits, first: first, last: last, selected: selected, now: now)
                    }
                }
            }
        }
    }

    private func summary(
        _ visits: [VisitDraft.Visit], first: VisitDraft.Visit, last: VisitDraft.Visit, selected: VisitDraft.Visit?, now: Date
    ) -> some View {
        let total = visits.count
        let skipped = selected.flatMap { now < $0.cutoff ? $0.id : nil }
        // Keep the original visit numbers and term even when the first or last date is skipped.
        let kept = visits.filter { $0.id != skipped }
        let firstKept = kept.first ?? first
        let lastKept = kept.last ?? last
        let count = skipped == nil ? "\(total)" : "\(kept.count) of \(total)"
        let firstLabel = skipped == nil ? "First visit" : "Visit \(firstKept.id) of \(total)"
        return card {
            Text("\(draft.cadence.rawValue) · \(count) visits").scaledFont(18, weight: .bold)
            Text(firstKept.id == lastKept.id ? firstKept.day : "\(firstKept.day) to \(lastKept.day)")
            note("\(firstLabel) · \(firstKept.hours)")
            note("The local start time stays the same when clocks change. No automatic renewal.")
            Divider()
            Text("Try one free skip").scaledFont(16, weight: .semibold)
            Picker("Try one free skip", selection: $skip) {
                Text("Keep all visits").tag(0)
                ForEach(visits) { visit in
                    Text("Visit \(visit.id) · \(visit.day)").tag(visit.id)
                }
            }
            .labelsHidden()
            if let selected {
                if let skipped {
                    note("Visit \(skipped) would be free to skip before \(selected.cutoffLabel) if no money is on hold.")
                    if let next = kept.first(where: { $0.id > skipped }) {
                        Text("After the skip, visit \(next.id) of \(total) would be \(next.day), \(next.hours).")
                    } else {
                        Text("The last visit would be \(lastKept.day). No new date would be added.")
                    }
                    note("\(kept.count) \(kept.count == 1 ? "visit" : "visits") would remain. The schedule would still end \(last.day).")
                } else {
                    note("The free skip deadline was \(selected.cutoffLabel). All dates remain in this preview.")
                }
            } else {
                note("Either person could skip for free more than 24 hours before a visit if no money is on hold.")
            }
            if let cents {
                Divider()
                Text("Your budget").scaledFont(16, weight: .semibold)
                amount("Per visit", cents)
                amount("If all \(total) happen", cents * total)
                if skipped != nil { amount("With one skip", cents * (total - 1)) }
                amount("Charged today", 0)
                note("You and \(name) would still need to agree on the work, dates and price.")
            }
            ForEach(visits) { visit in
                Divider()
                Text("Visit \(visit.id) · \(visit.id == skipped ? "Skipped in preview" : "Proposed")").scaledFont(16, weight: .semibold)
                Text(visit.day)
                note(visit.hours)
            }
        }
    }

    private var cents: Int? {
        let decimal = budget.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: Locale.current.decimalSeparator ?? ".", with: ".")
        guard decimal.range(of: #"^[0-9]{1,6}(\.[0-9]{0,2})?$"#, options: .regularExpression) != nil,
              let value = Decimal(string: decimal, locale: Locale(identifier: "en_US_POSIX")), value > 0 else { return nil }
        return NSDecimalNumber(decimal: value * 100).intValue
    }

    private func amount(_ label: String, _ value: Int) -> some View {
        LabeledContent(label) {
            Text(EventTypeFormat.price(cents: value, currency: "USD")).wholePrice()
        }
    }

    private func note(_ text: String) -> some View {
        Text(text).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
    }

    private func card(@ViewBuilder _ contents: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) { contents() }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spacing.s4)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl).stroke(Theme.Color.appBorder))
    }
}
