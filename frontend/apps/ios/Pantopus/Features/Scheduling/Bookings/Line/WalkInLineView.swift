//
//  WalkInLineView.swift
//  Pantopus
//
//  "Walk-in line", from a business's Bookings (`WalkInLineModel`): the wait and who is being served, who waits in which order,
//  the day's settings, and the buttons that call the next person always at hand under the page. On a wide window the people are
//  on the left, the settings and the buttons on the right. Mirrors Android `WalkInLineScreen`.
//

import SwiftUI

struct WalkInLineView: View {
    private enum Sheet: Identifiable {
        case add
        case person(WalkInLineDTO.Person)

        var id: String {
            switch self {
            case .add: "add"
            case let .person(person): person.id
            }
        }
    }

    @State private var model: WalkInLineModel
    @State private var sheet: Sheet?
    @State private var asksToClose = false
    /// The question was asked from the switch, not from the buttons: a refusal is said there.
    @State private var closesFromSwitch = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    private let push: @MainActor (SchedulingRoute) -> Void

    private static let readAgain = Duration.seconds(20)

    init(owner: SchedulingOwner, push: @escaping @MainActor (SchedulingRoute) -> Void) {
        _model = State(initialValue: WalkInLineModel(owner: owner))
        self.push = push
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: "Walk-in line") { dismiss() }
            content
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task(id: scenePhase) {
            // Somebody else at the shop calls and adds people too.
            while scenePhase == .active, !Task.isCancelled {
                await model.read()
                try? await Task.sleep(for: Self.readAgain)
            }
        }
        .onBookingsChanged { await model.read() }
        // Somebody called is a new booking in the list under this page.
        .refreshesBookingsOnClose()
        .alert("Close the line?", isPresented: $asksToClose) {
            Button("Close for today") { Task { await model.setOpen(false, from: closesFromSwitch ? .settings : .calling) } }
            Button("Keep it open", role: .cancel) {}
        } message: {
            Text(model.closingWords)
        }
        .sheet(item: $sheet, onDismiss: model.forgetProblem) { sheet in
            switch sheet {
            case .add: LineAddSheet(model: model) { self.sheet = nil }
            case let .person(person): LinePersonSheet(model: model, person: person) { self.sheet = nil }
            }
        }
        .overlay(alignment: .top) { toast }
        .accessibilityIdentifier("scheduling.walkInLine")
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .unavailable:
            EmptyState(icon: .users, headline: "Not available yet", subcopy: "The walk-in line isn\u{2019}t available yet.")
                .centeredClearOfFold()
        case .notMine:
            EmptyState(
                icon: .lock,
                headline: "Your role can\u{2019}t open the line",
                subcopy: "It shows who is waiting. Ask whoever manages this business\u{2019}s bookings."
            )
            .centeredClearOfFold()
        case let .failed(problem):
            EmptyState(
                icon: .cloudOff,
                headline: "Couldn\u{2019}t load this",
                subcopy: problem,
                cta: .init(title: "Try again") { await model.retry() }
            )
            .centeredClearOfFold()
        case .loading:
            page {
                Shimmer(height: 180, cornerRadius: Radii.lg)
                    .accessibilityLabel("Loading the line")
                    .schedulingSection(.leading, order: 0)
            }
        case let .loaded(line):
            page { sections(line) }
                .safeAreaInset(edge: .bottom, spacing: 0) { footer(line) }
        }
    }

    private func page(@ViewBuilder _ sections: @escaping () -> some View) -> some View {
        ScrollView {
            WideColumns(content: sections)
                .padding(.vertical, Spacing.s4)
                .wideColumnsMargins()
        }
        .refreshable { await Task { await model.read() }.value }
        .wideColumnsScreen()
    }

    @ViewBuilder private func sections(_ line: WalkInLineDTO) -> some View {
        let hasPlaces = line.places.count > 1
        if hasPlaces {
            placePicker(line).schedulingSection(.leading, order: 0)
        }
        now(line).schedulingSection(.leading, order: 1, isFirst: !hasPlaces)
        people(line).schedulingSection(.leading, order: 2)
        wait
            .padding(.top, Spacing.s4)
            .placeColumn(.trailing, order: 3, trimsTop: Spacing.s4)
        openSwitch(line).schedulingSection(.trailing, order: 4)
        if line.open { addRow(line).schedulingSection(.trailing, order: 5) }
        if let problem = model.problem(at: .settings) {
            LineProblem(text: problem).schedulingSection(.trailing, order: 6)
        }
    }

    // MARK: - Who waits

    private func placePicker(_ line: WalkInLineDTO) -> some View {
        Picker("Place", selection: Binding(
            get: { line.place.id },
            set: { id in Task { await model.show(place: id) } }
        )) {
            ForEach(line.places) { Text($0.name).tag($0.id) }
        }
        .pickerStyle(.menu)
        .tint(Theme.Color.primaryInk)
        .disabled(model.isBusy)
        .accessibilityIdentifier("scheduling.walkInLine.place")
    }

    private func now(_ line: WalkInLineDTO) -> some View {
        DispatchPanel(identifier: "scheduling.walkInLine.now") {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(line.headline)
                    .scaledFont(22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits([.isHeader, .updatesFrequently])
                Text(line.wait.setByShop ? "You set this wait for today." : "A guess from today\u{2019}s free times.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            LineFact(title: line.dayText, value: line.nowText)
            ForEach(line.with) { visit in
                Button { push(.bookingDetail(owner: model.owner, bookingId: visit.bookingId)) } label: {
                    LineFact(
                        title: visit.host.map { "With \($0)" } ?? "Being served",
                        value: "\(visit.name), since \(visit.sinceText)",
                        opens: true
                    )
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("scheduling.walkInLine.with.\(visit.bookingId)")
            }
        }
    }

    @ViewBuilder private func people(_ line: WalkInLineDTO) -> some View {
        if line.people.isEmpty {
            DispatchPanel {
                Text("Nobody is waiting. Add the next person who comes in.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            VStack(spacing: Spacing.s0) {
                ForEach(line.people) { person in
                    if person.id != line.people.first?.id { Divider() }
                    LinePersonRow(person: person) { open(.person(person)) }
                }
            }
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .disabled(model.isBusy)
        }
    }

    private func open(_ next: Sheet) {
        model.forgetProblem()
        sheet = next
    }

    // MARK: - The day's settings

    private var wait: some View {
        DispatchPanel(identifier: "scheduling.walkInLine.wait") {
            Text("Change the wait")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            // No number: the server works it out.
            PlanChoiceChips(
                options: model.offeredWaits.map { PlanChoiceOption(id: Int?.some($0), label: "\($0) min") }
                    + [PlanChoiceOption(id: Int?.none, label: "Work it out")],
                isSelected: { model.chosenWait == $0 },
                onTap: { minutes in Task { await model.setWait(minutes) } },
                groupLabel: "The wait",
                identifier: "scheduling.walkInLine.wait"
            )
            .disabled(model.isBusy)
        }
    }

    private func openSwitch(_ line: WalkInLineDTO) -> some View {
        DispatchPanel {
            Toggle(isOn: Binding(
                get: { line.open },
                set: { isOpen in if isOpen { Task { await model.setOpen(true) } } else { askToClose(fromSwitch: true) } }
            )) {
                LineWords(
                    title: line.open ? "Line is open" : "Line is closed for today",
                    text: line.open ? "You can add people who come in" : "Nobody new can join. Whoever waits keeps their place."
                )
            }
            .tint(Theme.Color.primary600)
            .disabled(model.isBusy)
            .accessibilityIdentifier("scheduling.walkInLine.open")
        }
    }

    private func askToClose(fromSwitch: Bool) {
        closesFromSwitch = fromSwitch
        asksToClose = true
    }

    private func addRow(_ line: WalkInLineDTO) -> some View {
        Button { open(.add) } label: {
            DispatchPanel {
                HStack(spacing: Spacing.s3) {
                    Icon(.plus, size: 18, color: Theme.Color.appTextStrong)
                        .frame(width: 36, height: 36)
                        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    LineWords(
                        title: "Add someone at the door",
                        text: line.services.isEmpty
                            ? "First switch on a service that is done here, for one customer at a time" : "Just a first name"
                    )
                    Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted)
                }
                .accessibilityElement(children: .combine)
            }
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(model.isBusy || line.services.isEmpty)
        .opacity(line.services.isEmpty ? 0.6 : 1)
        .accessibilityIdentifier("scheduling.walkInLine.add")
    }

    // MARK: - The buttons

    /// However long the line is, one tap calls. With nobody waiting there is no bar; the switch closes the line.
    @ViewBuilder private func footer(_ line: WalkInLineDTO) -> some View {
        let problem = model.problem(at: .calling)
        if line.people.first != nil || problem != nil {
            ConfirmFooter(underTrailingColumn: true, pageMargin: Spacing.s4) {
                if let problem { LineProblem(text: problem) }
                if let first = line.people.first {
                    PrimaryButton(title: "Call \(first.name) next", isEnabled: !model.isBusy) { _ = await model.call(first) }
                        .accessibilityIdentifier("scheduling.walkInLine.call")
                    let beside = dynamicTypeSize.isAccessibilitySize
                        ? AnyLayout(VStackLayout(spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
                    beside {
                        if line.people.count > 1 {
                            GhostButton(title: "Skip \(first.name)", isEnabled: !model.isBusy) { _ = await model.skipPerson(first) }
                                .accessibilityIdentifier("scheduling.walkInLine.skip")
                        }
                        if line.open {
                            GhostButton(title: "Close the line", isEnabled: !model.isBusy) { askToClose(fromSwitch: false) }
                                .accessibilityIdentifier("scheduling.walkInLine.close")
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private var toast: some View {
        if let toast = model.toast {
            ToastView(message: toast)
                .padding(.top, Spacing.s16)
                .dismissToast(after: toast, minimum: 2) { model.toast = nil }
                .besideFold()
        }
    }
}
