//
//  CrewDayFormView.swift
//  Pantopus
//
//  Creating a Crew Day and changing one. Before it opens, the invitation is shown as homes will see it, with what the
//  crew keeps of each price; on a big screen it stands beside the fields the whole time.
//

import SwiftUI

struct CrewDayFormView: View {
    @State private var model: CrewDayFormModel
    /// The invitation stands beside the fields already, so the last step doesn't show it twice.
    @State private var isPreviewBeside = false
    @State private var isLoadingNew = false
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(
        businessId: String,
        start: CrewDayStart = .blank,
        editing: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        open: @escaping CrewDayOpen
    ) {
        _model = State(initialValue: CrewDayFormModel(businessId: businessId, start: start, editing: editing))
        self.onBack = onBack
        self.open = open
    }

    private var title: String {
        if model.editing != nil { return "Edit this Crew Day" }
        return switch model.start {
        case .remaining: CrewDayGap.title
        case .repeating: "Repeat this route"
        case .offer: "Make an offer"
        case .blank, .request: "Create a Crew Day"
        }
    }

    private var line: String {
        if model.isOpenDay {
            return "The street, date and hours stay as homes agreed to them. To move the day, use Move for rain. "
                + "Homes that reserved keep their prices."
        }
        if model.pool != nil {
            return "It opens nothing and doesn't block your calendar. Each home says for itself whether it works. You read when several "
                + "do, and open your day when you like. Other crews never see it."
        }
        if model.offered != nil {
            return "An offer lasts 24 hours and blocks nothing on your calendar. If they choose you, you check your calendar first. "
                + "Other crews never see it."
        }
        return model.isGap
            ? CrewDayGap.formLine
            : "One street, one date, one invitation. Homes see the offer; each one books privately."
    }

    /// The street this day is for: who hears when it opens, and what they said.
    private func asked(_ list: CrewDayListDTO) -> String? {
        let asker: String? = if case let .request(id) = model.start { id } else { model.offered }
        guard let id = asker else { return nil }
        return list.requests.first { $0.id == id }?.setupNote
    }

    var body: some View {
        Group {
            if let list = model.list {
                form(list).task(id: model.draft.service) { await model.readPackageChoices() }
                    // The new version of the day is another form: it starts at its top and reads what belongs to it.
                    .id(ObjectIdentifier(model))
            } else {
                VStack(spacing: Spacing.s0) {
                    ContentDetailTopBar(title: title, onBack: onBack, action: nil, scalesType: true)
                    CrewDayPhaseNote(phase: model.phase, gone: "This Crew Day can't be changed") { await model.load() }
                }
            }
        }
        .task { await model.load() }
        .readsAgain(every: .seconds(60)) {
            if let anew = await model.openedAgain() { model = anew } else { await model.askAccess() }
        }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in model.denyTeamAccess() }
        // Back leads to the step before, never out of the form with everything in it.
        .swipeBackDisabled(model.step != .work)
        // What was missing is said again at the next press, not while it is being put right.
        .onChange(of: model.draft) { model.problem = nil }
        .onChange(of: "\(model.draft.service) \(model.draft.date != nil) \(model.fits ?? -1)") { model.fillPlaces() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.form")
        .calendarReview(model.calendarReview)
    }

    private func form(_ list: CrewDayListDTO) -> some View {
        FormShell(
            title: title,
            leading: .back,
            rightActionLabel: nil,
            isValid: true,
            // Only leaving the form loses something: Back from a later step doesn't.
            isDirty: model.isDirty && model.step == .work,
            isSaving: model.busy != nil,
            onClose: { if model.step == .work { onBack() } else { model.back() } },
            onCommit: commit,
            scrollsToTopOnChange: model.step.rawValue,
            content: {
                if model.editing == nil {
                    CrewDaySteps(step: model.step) { model.back(to: $0) }.padding(.horizontal, Spacing.s4)
                }
                if model.step == .work { CrewDayWords(text: line, isQuiet: true).padding(.horizontal, Spacing.s4) }
                if model.step == .work, let asked = asked(list) {
                    CrewDayPanel(identifier: "crewDay.form.asked") { CrewDayWords(text: asked) }.padding(.horizontal, Spacing.s4)
                }
                CrewDayFormSections(model: model, list: list)
                if model.step == .preview { summary(list) }
                if model.editing != nil || model.step == .prices {
                    CrewDayWords(text: cardWords(list), isQuiet: true).padding(.horizontal, Spacing.s4)
                }
                if model.editing == nil, model.offered == nil {
                    CrewDayQuietButton(title: "Save as a draft", isBusy: model.busy == "draft") { Task { await send(opens: false) } }
                        .disabled(model.busy != nil)
                        .accessibilityIdentifier("crewDay.form.draft")
                }
            },
            stickyBottom: { AnyView(buttons) }
        )
        .livePreview {
            CrewDayPanel(title: "What homes will see") { CrewDayOfferPreview(offer: model.preview) }
                .onAppear { isPreviewBeside = true }
                .onDisappear { isPreviewBeside = false }
        }
        .crewDayShowsPartsAtTop(press: model.asked, missing: model.missingPart)
    }

    /// When homes' cards are held and charged, for the kind of day this is. An older server leaves it to the app.
    private func cardWords(_ list: CrewDayListDTO) -> String {
        guard let held = model.draft.isConditional ? list.holdTexts?.conditional : list.holdTexts?.guaranteed else {
            return "Homes can cancel free any time before you start the work. Their card is held 24 to 48 hours before, and charged "
                + "after they've seen the work."
        }
        return "Homes can cancel free any time before you start the work. \(held) Homes are charged after they've seen the work."
    }

    private func commit() {
        if model.editing != nil {
            Task { await send(opens: false) }
        } else if model.step != .preview {
            model.next()
        } else {
            Task { await send(opens: true) }
        }
    }

    /// The last look before homes can: the invitation, then what only the crew reads.
    @ViewBuilder
    private func summary(_ list: CrewDayListDTO) -> some View {
        if !isPreviewBeside {
            CrewDayPanel(title: "What homes will see", identifier: "crewDay.form.summary") { CrewDayOfferPreview(offer: model.preview) }
                .padding(.horizontal, Spacing.s4)
                .formColumnGroup()
        }
        CrewDayPanel(title: "Only you see this") {
            CrewDayKeeps(offer: model.preview)
            if let tax = model.taxWords { CrewDayWords(text: tax) }
            CrewDayWords(text: "Your other jobs and who books are never on the invitation either.")
            CrewDayQuietLine(
                icon: .info,
                text: model.offered == nil
                    ? "Nobody sees the day until you open it. Then homes can book right away."
                    : "The homes compare it with other offers. Nobody can book until you say yes."
            )
        }
        .padding(.horizontal, Spacing.s4)
        .formColumnGroup()
        // An offer is sent all the same: only a day waits as a draft.
        if model.offered == nil, let closed = list.paidRoutes?.closedText {
            CrewDayStateCard(tone: "warn", title: "Saved as a draft for now", words: closed).padding(.horizontal, Spacing.s4)
        }
    }

    private func send(opens: Bool) async {
        guard let id = await model.send(opens: opens) else { return }
        // An offer makes no day: it stands on the street's card in the list.
        if model.offered != nil { return onBack() }
        // A changed day is right under this form; a new one takes the form's place.
        if model.editing == nil { open(.replacing(.crewDay(businessId: model.businessId, dayId: id))) } else { onBack() }
    }

    /// Somebody else changed the day. What is typed stands until the person asks for the day as it is now.
    private var newVersion: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            CrewDayQuietButton(title: "Load the new version", isBusy: isLoadingNew) {
                Task {
                    isLoadingNew = true
                    if let fresh = await model.newVersion() { model = fresh }
                    isLoadingNew = false
                }
            }
            .disabled(model.busy != nil || isLoadingNew)
            .accessibilityIdentifier("crewDay.form.newVersion")
            CrewDayWords(text: "It replaces what you typed here. Until then, changes can't be saved.", isQuiet: true)
        }
    }

    private var buttons: some View {
        CrewDayDock {
            CrewDayProblemNote(text: model.problem)
            if model.problem == nil { CrewDayProblemNote(text: model.news, isNews: true) }
            if model.isBehind { newVersion }
            if model.editing != nil {
                PrimaryButton(title: "Save changes", isLoading: model.busy != nil, isEnabled: !isLoadingNew) { await send(opens: false) }
                    .accessibilityIdentifier("crewDay.form.save")
            } else if model.step == .preview, model.offered != nil {
                PrimaryButton(title: "Send this offer", isLoading: model.busy == "open", isEnabled: model.busy == nil) {
                    await send(opens: true)
                }
                .accessibilityIdentifier("crewDay.form.sendOffer")
            } else if model.step == .preview {
                let isOpen = model.list?.paidRoutes?.closedText == nil
                PrimaryButton(
                    title: isOpen ? "Open for booking" : "Save the draft",
                    isLoading: model.busy == (isOpen ? "open" : "draft"),
                    isEnabled: model.busy == nil
                ) { await send(opens: isOpen) }
                    .accessibilityIdentifier("crewDay.form.open")
            } else {
                PrimaryButton(title: model.step == .work ? "Next: prices" : "Next: preview", isEnabled: model.busy == nil) { model.next() }
                    .accessibilityIdentifier("crewDay.form.next")
            }
        }
        .environment(\.mainButtonKind, .business)
    }
}

/// "1. Work and time", "2. Prices", "3. Preview": where the form is, and the way back to a step already done.
struct CrewDaySteps: View {
    let step: CrewDayFormModel.Step
    let onBack: @MainActor (CrewDayFormModel.Step) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            Text("Step \(step.rawValue + 1) of \(CrewDayFormModel.Step.allCases.count): \(step.title)")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("crewDay.form.steps")
        } else {
            HStack(alignment: .top, spacing: Spacing.s2) {
                ForEach(CrewDayFormModel.Step.allCases, id: \.rawValue) { one in bar(one) }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("crewDay.form.steps")
        }
    }

    /// Only a step that is done is a button: a disabled one would be drawn too pale to read.
    @ViewBuilder private func bar(_ one: CrewDayFormModel.Step) -> some View {
        if one.rawValue < step.rawValue {
            Button { onBack(one) } label: { mark(one) }
                .buttonStyle(.plain)
                .accessibilityLabel("Step \(one.rawValue + 1), \(one.title)")
                .accessibilityValue("Done")
                .accessibilityHint("Goes back to it")
        } else {
            mark(one)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Step \(one.rawValue + 1), \(one.title)")
                .accessibilityValue(one == step ? "Current" : "Not yet")
        }
    }

    private func mark(_ one: CrewDayFormModel.Step) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Capsule()
                .fill(one.rawValue <= step.rawValue ? Theme.Color.businessSolid : Theme.Color.appBorderStrong)
                .frame(height: 5)
            Text("\(one.rawValue + 1). \(one.title)")
                .scaledFont(12.5, weight: one == step ? .semibold : .regular)
                .foregroundStyle(one == step ? Theme.Color.business : Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
        .contentShape(Rectangle())
    }
}
