//
//  DispatchAccessSheet.swift
//  Pantopus
//
//  How the business gets in, added or changed once a job is booked (Track A Sub-Wave 2A): the kind, and a note shown to
//  it only from a day before the job until a day after (D2-INV-2).
//

import SwiftUI

/// Adding or changing how the business gets in, once booked.
struct DispatchAccessSheet: View {
    let model: DispatchDetailModel
    let business: String?
    let onClose: @MainActor () -> Void
    @State private var kind: DispatchAccessKind = .personPresent
    @State private var note = ""
    @State private var problem: String?
    @FocusState private var typing: Bool

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 540

    /// Picked or typed here and not saved.
    private var hasChanges: Bool {
        let saved = model.dispatch?.access
        return kind != saved?.kind.flatMap(DispatchAccessKind.init) ?? .personPresent || note != saved?.instructions ?? ""
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    DispatchPanel(identifier: "dispatch.access") {
                        Picker("How will they get in?", selection: $kind) {
                            ForEach(DispatchAccessKind.allCases) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.inline)
                        .accessibilityIdentifier("dispatch.access.kind")
                        TextField(kind.hint, text: $note, axis: .vertical)
                            .scaledFont(15)
                            .lineLimit(2...5)
                            .focused($typing)
                            .padding(Spacing.s3)
                            .typesInFieldOnTap($typing)
                            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                            .accessibilityIdentifier("dispatch.access.note")
                        DispatchNote(
                            text: "Shown to \(business ?? "them") only from a day before the job until a day after, then wiped.",
                            icon: .keyRound
                        )
                    }
                    if let problem {
                        DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("How to get in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onClose)
                        .disabled(model.working != nil)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Save") {
                        Task {
                            problem = await model.setAccess(kind: kind.rawValue, note: note)
                            if problem == nil { onClose() }
                        }
                    }
                    .disabled(model.working != nil)
                    .accessibilityIdentifier("dispatch.access.save")
                }
            }
        }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        // While it is being saved it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(hasChanges, isBusy: model.working != nil)
        .closesOnEscape("Cancel", enabled: !hasChanges && model.working == nil, perform: onClose)
        .onAppear {
            if let raw = model.dispatch?.access?.kind, let known = DispatchAccessKind(rawValue: raw) { kind = known }
            note = model.dispatch?.access?.instructions ?? ""
        }
    }
}
