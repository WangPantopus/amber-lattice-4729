//
//  WeekendScheduleView.swift
//  Pantopus
//
//  "Weekend schedule" (`docs/product/deal-agent/16-learning-screens.html`, 74B to 76): what is paid, booked and only
//  suggested, each said as what it is, and the days with their jobs. With room for both a job opens beside its days with
//  what it leaves; on a phone it opens the breakdown. Nothing is booked from here.
//

import SwiftUI

extension WeekendSchedule.State {
    /// Read out where a job could be taken for a booking; the others' own line says what they are.
    var spoken: String? {
        self == .waiting || self == .suggested ? "Not booked." : nil
    }

    var ink: Color {
        switch self {
        case .paid, .done, .booked: Theme.Color.success
        case .waiting, .suggested: Theme.Color.primaryInk
        case .problem: Theme.Color.warning
        }
    }
}

private extension WeekendSchedule {
    /// The goal is reached, or there are as many jobs as they wanted: nothing has to be changed. Until then other terms may
    /// find more.
    var hasStopped: Bool {
        line.hasSuffix("I stopped looking.")
    }
}

struct WeekendScheduleView: View {
    let schedule: WeekendSchedule
    /// The one that stands beside its days, where there is room.
    @Binding var picked: String?
    /// Whether there is: the page's own button then stands with the job.
    @Binding var isBeside: Bool
    /// Its sums, over the page.
    let onBreakdown: (WeekendBreakdown) -> Void
    @Environment(\.wideColumnsSplit) private var isSplit

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: schedule.title).accessibilityIdentifier("schedule.title")
            DealRowGroup(rows: schedule.money.map { DealRowDTO(label: $0.label, value: $0.value) }, identifier: "schedule.money")
            if schedule.hasStopped {
                DealCard(title: schedule.line, tone: .good, identifier: "schedule.line")
            } else {
                Text(schedule.line)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("schedule.line")
            }
            ForEach(schedule.days) { day in
                DealOverline(text: day.day)
                ForEach(day.rows) { job in
                    WeekendJobRow(job: job, isOpen: isSplit && job.gigId == (picked ?? schedule.firstJob)) {
                        if isSplit { picked = job.gigId } else { onBreakdown(.job(job.gigId)) }
                    }
                }
                if let gap = day.gapLine { DealNote(text: gap.replacingOccurrences(of: "-minute", with: "\u{2011}minute")) }
            }
            DealNote(text: schedule.note).accessibilityIdentifier("schedule.note")
        }
        .onChange(of: isSplit, initial: true) { _, isSplit in isBeside = isSplit }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("schedule")
    }
}

/// A job by its hour. One that is only suggested has a broken outline and nothing in it.
private struct WeekendJobRow: View {
    let job: WeekendSchedule.Job
    let isOpen: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(job.timeLine) · \(job.title)".dotsStay)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(job.line.dotsStay)
                        .scaledFont(14, weight: .medium)
                        .foregroundStyle(job.state.ink)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(fill, in: shape)
            .overlay(shape.strokeBorder(edge, style: StrokeStyle(lineWidth: isOpen ? 2 : 1.5, dash: job.state == .suggested ? [6, 5] : [])))
            .contentShape(shape)
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(["\(job.timeLine), \(job.title).", job.state.spoken, job.line].compactMap(\.self).joined(separator: " "))
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("schedule.job.\(job.gigId)")
    }

    private var fill: Color {
        switch job.state {
        case .suggested: .clear
        case .paid: Theme.Color.successBg
        case .problem: Theme.Color.warningBg
        case .done, .booked, .waiting: isOpen ? Theme.Color.primary50 : Theme.Color.appSurface
        }
    }

    private var edge: Color {
        if isOpen { return Theme.Color.primary600 }
        return switch job.state {
        case .suggested: Theme.Color.appBorderStrong
        case .paid: Theme.Color.successLight
        case .problem: Theme.Color.warningLight
        case .done, .booked, .waiting: Theme.Color.appBorder
        }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

/// Beside the days: one job with what it leaves, and the way to it (drawing 76). Nothing where there is no room.
struct WeekendJobBeside: View {
    let schedule: WeekendSchedule
    let picked: String?
    let onOpen: (String) -> Void
    let onBreakdown: (WeekendBreakdown) -> Void
    @Environment(\.wideColumnsSplit) private var isSplit

    var body: some View {
        if isSplit, let job = schedule.job(picked) ?? schedule.job(schedule.firstJob) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    if let day = schedule.days.first(where: { $0.rows.contains(job) })?.day { DealOverline(text: day, isHeader: false) }
                    DealHeading(text: job.title)
                    Text(job.timeLine)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text(job.line.dotsStay)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(job.state.ink)
                }
                .fixedSize(horizontal: false, vertical: true)
                if job.state == .suggested {
                    DealCard(title: "Not booked yet", line: "Each job needs your own yes.", tone: .info, identifier: "schedule.beside.open")
                }
                if let share = schedule.breakdown.jobs.first(where: { $0.gigId == job.gigId }) {
                    DealRowGroup(rows: share.rows, identifier: "schedule.beside.rows")
                }
                DealBottomBar(
                    primary: isButtons(job) ? go(job) : nil,
                    quiet: isButtons(job) ? all : go(job),
                    last: isButtons(job) ? nil : all,
                    isInline: true
                )
            }
            .padding(.bottom, Spacing.s4)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("schedule.beside")
        }
    }

    /// Only the one that waits for their yes has the filled button.
    private func isButtons(_ job: WeekendSchedule.Job) -> Bool {
        job.link != nil && job.link == schedule.button?.link
    }

    private func go(_ job: WeekendSchedule.Job) -> DealAct {
        DealAct(title: isButtons(job) ? schedule.button?.label ?? "" : "See the task", identifier: "schedule.go") { onOpen(job.gigId) }
    }

    private var all: DealAct {
        DealAct(title: "See earnings breakdown", identifier: "schedule.breakdown") { onBreakdown(.all) }
    }
}

/// What the page keeps at its bottom while the jobs aren't beside their days: the one that waits first, else what there is to do.
struct WeekendButtons: View {
    let schedule: WeekendSchedule
    /// "Change preferences", as the server names it.
    let edit: DealAct?
    let onOpen: (String) -> Void
    let onBreakdown: (WeekendBreakdown) -> Void

    var body: some View {
        if let button = schedule.button, let job = schedule.jobs.first(where: { $0.link == button.link }) {
            DealBottomBar(
                primary: DealAct(title: button.label, identifier: "schedule.go") { onOpen(job.gigId) },
                quiet: breakdown
            )
        } else if !schedule.hasStopped {
            DealBottomBar(primary: edit ?? breakdown, quiet: edit == nil ? nil : breakdown)
        } else {
            DealBottomBar(primary: breakdown ?? edit, quiet: breakdown == nil ? nil : edit)
        }
    }

    private var breakdown: DealAct? {
        guard !schedule.breakdown.jobs.isEmpty else { return nil }
        return DealAct(title: "See earnings breakdown", identifier: "schedule.breakdown") { onBreakdown(.all) }
    }
}

/// What the breakdown is opened with.
enum WeekendBreakdown: Identifiable, Hashable {
    case all
    case job(String)

    var id: Self {
        self
    }
}

/// Each job with its price, its fee, the travel, the supplies and what is left.
struct WeekendBreakdownSheet: View {
    let schedule: WeekendSchedule
    let about: WeekendBreakdown
    let onOpen: (String) -> Void
    let onClose: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: schedule.breakdown.title) { onClose() }
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(jobs) { share in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(share.title)
                                .scaledFont(17, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .accessibilityAddTraits(.isHeader)
                            if let job = schedule.job(share.gigId) {
                                Text("\(job.timeLine) · \(job.line)".dotsStay)
                                    .scaledFont(14, weight: .medium)
                                    .foregroundStyle(job.state.ink)
                            }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, Spacing.s2)
                        DealRowGroup(rows: share.rows, identifier: "breakdown.rows")
                    }
                    if jobs.isEmpty, case let .job(id) = about, let job = schedule.job(id) {
                        DealCard(title: job.title, line: job.line, tone: .warning, identifier: "breakdown.none")
                    }
                    DealNote(text: schedule.note)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s6)
            }
            if case let .job(id) = about, let job = schedule.job(id) {
                let isButtons = job.link != nil && job.link == schedule.button?.link
                DealBottomBar(primary: DealAct(
                    title: isButtons ? schedule.button?.label ?? "See the task" : "See the task",
                    identifier: "breakdown.go"
                ) { onOpen(id) })
            }
        }
        .background(Theme.Color.appBg)
        .closesOnEscape { onClose() }
        .cardIdealHeight(560)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("breakdown")
    }

    private var jobs: [WeekendSchedule.Share] {
        switch about {
        case .all: schedule.breakdown.jobs
        case let .job(id): schedule.breakdown.jobs.filter { $0.gigId == id }
        }
    }
}
