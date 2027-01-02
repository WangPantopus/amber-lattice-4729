//
//  BusinessResourceSheet.swift
//  Pantopus
//
//  Adds a room or a piece of equipment, or changes one: its name, what it is,
//  how many there are and where. What needs it, and the visits in the way of a
//  change, open over it.
//

import SwiftUI

struct BusinessResourceSheet: View {
    private typealias Choice = BusinessResourceListDTO.Kind

    let model: BusinessResourcesViewModel
    let onClose: @MainActor () -> Void

    @State private var draft: ResourceDraft
    @State private var path: [SchedulingRoute] = []
    @State private var asksRemoval = false

    init(model: BusinessResourcesViewModel, one: BusinessResourceDTO?, onClose: @escaping @MainActor () -> Void) {
        self.model = model
        self.onClose = onClose
        _draft = State(initialValue: one.map { ResourceDraft($0) } ?? ResourceDraft(in: model.list))
    }

    var body: some View {
        BusinessSheetStack(path: $path, businessId: model.businessId, onReturn: model.load) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    fields
                    if let id = draft.one?.id, let now = model.list?.resources.first(where: { $0.id == id }) { about(now) }
                }
                .disabled(model.isSaving)
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .safeAreaInset(edge: .bottom, spacing: 0) { saveBar }
            .navigationTitle(draft.one?.name ?? "Add a room or equipment")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onClose)
                        .disabled(model.isSaving)
                        .accessibilityIdentifier("businessResource.cancel")
                }
            }
        }
        .keepsTypedWords(draft.holdsWork, isBusy: model.isSaving)
        .presentationDragIndicator(.visible)
        .presentationSizingPageOnIPad()
        .closesOnEscape("Cancel", enabled: path.isEmpty && !model.isSaving && !draft.holdsWork, perform: onClose)
        .onAppear { model.forgetRefusal() }
        .onChange(of: draft) { model.forgetRefusal() }
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            PantopusTextField("Name", text: $draft.name, placeholder: "Treatment room", identifier: "businessResource.name")
            choice("What it is", model.list?.kinds ?? [], picked: $draft.kind, identifier: "kind")
            LabeledStepper(
                title: "How many you have",
                caption: "Count only what is the same. Give a different room its own name.",
                value: $draft.count,
                range: 1...max(model.list?.maxCount ?? 1, draft.count)
            ) { "\($0)" }
                .accessibilityIdentifier("businessResource.count")
            if let places {
                choice(
                    "Where it is",
                    places,
                    picked: Binding(get: { draft.placeId ?? "" }, set: { draft.placeId = $0 }),
                    identifier: "place"
                )
            }
        }
        .quotePanel()
    }

    /// Asked only where there is a choice; one at a place that is closed now says so, and can be moved.
    private var places: [Choice]? {
        let open = (model.list?.places ?? []).map { Choice(key: $0.id, label: $0.name) }
        guard let here = draft.one?.locationId, !open.contains(where: { $0.key == here }) else {
            return open.count > 1 ? open : nil
        }
        return open.isEmpty ? nil : [Choice(key: here, label: "A place you closed")] + open
    }

    /// The label over its menu, so that neither runs into the other in very large text.
    private func choice(
        _ label: String,
        _ choices: [Choice],
        picked: Binding<String>,
        identifier: String
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(label)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityHidden(true)
            Picker(label, selection: picked) {
                ForEach(choices, id: \.key) { Text($0.label).tag($0.key) }
            }
            .pickerStyle(.menu)
            .labelsHidden()
            .tint(Theme.Color.business)
            .accessibilityIdentifier("businessResource.\(identifier)")
        }
    }

    /// The services that need it, the visits that hold it, and the way to take it off the list, which asks first.
    private func about(_ one: BusinessResourceDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !one.neededBy.isEmpty {
                Text("Needed by")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                ForEach(one.neededBy) { service in
                    link(service.name, color: Theme.Color.primaryInk) {
                        path.append(.eventTypeEditor(owner: model.owner, eventTypeId: service.id))
                    }
                    .accessibilityIdentifier("businessResource.service.\(service.id)")
                }
            }
            if one.comingVisits > 0 {
                Text(one.comingVisits == 1 ? "1 visit to come holds it." : "\(one.comingVisits) visits to come hold it.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            link("Remove", color: Theme.Color.error) { asksRemoval = true }
                .accessibilityIdentifier("businessResource.remove")
                .alert("Remove \(one.name)?", isPresented: $asksRemoval) {
                    Button("Remove", role: .destructive) {
                        Task { if await model.remove(one) { onClose() } }
                    }
                    Button("Keep it", role: .cancel) {}
                } message: {
                    Text("It leaves your list. Visits already booked stay booked.")
                }
        }
        .quotePanel()
    }

    private func link(_ words: String, color: Color, action: @escaping @MainActor () -> Void) -> some View {
        Button { action() } label: {
            Text(words)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(color)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
    }

    private var saveBar: some View {
        RefusableSendBar(
            title: draft.one == nil ? "Add" : "Save",
            refusal: model.refusal,
            isSending: model.isSaving,
            isEnabled: draft.canSave,
            identifier: "businessResource",
            onVisit: { path.append(.bookingDetail(owner: model.owner, bookingId: $0)) },
            action: {
                Keyboard.close()
                if await model.save(draft) { onClose() }
            }
        )
    }
}
