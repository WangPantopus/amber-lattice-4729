//
//  StorefrontSettingsSheet.swift
//  Pantopus
//
//  How a business takes orders (Wave D): on or off, how people pay, the pay-at-pickup limit, how long an order takes,
//  sales tax, what to tell people about picking up, and a text when an order waits. Someone who may not change a part
//  sees it as it is.
//

import SwiftUI

@MainActor
struct StorefrontSettingsSheet: View {
    let settings: CommerceSettingsDTO
    /// The shop's own delivery, on a page of its own.
    @State private var delivery: DeliverySettingsModel
    @State private var showsDelivery = false
    /// And what it ships, beside it.
    @State private var shipping: ShippingSettingsModel
    @State private var showsShipping = false
    let onOpenPayments: (@MainActor () -> Void)?
    /// The sentence of a refusal, or nil when it was saved.
    let onSave: @MainActor (CommerceSettingsPatch) async -> String?
    @State private var takesOrders: Bool
    @State private var takesCards: Bool
    @State private var takesPickupPay: Bool
    @State private var cap: String
    @State private var prep: Int
    @State private var wait: Int
    @State private var tax: String
    @State private var instructions: String
    @State private var acceptsByItself: Bool
    @State private var texts: Bool
    @State private var phone: String
    /// Nil on a server without pickup on a later day.
    @State private var schedule: ScheduledPickupSettings?
    /// Nil on a server that doesn't bring orders out to the car.
    @State private var carSide: CarSideSettings?
    /// What each location says for itself; empty for a shop with one.
    @State private var locationWords: [LocationWordsDTO]
    /// As they were when the sheet opened: the settings under it are read again, and what a colleague saved meanwhile isn't changed here.
    @State private var wordsBefore: [LocationWordsDTO]
    @State private var takesTableRequests: Bool
    @State private var error: String?
    /// Counted, so that the same refusal twice is shown twice.
    @State private var refusals = 0
    @State private var isSaving = false
    /// The sheet's width, for the two forms side by side.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(
        businessId: String,
        settings: CommerceSettingsDTO,
        onOpenPayments: (@MainActor () -> Void)?,
        onSave: @escaping @MainActor (CommerceSettingsPatch) async -> String?
    ) {
        self.settings = settings
        _delivery = State(initialValue: DeliverySettingsModel(businessId: businessId))
        _shipping = State(initialValue: ShippingSettingsModel(businessId: businessId))
        self.onOpenPayments = onOpenPayments
        self.onSave = onSave
        _takesOrders = State(initialValue: settings.orderingEnabled)
        _takesCards = State(initialValue: settings.prepaidEnabled)
        _takesPickupPay = State(initialValue: settings.payAtPickupEnabled)
        _cap = State(initialValue: CatalogPrice.dollarsText(settings.payAtPickupCapCents))
        _prep = State(initialValue: settings.defaultPrepMinutes)
        _wait = State(initialValue: settings.acceptTimeoutMinutes)
        _tax = State(initialValue: Self.percentText(settings.taxRateBps))
        _instructions = State(initialValue: settings.pickupInstructions ?? "")
        _acceptsByItself = State(initialValue: settings.autoAcceptPrepaid)
        _texts = State(initialValue: settings.smsAlertEnabled)
        _phone = State(initialValue: settings.smsAlertPhone ?? "")
        _schedule = State(initialValue: settings.scheduledPickup)
        _carSide = State(initialValue: settings.carSide)
        _locationWords = State(initialValue: settings.locationWords)
        _wordsBefore = State(initialValue: settings.locationWords)
        _takesTableRequests = State(initialValue: settings.tableRequestsOff != true)
    }

    /// A sheet wide enough for two forms side by side (the shared rule).
    private var isWide: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                forms.onChange(of: refusals) { _, _ in showProblem(with: proxy) }
            }
            .tint(Theme.Color.business)
            .navigationTitle("Storefront settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(settings.canEdit ? "Cancel" : "Done") { dismiss() }.disabled(isSaving)
                }
                if settings.canEdit {
                    ToolbarItem(placement: .confirmationAction) {
                        if isSaving {
                            ProgressView()
                        } else {
                            Button("Save") { Task { await save() } }
                                .accessibilityIdentifier("storefrontSettings.save")
                        }
                    }
                }
            }
            .navigationDestination(item: $showsDelivery.asPage) { _ in
                DeliverySettingsPage(model: delivery).pushedPage("delivery")
            }
            .onChange(of: showsDelivery) { _, isShown in if !isShown { delivery.leave() } }
            .task { await delivery.look() }
            .shippingSettingsPage(isShown: $showsShipping, model: shipping)
        }
        // Those pages ask before they drop something: a phone's swipe down, which asks nothing, waits for that.
        .keepsTypedWords(!isUntouched, isBusy: isSaving || pagesHoldWork)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("storefrontSettings")
        // Cancel drops a change without asking, so Esc is Cancel only while everything is as it was.
        .closesOnEscape(settings.canEdit ? "Cancel" : "Done", enabled: !isSaving && isUntouched && !isOnItsOwnPage) { dismiss() }
        .sendsOnCommandReturn("Save", enabled: settings.canEdit && !isOnItsOwnPage, isSending: isSaving) { Task { await save() } }
    }

    private var mainForm: some View {
        Form {
            ordering
            paying
            if !isWide {
                answering
                gettingReady
                later
            }
            salesTax
            if !isWide { texting }
            tables
            if let error, !isWide || !Self.saidBeside.contains(error) { problem(error) }
        }
    }

    private var besideForm: some View {
        Form {
            answering
            gettingReady
            later
            if error == CarSideSection.parkMissing { problem(CarSideSection.parkMissing) }
            texting
            // Under the number it is about, not at the foot of the other form.
            if error == Self.phoneMissing { problem(Self.phoneMissing) }
        }
    }

    private func problem(_ words: String) -> some View {
        Section { StorefrontNotice(icon: .alertCircle, text: words, tone: .error).id(Self.problemID) }
            .listRowInsets(EdgeInsets())
    }

    private var gettingReady: some View {
        Section("Getting it ready") {
            Stepper("Usually ready in \(prep) min", value: $prep, in: 5...240, step: 5)
                .accessibilityIdentifier("storefrontSettings.prep")
            TextField("Where to pick up: \u{201C}Left counter, under the sign\u{201D}", text: $instructions, axis: .vertical)
                .lineLimit(2...4)
                .onChange(of: instructions) { _, new in if new.count > 300 { instructions = String(new.prefix(300)) } }
                .accessibilityIdentifier("storefrontSettings.instructions")
            privateStreet
            BusinessLocationWords(
                field: \.pickup,
                about: "Where to pick up",
                tag: "pickup",
                shop: instructions,
                places: $locationWords,
                canEdit: settings.canEdit
            )
        }
        .disabled(!settings.canEdit)
    }

    @ViewBuilder private var later: some View {
        if let schedule {
            ScheduledPickupSection(
                schedule: Binding(get: { schedule }, set: { self.schedule = $0 }),
                canEdit: settings.canEdit
            )
        }
        if let carSide {
            CarSideSection(
                side: Binding(get: { carSide }, set: { self.carSide = $0 }), places: $locationWords, canEdit: settings.canEdit
            )
        }
        OwnWaysRows(delivery: delivery, shipping: shipping, showsDelivery: $showsDelivery, showsShipping: $showsShipping)
    }

    private var salesTax: some View {
        Section {
            HStack {
                Text("Sales tax")
                Spacer()
                TextField("0", text: $tax)
                    .keyboardType(.decimalPad)
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 90)
                    .accessibilityLabel("Sales tax percent")
                    .accessibilityIdentifier("storefrontSettings.tax")
                Text("%")
            }
            .disabled(!settings.canEditMoney || !settings.canEdit)
        } footer: {
            Text("Added to orders and paid to you in full. You send it to your state.")
        }
    }

    private var paying: some View {
        Section {
            Toggle("Card and Apple Pay", isOn: $takesCards)
                .disabled(!settings.canEditMoney || !settings.canEdit)
                .accessibilityIdentifier("storefrontSettings.cards")
            if takesCards, !settings.payoutReady {
                if let onOpenPayments, settings.canEditMoney {
                    Button("Set up payouts to take cards") {
                        dismiss()
                        onOpenPayments()
                    }
                    .accessibilityIdentifier("storefrontSettings.payouts")
                } else {
                    Text("Cards start once the owner sets up payouts.")
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            if takesCards, settings.payoutReady {
                Toggle("Accept card orders automatically", isOn: $acceptsByItself)
                    .disabled(!settings.canEditMoney || !settings.canEdit)
                    .accessibilityIdentifier("storefrontSettings.autoAccept")
            }
            Toggle("Pay at pickup", isOn: $takesPickupPay)
                .disabled(!settings.canEdit)
                .accessibilityIdentifier("storefrontSettings.payAtPickup")
            if takesPickupPay {
                HStack {
                    Text("Pay at pickup up to")
                    Spacer()
                    Text("$")
                    TextField("50", text: $cap)
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .fixedSize()
                        .accessibilityLabel("Most an order paid at pickup can be, in dollars")
                        .accessibilityIdentifier("storefrontSettings.cap")
                }
                .disabled(!settings.canEdit)
            }
        } header: {
            Text("How people pay")
        } footer: {
            Text(payFooter)
        }
    }

    // MARK: - Saving

    private static let phoneMissing = "Enter the phone number for the texts."
    /// On a wide sheet these stand under the field they are about, not at the foot of the other form.
    private static let saidBeside: Set<String> = [phoneMissing, CarSideSection.parkMissing]
    private static let problemID = "storefrontSettings.problem"

    private func save() async {
        guard let patch = changes() else {
            refusals += 1
            return
        }
        guard patch != CommerceSettingsPatch() else {
            dismiss()
            return
        }
        Keyboard.close()
        isSaving = true
        error = await onSave(patch)
        isSaving = false
        if error == nil { dismiss() } else { refusals += 1 }
    }

    /// Only what changed, so a member who may change some of it isn't refused for the rest. Nil when something typed
    /// can't be saved; `error` says what.
    private func changes() -> CommerceSettingsPatch? {
        var patch = CommerceSettingsPatch()
        patch.orderingEnabled = changed(takesOrders, from: settings.orderingEnabled)
        patch.prepaidEnabled = changed(takesCards, from: settings.prepaidEnabled)
        patch.payAtPickupEnabled = changed(takesPickupPay, from: settings.payAtPickupEnabled)
        patch.autoAcceptPrepaid = changed(acceptsByItself, from: settings.autoAcceptPrepaid)
        patch.defaultPrepMinutes = changed(prep, from: settings.defaultPrepMinutes)
        patch.acceptTimeoutMinutes = changed(wait, from: settings.acceptTimeoutMinutes)
        let words = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
        patch.pickupInstructions = changed(words, from: settings.pickupInstructions ?? "")
        if takesPickupPay {
            guard let cents = CatalogPrice.cents(cap), (1000...20000).contains(cents) else {
                error = "The pay-at-pickup limit can be $10 to $200."
                return nil
            }
            patch.payAtPickupCapCents = changed(cents, from: settings.payAtPickupCapCents)
        }
        guard let bps = Self.basisPoints(tax), bps <= 2000 else {
            error = "Enter the sales tax as a percent from 0 to 20, like 8.5."
            return nil
        }
        patch.taxRateBps = changed(bps, from: settings.taxRateBps)
        if let old = settings.scheduledPickup, let schedule, schedule != old {
            patch.scheduledPickup = .init(from: old, to: schedule)
        }
        if let old = settings.carSide, let carSide {
            let parkAt = carSide.parkAt.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !carSide.isOn || !parkAt.isEmpty else {
                error = CarSideSection.parkMissing
                return nil
            }
            patch.carSideOn = changed(carSide.isOn, from: old.isOn)
            patch.carParkAt = changed(parkAt, from: old.parkAt)
        }
        patch.locationWords = LocationWordsChange(from: wordsBefore, to: locationWords, cars: carSide?.isOn == true)
        if let wasOff = settings.tableRequestsOff { patch.tableRequestsOff = changed(!takesTableRequests, from: wasOff) }
        return addTexts(to: patch)
    }

    private func addTexts(to patch: CommerceSettingsPatch) -> CommerceSettingsPatch? {
        guard settings.smsAlertAvailable else { return patch }
        let number = Self.e164(phone)
        guard !texts || number.count >= 9 else {
            error = Self.phoneMissing
            return nil
        }
        var patch = patch
        patch.smsAlertPhone = changed(number, from: settings.smsAlertPhone ?? "")
        patch.smsAlertEnabled = changed(texts, from: settings.smsAlertEnabled)
        return patch
    }

    private func changed<Value: Equatable>(_ new: Value, from old: Value) -> Value? {
        new == old ? nil : new
    }
}

extension StorefrontSettingsSheet {
    private var ordering: some View {
        Section {
            Toggle("Take orders for pickup", isOn: $takesOrders)
                .disabled(!settings.canEdit)
                .accessibilityIdentifier("storefrontSettings.ordering")
        } footer: {
            Text("While this is off, your page shows your items without a way to order them.")
        }
    }

    private var answering: some View {
        Section {
            Stepper("Answer within \(wait) min", value: $wait, in: 5...60, step: 5)
                .accessibilityIdentifier("storefrontSettings.wait")
        } footer: {
            Text("An order nobody accepts by then is called off, and nothing is charged.")
        }
        .disabled(!settings.canEdit)
    }

    /// Only once somebody has turned them off: from there on they are turned on again here.
    @ViewBuilder private var tables: some View {
        if settings.tableRequestsOff != nil {
            Section {
                Toggle("People can ask for a table", isOn: $takesTableRequests)
                    .disabled(!settings.canEdit)
                    .accessibilityIdentifier("storefrontSettings.tables")
            } footer: {
                Text("They see your answer in the app. Nothing is charged.")
            }
        }
    }

    @ViewBuilder private var texting: some View {
        if settings.smsAlertAvailable, settings.canEdit {
            Section {
                Toggle("Text me when an order waits", isOn: $texts)
                    .accessibilityIdentifier("storefrontSettings.texts")
                if texts {
                    TextField("+1 360 555 0100", text: $phone)
                        .keyboardType(.phonePad)
                        .textContentType(.telephoneNumber)
                        .accessibilityLabel("Phone number for order texts")
                        .accessibilityIdentifier("storefrontSettings.phone")
                }
            } footer: {
                Text("One text, two minutes after an order nobody opened. Only your managers see this number.")
            }
        }
    }

    /// A business that works from a home keeps its street to itself, so the pickup words have to say where to come.
    @ViewBuilder private var privateStreet: some View {
        if settings.addressPrivate == true {
            Text(
                "Your street is private, so customers don't see it. Say here where to come, or send it in the chat "
                    + "once you accept an order. Anybody filling a bag can read this."
            )
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityIdentifier("storefrontSettings.addressPrivate")
        }
    }

    /// Who can order, in the words the customer meets: without cards, only somebody who may pay at pickup.
    private var payFooter: String {
        let cards = "A card is held when someone orders and charged when you accept."
        let who = settings.payAtPickupNeeds == "phone_or_home" ? "phone number or home" : "home"
        guard settings.payAtPickupNeeds != nil, takesPickupPay else {
            return "\(cards) The most for an order paid at pickup is $10 to $200."
        }
        let pickup = "Paying at pickup is for people who confirmed their \(who) on Pantopus, $10 to $200 an order at most."
        return takesCards && settings.payoutReady ? "\(cards) \(pickup)"
            : "\(pickup) Until card payments are set up, only they can order."
    }

    static func percentText(_ bps: Int) -> String {
        let value = Decimal(bps) / 100
        return "\(value)"
    }

    static func basisPoints(_ typed: String) -> Int? {
        let cleaned = typed.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        guard !cleaned.isEmpty else { return 0 }
        guard cleaned.range(of: #"^\d{1,2}(\.\d{1,2})?$"#, options: .regularExpression) != nil,
              let value = Decimal(string: cleaned, locale: Locale(identifier: "en_US_POSIX")) else { return nil }
        return NSDecimalNumber(decimal: value * 100).intValue
    }

    /// "(360) 555-0100" → "+13605550100".
    static func e164(_ typed: String) -> String {
        let digits = typed.filter(\.isNumber)
        guard !digits.isEmpty else { return "" }
        if typed.trimmingCharacters(in: .whitespaces).hasPrefix("+") { return "+\(digits)" }
        return digits.count == 10 ? "+1\(digits)" : "+\(digits)"
    }
}

private extension StorefrontSettingsSheet {
    /// One form, or two beside each other on a wide sheet.
    var forms: some View {
        Group {
            if WideLayout.mayBeBigScreen {
                // On a wide sheet: whether orders are taken, how people pay and tax on the left; how fast, when and
                // the text beside them. Elsewhere one form, in this order, as on a phone. The left form keeps its
                // place either way, and everything typed is the sheet's own, so a turn or a narrower window loses
                // none of it.
                HStack(spacing: Spacing.s0) {
                    mainForm
                    if isWide { besideForm }
                }
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            } else {
                mainForm
            }
        }
    }

    /// The reason stands at the end of a long form: brought into sight and read out, so a refused Save doesn't look like nothing
    /// happened.
    func showProblem(with proxy: ScrollViewProxy) {
        guard let error else { return }
        Task { @MainActor in
            // Its row is laid out first.
            try? await Task.sleep(for: .milliseconds(100))
            withAnimation(reduceMotion ? nil : .default) { proxy.scrollTo(Self.problemID, anchor: .bottom) }
            AccessibilityNotification.Announcement(error).post()
        }
    }

    /// The switches, the times and the fields are as they were when it opened.
    var isUntouched: Bool {
        let words = cap == CatalogPrice.dollarsText(settings.payAtPickupCapCents) && tax == Self.percentText(settings.taxRateBps)
            && instructions == settings.pickupInstructions ?? "" && phone == settings.smsAlertPhone ?? ""
        let switches = takesOrders == settings.orderingEnabled && takesCards == settings.prepaidEnabled
            && takesPickupPay == settings.payAtPickupEnabled && acceptsByItself == settings.autoAcceptPrepaid
            && texts == settings.smsAlertEnabled
        let places = LocationWordsChange(from: wordsBefore, to: locationWords, cars: true) == nil
        return words && switches && places && prep == settings.defaultPrepMinutes && wait == settings.acceptTimeoutMinutes
            && schedule == settings.scheduledPickup && carSide == settings
            .carSide && takesTableRequests == (settings.tableRequestsOff != true)
    }
}

private extension StorefrontSettingsSheet {
    /// The delivery page or the shipping one is on top.
    var isOnItsOwnPage: Bool {
        showsDelivery || showsShipping
    }

    var pagesHoldWork: Bool {
        delivery.isSaving || delivery.hasChanges || shipping.isSaving || shipping.hasChanges
    }
}
