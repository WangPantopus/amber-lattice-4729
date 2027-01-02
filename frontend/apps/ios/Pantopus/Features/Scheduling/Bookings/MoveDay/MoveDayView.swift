//
//  MoveDayView.swift
//  Pantopus
//
//  "Move a day's visits", from a business's Bookings (`MoveDayModel`): the day with its visits and their answers, then a new
//  time for each picked one. On a wide window the visits are on the left, what it means and the button on the right.
//  Mirrors Android `MoveDayScreen`.
//

import SwiftUI

struct MoveDayView: View {
    @State private var model: MoveDayModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    private let push: @MainActor (SchedulingRoute) -> Void

    init(owner: SchedulingOwner, push: @escaping @MainActor (SchedulingRoute) -> Void) {
        _model = State(initialValue: MoveDayModel(owner: owner))
        self.push = push
    }

    private var isOnTimes: Bool {
        model.times != nil
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: isOnTimes ? "New times" : "Move a day\u{2019}s visits") {
                guard !model.isBusy else { return }
                if isOnTimes { model.startOver() } else { dismiss() }
            }
            content
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .swipeBackDisabled(isOnTimes || model.isBusy, onlyStepsBack: true)
        .task { await model.load() }
        .onBookingsChanged { if !model.isBusy { await model.read() } }
        // Somebody may have answered while the app was away.
        .onChange(of: scenePhase) { _, now in
            if now == .active, model.phase == .loaded, !model.isBusy { Task { await model.read() } }
        }
        .refreshesBookingsOnClose()
        .sheet(item: $model.changing) { visit in
            MoveDayTimeSheet(
                visit: visit,
                shown: model.times?[visit.id]?.newStartAt,
                owner: model.owner,
                onPick: { model.change(visit, to: $0) },
                onClose: { model.changing = nil }
            )
        }
        .accessibilityIdentifier("scheduling.moveDay")
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .unavailable:
            EmptyState(
                icon: .calendarClock,
                headline: "Not available yet",
                subcopy: "This isn\u{2019}t available yet. You can move each visit from its own page."
            )
            .centeredClearOfFold()
        case .notMine:
            EmptyState(
                icon: .lock,
                headline: "Move a day\u{2019}s visits",
                subcopy: "Only somebody who runs this business\u{2019}s bookings can move its visits."
            )
            .centeredClearOfFold()
        case .loading, .failed, .loaded:
            page
        }
    }

    private var page: some View {
        ScrollView {
            WideColumns {
                if isOnTimes { newTimes } else { dayStep }
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
        // Each step starts at its top.
        .id(isOnTimes)
        .refreshable { if !model.isBusy { await Task { await model.read() }.value } }
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        .wideColumnsScreen()
    }

    // MARK: - The day

    @ViewBuilder private var dayStep: some View {
        DispatchPanel {
            DatePicker(
                "Which day?",
                selection: Binding(get: { model.day }, set: { model.show($0) }),
                displayedComponents: .date
            )
            .scaledFont(15, weight: .semibold)
            .disabled(model.isBusy)
            .accessibilityIdentifier("scheduling.moveDay.day")
        }
        .schedulingSection(.trailing, order: 0)
        switch model.phase {
        case .loaded:
            if !model.waiting.isEmpty { waitingPanel.schedulingSection(.trailing, order: 1) }
            if model.visits.isEmpty {
                note("No visits on \(MoveDayTime.day(model.day)).")
                    .schedulingSection(.leading, order: 3)
            } else {
                if model.visits.contains(where: \.canAsk) {
                    note("Nothing moves yet. Next you see a new time for each visit.")
                        .schedulingSection(.trailing, order: 2)
                }
                dayList.schedulingSection(.leading, order: 3)
            }
        case .failed:
            EmptyState(
                icon: .cloudOff,
                headline: "Couldn\u{2019}t load this",
                subcopy: "We couldn\u{2019}t load this day\u{2019}s visits.",
                cta: .init(title: "Try again") { await model.load() }
            )
            .schedulingSection(.leading, order: 3)
        default:
            Shimmer(height: 260, cornerRadius: Radii.lg)
                .accessibilityLabel("Loading visits")
                .schedulingSection(.leading, order: 3)
        }
    }

    private var waitingPanel: some View {
        let one = model.waiting.count == 1 ? model.waiting.first : nil
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(one.map { "\($0.customer) hasn\u{2019}t answered." } ?? "\(model.waiting.count) customers haven\u{2019}t answered.")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(
                "\(one == nil ? "Their visits stay" : "The visit stays") at the old time until they say yes. "
                    + "Nothing is canceled by itself, so call or write if you can\u{2019}t come."
            )
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.warningLight, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("scheduling.moveDay.waiting")
    }

    private var dayList: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Text(model.hasAnswers ? MoveDayTime.day(model.day) : "Which visits can\u{2019}t happen?")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s0)
                if model.open.count > 1 {
                    MoveDayTextButton(title: "Choose all") { model.chooseAll() }
                        .disabled(model.isBusy)
                        .accessibilityIdentifier("scheduling.moveDay.all")
                }
            }
            MoveDayCard {
                ForEach(model.visits) { visit in
                    if visit.id != model.visits.first?.id { Divider() }
                    DayVisitRow(
                        visit: visit,
                        isPicked: model.picked.contains(visit.id),
                        why: model.refused[visit.id],
                        onToggle: { model.toggle(visit) },
                        onSendAgain: { Task { await model.sendAgain(visit) } },
                        onOpen: { push(.bookingDetail(owner: model.owner, bookingId: visit.id)) }
                    )
                    .disabled(model.isBusy)
                }
            }
        }
    }

    // MARK: - New times

    @ViewBuilder private var newTimes: some View {
        MoveDayCard {
            ForEach(model.chosen) { visit in
                if visit.id != model.chosen.first?.id { Divider() }
                NewTimeRow(
                    visit: visit,
                    time: model.times?[visit.id],
                    clash: model.clash(with: visit),
                    isAsking: model.asking?.id == visit.id,
                    onChange: { model.changing = visit },
                    onLeaveOut: { model.toggle(visit) }
                )
                .disabled(model.isBusy)
            }
        }
        .schedulingSection(.leading, order: 0)
        DispatchPanel(identifier: "scheduling.moveDay.next") {
            Text("What happens next")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(Self.nextLines, id: \.self) { line in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text("\u{2022}").accessibilityHidden(true)
                    Text(line).fixedSize(horizontal: false, vertical: true)
                }
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        // Beside the visits it starts its column.
        .padding(.top, Spacing.s4)
        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
    }

    private static let nextLines = [
        "Each customer is asked about their own visit only. They can take the new time or keep the old one.",
        "A visit stays where it is until its customer says yes. Nothing is canceled if nobody answers.",
        "Prices and what\u{2019}s already paid stay the same. Your usual cancellation terms hold.",
        "A new time isn\u{2019}t held. If it\u{2019}s taken before they say yes, the old time stays and you\u{2019}re told."
    ]

    // MARK: - The button

    @ViewBuilder private var footer: some View {
        if isOnTimes {
            ConfirmFooter(underTrailingColumn: true, pageMargin: Spacing.s4) {
                let left = model.chosen.count - model.ready.count
                if left > 0 {
                    note(left == 1 ? "1 visit without a new time stays as it is." : "\(left) visits without a new time stay as they are.")
                }
                PrimaryButton(title: askTitle, isEnabled: model.canAsk) { await model.askAll() }
                    .accessibilityIdentifier("scheduling.moveDay.ask")
                GhostButton(title: "Back", isEnabled: !model.isBusy) { model.startOver() }
                    .accessibilityIdentifier("scheduling.moveDay.back")
            }
        } else if model.phase == .loaded, model.visits.contains(where: \.canAsk) {
            ConfirmFooter(underTrailingColumn: true, pageMargin: Spacing.s4) {
                if let problem = model.problem {
                    DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                        .accessibilityIdentifier("scheduling.moveDay.problem")
                }
                if model.chosen.count > MoveDayModel.most { note("Choose up to \(MoveDayModel.most) at once.") }
                PrimaryButton(title: findTitle, isEnabled: model.canFind) { await model.find() }
                    .accessibilityIdentifier("scheduling.moveDay.find")
            }
        }
    }

    private var findTitle: String {
        if model.isFinding { return "Looking for times\u{2026}" }
        return model.chosen.isEmpty ? "Find new times" : "Find new times for \(model.chosen.count)"
    }

    private var askTitle: String {
        if let asking = model.asking { return "Asking \(asking.number) of \(asking.count)\u{2026}" }
        switch model.ready.count {
        case 0: return "Ask nobody"
        case 1: return "Ask \(model.ready[0].customer)"
        default: return "Ask all \(model.ready.count)"
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
