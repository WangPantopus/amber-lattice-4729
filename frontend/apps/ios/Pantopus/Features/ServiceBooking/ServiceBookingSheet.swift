//
//  ServiceBookingSheet.swift
//  Pantopus
//
//  "Online booking" on one of a business's services (business Wave C, behind
//  `public_scheduling`): the switch, what the customer pays when they book,
//  and whether the business says yes to each one. The server answers what can
//  be chosen and why something can't.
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
    private(set) var saved: ServiceBookingDTO?
    var isOn = false
    var pay: String?
    var depositText = ""
    var requiresApproval = false
    private(set) var isSaving = false
    private(set) var error: String?
    /// The server's sentence after a save, shown once.
    var note: String?

    let businessId: String
    private let itemId: String
    private let api: APIClient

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
    }

    var canChange: Bool {
        saved?.canChange == true
    }

    /// Why customers can't book it: it can't be switched on yet, or it is on and the booking page is paused or off.
    var blocked: ServiceBookingDTO.Blocked? {
        saved?.blocked
    }

    /// The switch is off and stays off for now; one that is on always works.
    var cannotSwitchOn: Bool {
        saved?.on != true && saved?.blocked != nil
    }

    var asksDeposit: Bool {
        pay == "deposit"
    }

    /// True when it is saved (the sheet closes).
    func save() async -> Bool {
        guard !isSaving, canChange else { return false }
        error = nil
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
                    requiresApproval: isOn ? requiresApproval : nil
                )
            ))
            take(answer.booking)
            note = answer.note
            return true
        } catch {
            self.error = MoneyErrorBody.message(for: error, fallback: "Couldn't save this. Try again.")
            return false
        }
    }
}

struct ServiceBookingSheet: View {
    let serviceName: String
    let onClose: @MainActor () -> Void

    @State private var model: ServiceBookingModel

    init(businessId: String, itemId: String, serviceName: String, onClose: @escaping @MainActor () -> Void) {
        self.serviceName = serviceName
        self.onClose = onClose
        _model = State(initialValue: ServiceBookingModel(businessId: businessId, itemId: itemId))
    }

    var body: some View {
        NavigationStack {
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
        .interactiveDismissDisabled(model.isSaving)
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("serviceBookingSheet")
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
            VStack(spacing: Spacing.s4) {
                Shimmer(height: 64, cornerRadius: Radii.lg)
                Shimmer(height: 180, cornerRadius: Radii.lg)
                Spacer()
            }
            .padding(Spacing.s4)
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
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text(serviceName)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                onSwitch
                if let blocked = model.blocked {
                    Text(blocked.text)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(Spacing.s3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .accessibilityIdentifier("serviceBookingSheet.blocked")
                }
                if model.isOn {
                    payment
                    approval
                }
            }
            .disabled(!model.canChange)
            .padding(Spacing.s4)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if model.canChange {
                QuoteSendBar(
                    title: "Save",
                    error: model.error,
                    isSending: model.isSaving,
                    isEnabled: true,
                    identifier: "serviceBookingSheet"
                ) {
                    Keyboard.close()
                    if await model.save(), model.note == nil { onClose() }
                }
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
                row(choice)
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

    private func row(_ choice: ServiceBookingDTO.PayChoice) -> some View {
        let isPicked = model.pay == choice.key
        return Button { model.pay = choice.key } label: {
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
        }
        .buttonStyle(.plain)
        .disabled(!choice.available)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
        .accessibilityIdentifier("serviceBookingSheet.pay.\(choice.key)")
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
