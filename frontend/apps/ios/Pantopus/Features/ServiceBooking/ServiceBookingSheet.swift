//
//  ServiceBookingSheet.swift
//  Pantopus
//
//  "Online booking" on one of a business's services (business Wave C, behind
//  `public_scheduling`): the switch, what the customer pays when they book, what
//  they get back if they cancel, and whether the business says yes to each one.
//  The server answers what can be chosen and why something can't.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ServiceBookingModel {
    enum Phase: Equatable {
        case loading
        case ready
        case failed(message: String)
    }

    private(set) var phase: Phase = .loading
    var saved: ServiceBookingDTO?
    var isOn = false
    var pay: String?
    var depositText = ""
    var requiresApproval = false
    /// Where it is done.
    var place: String?
    /// What a customer who cancels gets back.
    var cancel: String?
    /// What was changed in what it needs; nil while nothing was.
    private var changedNeeds: [ServiceNeedDTO]?
    /// What else customers can do with it; nil without that part of the sheet.
    var ways: ServiceWaysDraft?
    var isSaving = false
    var error: String?
    /// The visits `error` is about: each opens that booking.
    var visits: [VisitInTheWayDTO] = []
    /// The server's sentence after a save, shown once.
    var note: String?
    /// That sentence, while the ways saved after it aren't yet.
    var heldNote: String?

    let businessId: String
    let itemId: String
    let api: APIClient

    init(businessId: String, itemId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.itemId = itemId
        self.api = api
    }

    func load() async {
        phase = .loading
        do {
            let answer: ServiceBookingResponse = try await api.request(
                ServiceBookingEndpoints.booking(businessId: businessId, itemId: itemId)
            )
            take(answer.booking)
            phase = .ready
        } catch {
            guard !Task.isCancelled else { return }
            phase = .failed(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load online booking."))
        }
    }

    private func take(_ booking: ServiceBookingDTO) {
        saved = booking
        isOn = booking.on
        pay = booking.pay
        depositText = booking.depositCents.map(QuoteDraft.typed) ?? ""
        requiresApproval = booking.requiresApproval
        place = booking.place
        cancel = booking.cancel
        changedNeeds = nil
        ways = booking.ways.map { ServiceWaysDraft($0, keeping: ways) }
    }

    /// What it needs of the business's rooms and equipment; nil from a server that doesn't know them.
    var needs: NeedsChoice? {
        get { saved?.needs.map { NeedsChoice(needs: $0, changed: changedNeeds) } }
        set {
            changedNeeds = newValue?.changed
            error = nil
        }
    }

    var refusal: ResourceRefusal? {
        error.map { ResourceRefusal(message: $0, visits: visits) }
    }

    /// Back from a page the sheet opened: the rooms and equipment may be others now. What was changed here stays.
    func comeBack() async {
        guard saved?.needs != nil, !isSaving, let answer: ServiceBookingResponse = try? await api.request(
            ServiceBookingEndpoints.booking(businessId: businessId, itemId: itemId)
        ), let now = answer.booking.needs, !isSaving else { return }
        saved?.needs = now
    }

    var canChange: Bool {
        saved?.canChange == true
    }

    /// Nothing here differs from what is saved: closing loses nothing.
    var isUntouched: Bool {
        bookingIsUntouched && ways?.isNew != true
    }

    var bookingIsUntouched: Bool {
        guard let saved else { return true }
        return isOn == saved.on && pay == saved.pay && depositText == saved.depositCents.map(QuoteDraft.typed) ?? ""
            && requiresApproval == saved.requiresApproval && place == saved.place && cancel == saved.cancel
            && needs?.isNew != true
    }

    /// Why customers can't book it: it can't be switched on yet, or it is on and the booking page is paused or off.
    var blocked: ServiceBookingDTO.Blocked? {
        saved?.blocked
    }

    /// The switch is off and stays off for now; one that is on always works.
    var cannotSwitchOn: Bool {
        saved?.on != true && saved?.blocked != nil
    }

    /// It is on and the booking page is paused or off: one button opens it again.
    var reopenLabel: String? {
        guard saved?.on == true, canChange else { return nil }
        switch saved?.blocked?.code {
        case "PAGE_PAUSED": return "Take bookings again"
        case "PAGE_OFF": return "Open bookings"
        default: return nil
        }
    }

    func reopen() async {
        guard !isSaving, reopenLabel != nil else { return }
        isSaving = true
        error = nil
        visits = []
        defer { isSaving = false }
        do {
            if saved?.blocked?.code == "PAGE_PAUSED" {
                _ = try await api.request(
                    SchedulingEndpoints.updateBookingPage(
                        owner: .business(id: businessId),
                        BookingPageUpdateRequest(isPaused: false)
                    ),
                    as: JSONValue.self
                )
            } else {
                _ = try await api.request(
                    ServiceBookingEndpoints.setBooking(
                        businessId: businessId,
                        itemId: itemId,
                        body: ServiceBookingRequest(on: true, pay: nil, depositCents: nil, requiresApproval: nil)
                    ),
                    as: ServiceBookingResponse.self
                )
            }
            let answer: ServiceBookingResponse = try await api.request(
                ServiceBookingEndpoints.booking(businessId: businessId, itemId: itemId)
            )
            // Only what opening changes; whatever else was picked here stays.
            saved = answer.booking
            ways = answer.booking.ways.map { ServiceWaysDraft($0, keeping: ways) }
        } catch {
            self.error = MoneyErrorBody.message(for: error, fallback: "Couldn't open bookings. Try again.")
        }
    }

    var asksDeposit: Bool {
        pay == "deposit"
    }

    /// Asked while the way to pay that is picked takes money when they book.
    var cancelChoices: [ServiceBookingDTO.PayChoice] {
        guard let saved, saved.payChoices.first(where: { $0.key == pay })?.asksCancel == true else { return [] }
        return saved.cancelChoices
    }

    /// The booking's own part of `save`.
    func saveBooking() async -> Bool {
        guard !isSaving, canChange else { return false }
        error = nil
        visits = []
        var deposit: Int?
        if isOn, asksDeposit {
            guard let cents = BusinessMoneyFormat.cents(fromDollars: depositText) else {
                error = "Enter the deposit as an amount, like 50 or 50.25."
                return false
            }
            deposit = cents
        }
        isSaving = true
        defer { isSaving = false }
        do {
            let answer: ServiceBookingResponse = try await api.request(ServiceBookingEndpoints.setBooking(
                businessId: businessId,
                itemId: itemId,
                // Switching off keeps every setting for next time.
                body: ServiceBookingRequest(
                    on: isOn,
                    pay: isOn ? pay : nil,
                    depositCents: deposit,
                    requiresApproval: isOn ? requiresApproval : nil,
                    place: isOn ? place : nil,
                    cancel: isOn && !cancelChoices.isEmpty ? cancel : nil,
                    // Only what the person chose: left out, it stays as it is.
                    needs: isOn && needs?.isNew == true ? needs?.value : nil
                )
            ))
            take(answer.booking)
            note = answer.note
            return true
        } catch {
            self.error = MoneyErrorBody.message(for: error, fallback: "Couldn't save this. Try again.")
            visits = ResourceRefusal.visits(in: error)
            return false
        }
    }
}

struct ServiceBookingSheet: View {
    let serviceName: String
    let onClose: @MainActor () -> Void
    /// Where what one of its ways lacks is mended, and whether the service under this has changes of its own.
    let fixes: ServiceWayFixes
    let hasUnsavedService: Bool

    @State private var model: ServiceBookingModel
    /// What was opened from the sheet, over it: a booking, or the business's rooms and equipment.
    @State private var path: [SchedulingRoute] = []
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The sheet's width, for the settings in two columns on a wide sheet.
    @State private var width: CGFloat = 0

    init(
        businessId: String,
        itemId: String,
        serviceName: String,
        fixes: ServiceWayFixes = ServiceWayFixes(),
        hasUnsavedService: Bool = false,
        onClose: @escaping @MainActor () -> Void
    ) {
        self.fixes = fixes
        self.hasUnsavedService = hasUnsavedService
        self.serviceName = serviceName
        self.onClose = onClose
        _model = State(initialValue: ServiceBookingModel(businessId: businessId, itemId: itemId))
    }

    var body: some View {
        BusinessSheetStack(path: $path, businessId: model.businessId, onReturn: model.comeBack) {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("Online booking")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Cancel", action: onClose)
                            .disabled(model.isSaving)
                            .accessibilityIdentifier("serviceBookingSheet.cancel")
                    }
                }
        }
        .keepsTypedWords(!model.isUntouched, isBusy: model.isSaving)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .presentationDragIndicator(.visible)
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("serviceBookingSheet")
        .closesOnEscape("Cancel", enabled: path.isEmpty && !model.isSaving && model.isUntouched, perform: onClose)
        .task { await model.load() }
        .alert(
            "Saved",
            isPresented: Binding(get: { model.note != nil }, set: { if !$0 { model.note = nil } }),
            presenting: model.note
        ) { _ in
            Button("OK", action: onClose)
        } message: { Text($0) }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            VStack(spacing: Spacing.s0) {
                // Where the form of a service that takes bookings will be: its switch, and payment beside it on a wide
                // sheet, else under it in the form's 640 pt column.
                WideColumns {
                    Shimmer(height: 64, cornerRadius: Radii.lg)
                        .placeColumn(.leading, order: 0)
                    Shimmer(height: 180, cornerRadius: Radii.lg)
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
            .frame(maxWidth: WideLayout.splits(width: width, dynamicTypeSize: typeSize) ? .infinity : 640)
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading online booking")
        case let .failed(message):
            ErrorState(message: message) { await model.load() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .ready:
            form
        }
    }

    private var form: some View {
        ScrollView {
            // On a wide sheet: the service, its switch and where it's done in one column, payment, cancelling and
            // approval beside them. Elsewhere one column, in this order, as on a phone.
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text(serviceName)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    onSwitch
                    if let blocked = model.blocked {
                        blockedNote(blocked)
                    }
                    if model.isOn, let choices = model.saved?.placeChoices, !choices.isEmpty {
                        list("Where it's done", choices, picked: $model.place, group: "where")
                    }
                    if let ways = Binding($model.ways) {
                        ServiceWaysPanels(
                            draft: ways,
                            isSaving: model.isSaving,
                            hasUnsaved: hasUnsavedService || !model.isUntouched,
                            fixes: fixes
                        )
                    }
                }
                .placeColumn(.leading, order: 0)
                if model.isOn {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        payment
                        if !model.cancelChoices.isEmpty {
                            list("If they cancel", model.cancelChoices, picked: $model.cancel, group: "cancel")
                        }
                        approval
                        if let needs = model.needs { needsPanel(needs) }
                    }
                    // In one column the stack's gap; beside the other column it is left out.
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
            }
            .disabled(!model.canChange)
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
            // Two columns only with booking on; off (or blocked), the switch alone keeps the 640 pt column.
            .frame(maxWidth: WideLayout.splits(width: width, dynamicTypeSize: typeSize) && model.isOn ? .infinity : 640)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if model.canChange {
                RefusableSendBar(
                    title: "Save",
                    refusal: model.refusal,
                    isSending: model.isSaving,
                    isEnabled: true,
                    identifier: "serviceBookingSheet",
                    onVisit: { path.append(.bookingDetail(owner: .business(id: model.businessId), bookingId: $0)) },
                    action: {
                        Keyboard.close()
                        if await model.save(), model.note == nil { onClose() }
                    }
                )
            }
        }
    }

    private var onSwitch: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Toggle(isOn: $model.isOn) {
                Text("Allow online booking")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.business)
            .disabled(model.cannotSwitchOn)
            .accessibilityIdentifier("serviceBookingSheet.on")
            if let hours = model.saved?.hoursText {
                Text(hours)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .quotePanel()
    }

    private var payment: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("When they book, they pay")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(model.saved?.payChoices ?? []) { choice in
                row(choice, isPicked: model.pay == choice.key, group: "pay") { model.pay = choice.key }
                if choice.key == "deposit", model.asksDeposit {
                    PantopusTextField(
                        "Deposit",
                        text: $model.depositText,
                        placeholder: "0.00",
                        keyboardType: .decimalPad,
                        identifier: "serviceBookingSheet.deposit",
                        leadingText: "$"
                    )
                }
            }
        }
        .quotePanel()
    }

    private func list(
        _ title: String,
        _ choices: [ServiceBookingDTO.PayChoice],
        picked: Binding<String?>,
        group: String
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(choices) { choice in
                row(choice, isPicked: picked.wrappedValue == choice.key, group: group) { picked.wrappedValue = choice.key }
            }
        }
        .quotePanel()
    }

    private func blockedNote(_ blocked: ServiceBookingDTO.Blocked) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(blocked.text)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let label = model.reopenLabel {
                Button { Task { await model.reopen() } } label: {
                    Text(label)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                        .pointerHighlight(outset: Spacing.s1)
                        .hitArea(horizontal: 4, vertical: 12)
                }
                .buttonStyle(.plain)
                .disabled(model.isSaving)
                .accessibilityIdentifier("serviceBookingSheet.reopen")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("serviceBookingSheet.blocked")
    }

    private func row(
        _ choice: ServiceBookingDTO.PayChoice,
        isPicked: Bool,
        group: String,
        pick: @escaping @MainActor () -> Void
    ) -> some View {
        Button { pick() } label: {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                Icon(
                    isPicked ? .checkCircle : .circle,
                    size: 18,
                    color: isPicked ? Theme.Color.business : Theme.Color.appTextMuted
                )
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(choice.label)
                        .scaledFont(15)
                        .foregroundStyle(choice.available ? Theme.Color.appText : Theme.Color.appTextMuted)
                    if let words = choice.available ? choice.detail : choice.whyNot {
                        Text(words)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerRowHover(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .disabled(!choice.available)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
        .accessibilityIdentifier("serviceBookingSheet.\(group).\(choice.key)")
    }

    private func needsPanel(_ needs: NeedsChoice) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("What it needs")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ServiceNeedsPicker(choice: Binding(get: { needs }, set: { model.needs = $0 }), isEnabled: model.canChange) {
                path.append(.businessResources(owner: .business(id: model.businessId)))
            }
        }
        .quotePanel()
    }

    private var approval: some View {
        Toggle(isOn: $model.requiresApproval) {
            Text("I say yes to each booking first")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
        }
        .tint(Theme.Color.business)
        .quotePanel()
        .accessibilityIdentifier("serviceBookingSheet.approval")
    }
}
