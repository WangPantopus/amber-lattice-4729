//
//  ServiceNeedsSheet.swift
//  Pantopus
//
//  "What it needs" of one service, over its editor and saved on its own. Whoever
//  can't change the business's services reads it.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ServiceNeedsModel {
    let businessId: String
    private let eventTypeId: String
    private let client: APIClient

    var choice: NeedsChoice {
        didSet { if choice.changed != oldValue.changed { refusal = nil } }
    }

    /// The server said this person may not change the business's services.
    private(set) var isLocked = false
    private(set) var isSaving = false
    private(set) var refusal: ResourceRefusal?

    init(businessId: String, eventTypeId: String, needs: ServiceNeedsDTO, isClass: Bool, client: APIClient = .shared) {
        self.businessId = businessId
        self.eventTypeId = eventTypeId
        self.client = client
        choice = NeedsChoice(needs: needs, isClass: isClass)
    }

    /// Only a real answer locks it; the server checks the save all the same.
    func readAccess() async {
        let may = await BusinessCatalogRights.mayEditServices(of: .business(id: businessId), client: SchedulingClient(client: client))
        isLocked = may == false
    }

    /// Back from the rooms: they are read again, and what was chosen here stays.
    func comeBack() async {
        guard !isSaving, let answer: EventTypeDetailResponse = try? await client.request(
            SchedulingEndpoints.getEventType(owner: .business(id: businessId), id: eventTypeId)
        ), let now = answer.needs, !isSaving else { return }
        choice.needs = now
    }

    /// What is saved now; nil when it was refused.
    func save() async -> ServiceNeedsDTO? {
        guard !isSaving, !isLocked, choice.isNew else { return nil }
        isSaving = true
        refusal = nil
        defer { isSaving = false }
        do {
            let answer: ServiceNeedsResponse = try await client.request(
                BusinessResourceEndpoints.setNeeds(businessId: businessId, eventTypeId: eventTypeId, needs: choice.value)
            )
            return answer.needs
        } catch {
            refusal = ResourceRefusal(error)
            return nil
        }
    }
}

struct ServiceNeedsSheet: View {
    let onSaved: @MainActor (ServiceNeedsDTO) -> Void
    let onClose: @MainActor () -> Void

    @State private var model: ServiceNeedsModel
    @State private var path: [SchedulingRoute] = []

    init(
        businessId: String,
        eventTypeId: String,
        needs: ServiceNeedsDTO,
        isClass: Bool,
        onSaved: @escaping @MainActor (ServiceNeedsDTO) -> Void,
        onClose: @escaping @MainActor () -> Void
    ) {
        self.onSaved = onSaved
        self.onClose = onClose
        _model = State(initialValue: ServiceNeedsModel(
            businessId: businessId, eventTypeId: eventTypeId, needs: needs, isClass: isClass
        ))
    }

    private var holdsChoice: Bool {
        model.choice.isNew
    }

    var body: some View {
        BusinessSheetStack(path: $path, businessId: model.businessId, onReturn: model.comeBack) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if model.isLocked {
                        Text("Your role can see this but not change it.")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    ServiceNeedsPicker(choice: $model.choice, isEnabled: !model.isLocked && !model.isSaving) {
                        path.append(.businessResources(owner: .business(id: model.businessId)))
                    }
                }
                .quotePanel()
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.Color.appBg)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !model.isLocked, model.choice.needs.available { saveBar }
            }
            .navigationTitle("What it needs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onClose)
                        .disabled(model.isSaving)
                        .accessibilityIdentifier("serviceNeeds.cancel")
                }
            }
        }
        .keepsTypedWords(holdsChoice, isBusy: model.isSaving)
        .presentationDragIndicator(.visible)
        .presentationSizingPageOnIPad()
        .closesOnEscape("Cancel", enabled: path.isEmpty && !model.isSaving && !holdsChoice, perform: onClose)
        .task { await model.readAccess() }
    }

    private var saveBar: some View {
        RefusableSendBar(
            title: "Save",
            refusal: model.refusal,
            isSending: model.isSaving,
            isEnabled: model.choice.isNew,
            identifier: "serviceNeeds",
            onVisit: { path.append(.bookingDetail(owner: .business(id: model.businessId), bookingId: $0)) },
            action: {
                guard let saved = await model.save() else { return }
                onSaved(saved)
                onClose()
            }
        )
    }
}
