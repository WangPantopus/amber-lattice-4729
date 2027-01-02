//
//  BusinessOrderShippingSheets.swift
//  Pantopus
//
//  Two questions about an order the shop ships that need more than a tap: who carries it and under which number, and why it came back.
//  Both are about the order as it was when they opened, and close once that isn't so any more.
//

import SwiftUI

/// Who carries it, and its number: as it is shipped, or put right afterwards.
@MainActor
struct BusinessCarrierSheet: View {
    let opened: BusinessOrderDTO
    /// It is with the carrier already, and only who carries it and the number change.
    let changes: Bool
    let viewModel: BusinessOrdersViewModel
    @State private var carrier: ShippingCarrier?
    @State private var number: String
    /// The server's word on what was typed, or why it didn't go through.
    @State private var problem: (field: String?, words: String)?
    @State private var isSending = false
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 560

    private static let most = 60

    init(opened: BusinessOrderDTO, changes: Bool, viewModel: BusinessOrdersViewModel) {
        self.opened = opened
        self.changes = changes
        self.viewModel = viewModel
        let now = changes ? opened.shipping : nil
        _carrier = State(initialValue: now?.carrier.flatMap(ShippingCarrier.init(rawValue:)))
        _number = State(initialValue: now?.trackingNumber ?? "")
    }

    private var typed: String {
        number.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isTouched: Bool {
        typed != (changes ? opened.shipping?.trackingNumber ?? "" : "")
    }

    private var isReady: Bool {
        carrier != nil && (!changes || !typed.isEmpty)
    }

    private var numberState: PantopusFieldState {
        guard let problem, problem.field == "number" else { return .default }
        return .error(problem.words)
    }

    private var back: String {
        changes ? "Keep it" : "Not yet"
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    quiet(changes
                        ? "\(opened.customer.firstName) sees the new one on their order."
                        : "\(opened.customer.firstName) is told that it\u{2019}s on its way. "
                        + "The address closes for you once it\u{2019}s shipped.")
                    carriers
                    numberField
                    if let problem, problem.field != "number" {
                        StorefrontNotice(icon: .alertCircle, text: problem.words, tone: .error)
                            .accessibilityIdentifier("businessOrders.shipping.problem")
                    }
                }
                .padding(Spacing.s4)
                .disabled(isSending)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(changes ? "The tracking number of \(opened.orderNumber)" : "Mark \(opened.orderNumber) as shipped")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(back) { dismiss() }.disabled(isSending) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                PantopusButton(
                    title: changes ? "Save" : "Mark as shipped",
                    kind: .business,
                    isLoading: isSending,
                    isEnabled: isReady
                ) { await send() }
                    .padding(Spacing.s4)
                    .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                    .accessibilityIdentifier("businessOrders.shipping.send")
            }
        }
        .closesOnceMoved(opened, in: viewModel, isSending: isSending, byStep: true, byRefund: false)
        .keepsTypedWords(isTouched, isBusy: isSending)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .dismissesKeyboardOnTapOutside()
        .closesOnEscape(back, enabled: !isSending && !isTouched) { dismiss() }
        .accessibilityIdentifier("businessOrders.shipping.carrierSheet")
    }

    private var carriers: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Who carries it")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(ShippingCarrier.allCases, id: \.self) { choice in
                StorefrontChoiceRow(title: choice.name, isOn: carrier == choice) { (carrier, problem) = (choice, nil) }
                    .accessibilityIdentifier("businessOrders.shipping.carrier.\(choice.rawValue)")
            }
        }
    }

    private var numberField: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PantopusTextField(
                changes ? "Tracking number" : "Tracking number (optional)",
                text: $number,
                state: numberState,
                keyboardType: .asciiCapable,
                identifier: "businessOrders.shipping.numberField"
            )
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .onChange(of: number) { _, now in
                if now.count > Self.most { number = String(now.prefix(Self.most)) }
                problem = nil
            }
            quiet("As it stands on the label." + (changes ? "" : " Without a number nobody can follow it."))
        }
    }

    private func send() async {
        guard !isSending, isReady, let carrier, let shipping = opened.shipping else { return }
        isSending = true
        problem = nil
        let step = OrderShippingStepBody(
            step: changes ? .number : .ship,
            seen: shipping.rev,
            carrier: carrier,
            number: typed.isEmpty ? nil : typed
        )
        switch await viewModel.ship(step, on: opened, inSheet: true) {
        case .done, .moved: dismiss()
        case let .stays(field, words):
            isSending = false
            problem = (field, words)
            AccessibilityNotification.Announcement(words).post()
        }
    }

    private func quiet(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Why the parcel came back to the shop, or that it never left after all.
@MainActor
struct BusinessCameBackSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var problem: String?
    @State private var isSending = false
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 480

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text("\(opened.customer.firstName) is told. Then you can ship it again or cancel it.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    ForEach(OrderShippingStepBody.Why.allCases.filter { $0 != .notSent }, id: \.self) { why in
                        StorefrontChoiceRow(title: why.words, isOn: false) { send(why) }
                            .accessibilityIdentifier("businessOrders.shipping.why.\(why.rawValue)")
                    }
                    BusinessStepLink(title: OrderShippingStepBody.Why.notSent.words, identifier: "businessOrders.shipping.why.not_sent") {
                        send(.notSent)
                    }
                    if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                            .accessibilityIdentifier("businessOrders.shipping.problem")
                    }
                }
                .padding(Spacing.s4)
                .disabled(isSending)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Why did \(opened.orderNumber) come back?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() }.disabled(isSending) }
            }
        }
        .closesOnceMoved(opened, in: viewModel, isSending: isSending, byStep: true, byRefund: false)
        .keepsTypedWords(false, isBusy: isSending)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .closesOnEscape("Back", enabled: !isSending) { dismiss() }
        .accessibilityIdentifier("businessOrders.shipping.cameBackSheet")
    }

    private func send(_ why: OrderShippingStepBody.Why) {
        guard !isSending, let rev = opened.shipping?.rev else { return }
        isSending = true
        problem = nil
        Task {
            switch await viewModel.ship(.init(step: .back, seen: rev, why: why), on: opened, inSheet: true) {
            case .done, .moved: dismiss()
            case let .stays(_, words):
                isSending = false
                problem = words
                AccessibilityNotification.Announcement(words).post()
            }
        }
    }
}
