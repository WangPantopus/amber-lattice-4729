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
        case .remaining: "Fill my remaining schedule"
        case .repeating: "Repeat this route"
        case .blank, .request: "Create a Crew Day"
        }
    }

    private var line: String {
        if model.isOpenDay {
            return "The street, date and hours stay as homes agreed to them. To move the day, use Move for rain. "
                + "Homes that reserved keep their prices."
        }
        return model.start == .remaining
            ? "Offer nearby homes the time you have left that day. Your existing customer stays private."
            : "One street, one date, one invitation. Homes see the offer; each one books privately."
    }

    /// The street this day is for: who hears when it opens, and what they said.
    private func asked(_ list: CrewDayListDTO) -> String? {
        guard case let .request(id) = model.start else { return nil }
        return list.requests.first { $0.id == id }?.setupNote
    }

    var body: some View {
        Group {
            if let list = model.list {
                form(list)
            } else {
                VStack(spacing: Spacing.s0) {
                    ContentDetailTopBar(title: title, onBack: onBack, action: nil, scalesType: true)
                    CrewDayPhaseNote(phase: model.phase, gone: "This Crew Day can't be changed") { await model.load() }
                }
            }
        }
        .task { await model.load() }
        // What was missing is said again at the next press, not while it is being put right.
        .onChange(of: model.draft) { model.problem = nil }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.form")
    }

    private func form(_ list: CrewDayListDTO) -> some View {
        FormShell(
            title: title,
            leading: .back,
            rightActionLabel: nil,
            isValid: true,
            isDirty: model.isDirty,
            isSaving: model.busy != nil,
            onClose: onBack,
            onCommit: commit,
            content: {
                CrewDayWords(text: line, isQuiet: true).padding(.horizontal, Spacing.s4)
                if let asked = asked(list) {
                    CrewDayPanel(identifier: "crewDay.form.asked") { CrewDayWords(text: asked) }.padding(.horizontal, Spacing.s4)
                }
                CrewDayFormSections(model: model, list: list)
                CrewDayWords(
                    text: "Homes can cancel free any time before you start the work. Their card is held 24 to 48 hours before, and "
                        + "charged after they've seen the work.",
                    isQuiet: true
                )
                .padding(.horizontal, Spacing.s4)
                if model.editing == nil {
                    CrewDayQuietButton(title: "Save as a draft", isBusy: model.busy == "draft") { Task { await send(opens: false) } }
                        .disabled(model.busy != nil)
                        .accessibilityIdentifier("crewDay.form.draft")
                }
            },
            stickyBottom: { AnyView(buttons) }
        )
        .livePreview {
            CrewDayPanel(title: "What homes will see") { CrewDayOfferPreview(offer: model.preview) }
        }
        .crewDayShowsPartsAtTop()
        .sheet(isPresented: $model.isLooking) { look }
    }

    private func commit() {
        if model.editing == nil { model.look() } else { Task { await send(opens: false) } }
    }

    private func send(opens: Bool) async {
        guard let id = await model.send(opens: opens) else { return }
        // A changed day is right under this form; a new one takes the form's place.
        if model.editing == nil { open(.replacing(.crewDay(businessId: model.businessId, dayId: id))) } else { onBack() }
    }

    private var buttons: some View {
        VStack(spacing: Spacing.s2) {
            CrewDayProblemNote(text: model.problem)
            if model.editing != nil {
                PrimaryButton(title: "Save changes", isLoading: model.busy != nil) { await send(opens: false) }
                    .accessibilityIdentifier("crewDay.form.save")
            } else {
                PrimaryButton(title: "See what homes will see", isEnabled: model.busy == nil) { model.look() }
                    .accessibilityIdentifier("crewDay.form.look")
            }
        }
        .padBottomActionWidth()
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
        .environment(\.mainButtonKind, .business)
    }

    private var look: some View {
        CrewDaySheet(
            title: "What homes will see",
            line: "Nobody sees it until you open it.",
            closes: "Close",
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: model.keepEditing
        ) {
            CrewDayPanel { CrewDayOfferPreview(offer: model.preview) }
            PrimaryButton(title: "Open for booking", isLoading: model.busy == "open") { await send(opens: true) }
                .accessibilityIdentifier("crewDay.form.open")
            GhostButton(title: "Keep editing", isEnabled: model.busy == nil) { model.isLooking = false }
        }
        .environment(\.mainButtonKind, .business)
    }
}
