//
//  BusinessOrderDelivery.swift
//  Pantopus
//
//  On the shop's ticket, an order the shop brings itself: where it is, where it goes on a tap, and what to do next. Every question is asked
//  at
//  the button it is about, and is for the order as it was then: once a colleague moved it, the question goes.
//

import SwiftUI
import UniformTypeIdentifiers

/// That it goes to the customer, where it is now, and what isn't in it.
@MainActor
struct BusinessOrderDeliveryAbout: View {
    let order: BusinessOrderDTO
    let delivery: OrderDeliveryDTO

    private var who: String {
        delivery.by?.firstName ?? "Somebody on your team"
    }

    private var isEnded: Bool {
        !order.status.isOpen && order.status != .completed
    }

    private var isLate: Bool {
        delivery.isLate && !delivery.isCalledOff && order.status.isOpen
    }

    private var warns: Bool {
        delivery.isToBringBack || delivery.isCalledOff || delivery
            .isAddressChanged || isLate || (delivery.state == .back && order.status.isOpen)
    }

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.truck, size: 18, color: warns ? Theme.Color.warningStrong : Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Delivery")
                    .scaledFont(15, weight: .bold)
                words(said)
                if isLate { words("It should have been delivered by now.", strong: true) }
                if delivery.isAddressChanged {
                    words("Your customer changed the address. Look before you leave.", strong: true)
                }
                ForEach(Array(delivery.leftOut.enumerated()), id: \.offset) { _, entry in
                    words("Not in it: \(entry.words)" + (entry.text.map { " \u{00B7} \($0)" } ?? ""))
                }
            }
            .foregroundStyle(Theme.Color.appText)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(
            warns ? Theme.Color.warningBg : Theme.Color.businessBg,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .accessibilityElement(children: .combine)
        // What a colleague did is read out as it comes.
        .onChange(of: said) { _, now in AccessibilityNotification.Announcement("\(order.orderNumber): \(now)").post() }
        .accessibilityIdentifier("businessOrders.delivery")
    }

    private func words(_ text: String, strong: Bool = false) -> some View {
        Text(verbatim: text)
            .scaledFont(14, weight: strong ? .semibold : .regular)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func at(_ iso: String?) -> String {
        let zone = order.pickupTimezone.flatMap(TimeZone.init(identifier:))
        return StorefrontTime.date(iso).map { " at \(StorefrontTime.moment($0, in: zone))" } ?? ""
    }

    private var said: String {
        if isEnded {
            return delivery.isToBringBack ? "This order is cancelled. \(who) left with it and has to bring it back to the shop."
                : "This order isn\u{2019}t delivered."
        }
        if order.status == .completed { return (delivery.howText ?? "Delivered") + at(delivery.deliveredAt) }
        if delivery.isCalledOff {
            return "This order is being cancelled. " +
                (delivery.state == .out ? "\(who) has to bring it back to the shop." : "Don\u{2019}t deliver it.")
        }
        return switch delivery.state {
        case .out: "\(who) left with it\(at(delivery.leftAt))"
        case .back: "\(delivery.whyText ?? "It came back"). \(who) tried\(at(delivery.backAt))."
        case .here, .done: "Your shop brings this one"
        }
    }
}

/// Where it goes, and what to do next.
@MainActor
struct BusinessOrderDeliverySteps: View {
    let order: BusinessOrderDTO
    let delivery: OrderDeliveryDTO
    let isBusy: Bool
    let actions: BusinessOrderDeliveryActions
    let onPacked: @MainActor () -> Void

    /// What is being asked, and at which step of the order: the answer is for that one.
    private struct Asked: Identifiable, Equatable {
        enum Question {
            case done, back, collected
        }

        let question: Question
        let rev: Int

        var id: Question {
            question
        }
    }

    @State private var asked: Asked?

    private var number: String {
        order.orderNumber
    }

    private var customer: String {
        order.customer.firstName
    }

    /// Still to be packed: that comes first, though it can leave without.
    private var isToPack: Bool {
        order.allows(.ready) && !order.isHeldForLater
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if delivery.hasAddress { BusinessOrderAddress(
                state: actions.address,
                onShow: actions.onShowAddress,
                onHide: actions.onHideAddress
            ) }
            if let photo = DeliveryPhotos.shared.waiting(for: order.id) { BusinessDoorPhotoWaiting(photo: photo) }
            // Its photo is on the way, and says that it is delivered: nothing else is, until the server answered.
            if !isAtDoor { steps }
        }
        .onChange(of: delivery.rev) { _, _ in
            guard asked != nil else { return }
            asked = nil
            actions.onMoved()
        }
    }

    private var isAtDoor: Bool {
        DeliveryPhotos.shared.waiting(for: order.id).map { $0.said == nil } ?? false
    }

    @ViewBuilder private var steps: some View {
        if isToPack {
            button("Packed", id: "packed", isMain: true) { onPacked() }
        }
        if delivery.needsSeal { seal }
        if canLeave {
            button(
                delivery.state == .back ? "I\u{2019}m bringing it again" : "I\u{2019}m on my way with it",
                id: "leave",
                isMain: !isToPack
            ) {
                actions.onStep(.init(step: .leave, seen: delivery.rev))
            }
        }
        if order.allows(.deliveryDone) {
            button("Delivered", id: "done", isMain: true) { ask(.done) }
                .dialogsOpenHere { $0.modifier(doneQuestion) }
        }
        if order.allows(.deliveryBack) { back }
        small
    }

    @ViewBuilder private var back: some View {
        if delivery.isCalledOff {
            button("It\u{2019}s back at the shop", id: "back", isMain: true) {
                actions.onStep(.init(step: .back, seen: delivery.rev, why: .other))
            }
        } else {
            button("Couldn\u{2019}t deliver", id: "back", isMain: false) { ask(.back) }
                .dialogsOpenHere { $0.modifier(backQuestion) }
        }
    }

    /// It leaves only once it is sealed, at a shop that seals.
    private var canLeave: Bool {
        order.allows(.deliveryLeave) && !delivery.needsSeal
    }

    /// Still open, so that what is in it shows; packed, that comes first.
    @ViewBuilder private var seal: some View {
        button(delivery.seal == nil ? "Photo and seal" : "Seal it again", id: "seal", isMain: !isToPack) { actions.onSeal() }
        Text(delivery.seal?.stands == false
            ? "Something was left out since it was sealed. Take a new photo and seal it again."
            : "It can\u{2019}t leave without a photo of what\u{2019}s in it and the number of its seal.")
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var small: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s4) { smallButtons }
            VStack(alignment: .leading, spacing: Spacing.s0) { smallButtons }
        }
    }

    @ViewBuilder private var smallButtons: some View {
        if canLeave { plain("Somebody else left with it", id: "people") { actions.onPeople() } }
        if canLeave, delivery.seal != nil { plain("Seal it again", id: "sealAgain") { actions.onSeal() } }
        if order.allows(.deliveryHandOn) { plain("Somebody else has it now", id: "people") { actions.onPeople() } }
        if order.allows(.deliveryCollected) {
            plain("\(customer) came for it", id: "collected") { ask(.collected) }
                .dialogsOpenHere { $0.modifier(collectedQuestion) }
        }
        if order.allows(.deliveryLeaveOut), order.items.contains(where: { delivery.left(of: $0) > 0 }) {
            plain("Something is missing", id: "missing") { actions.onMissing() }
        }
    }

    // MARK: - Questions

    private func ask(_ question: Asked.Question) {
        asked = Asked(question: question, rev: delivery.rev)
    }

    private func isAsking(_ question: Asked.Question) -> Binding<Bool> {
        Binding(get: { asked?.question == question }, set: { if !$0, asked?.question == question { asked = nil } })
    }

    private var doneQuestion: some ViewModifier {
        DeliveryQuestion(
            title: "How was \(number) delivered?",
            message: (toCheck.map { "Look at seal \($0) first. " } ?? "")
                + "\(customer) is told. If you left it at the door, take a photo of it there.",
            isAsked: isAsking(.done),
            asked: asked?.rev
        ) { rev in
            answer("I handed it to somebody", rev, .handed, id: "handed")
            // Taken on this trip, and only the step after it was lost.
            if let proof = delivery.proof {
                answer("I left it at the door, use the photo\(at(proof.takenAt ?? proof.at))", rev, .atDoor, id: "at_door.photo")
            }
            Button(delivery.proof == nil ? "I left it at the door" : "Take another photo at the door") { actions.onDoor() }
                .accessibilityIdentifier("businessOrders.delivery.how.at_door")
        }
    }

    /// The number of the seal they have to say something of.
    private var toCheck: String? {
        delivery.seal.flatMap { $0.isToCheck ? $0.number : nil }
    }

    /// One tap for how it was delivered, and with a seal for how that was, too.
    @ViewBuilder
    private func answer(_ title: String, _ rev: Int, _ how: OrderDeliveryStepBody.How, id: String) -> some View {
        if toCheck == nil {
            Button(title) { actions.onStep(.init(step: .done, seen: rev, how: how)) }
                .accessibilityIdentifier("businessOrders.delivery.how.\(id)")
        } else {
            Button("\(title). Its seal is unbroken") { actions.onStep(.init(step: .done, seen: rev, how: how, seal: .unbroken)) }
                .accessibilityIdentifier("businessOrders.delivery.how.\(id).unbroken")
            Button("\(title). Its seal is broken") { actions.onStep(.init(step: .done, seen: rev, how: how, seal: .broken)) }
                .accessibilityIdentifier("businessOrders.delivery.how.\(id).broken")
        }
    }

    /// " from 2:14 PM".
    private func at(_ iso: String) -> String {
        let zone = order.pickupTimezone.flatMap(TimeZone.init(identifier:))
        return StorefrontTime.date(iso).map { " from \(StorefrontTime.clock($0, in: zone))" } ?? ""
    }

    private var backQuestion: some ViewModifier {
        DeliveryQuestion(
            title: "Why couldn\u{2019}t \(number) be delivered?",
            message: "\(customer) is told. Bring it back to the shop: then you can bring it again or cancel it.",
            isAsked: isAsking(.back),
            asked: asked?.rev
        ) { rev in
            ForEach(OrderDeliveryStepBody.Why.allCases, id: \.self) { why in
                Button(Self.words(why)) { actions.onStep(.init(step: .back, seen: rev, why: why)) }
                    .accessibilityIdentifier("businessOrders.delivery.why.\(why.rawValue)")
            }
        }
    }

    private var collectedQuestion: some ViewModifier {
        DeliveryQuestion(
            title: "Did \(customer) collect \(number) at the shop?",
            message: "This finishes the order. You can\u{2019}t undo it.",
            isAsked: isAsking(.collected),
            asked: asked?.rev
        ) { rev in
            Button("Yes, collected") { actions.onStep(.init(step: .done, seen: rev, how: .collected)) }
                .accessibilityIdentifier("businessOrders.delivery.collected.yes")
        }
    }

    private static func words(_ why: OrderDeliveryStepBody.Why) -> String {
        switch why {
        case .nobodyThere: "Nobody was there"
        case .wrongAddress: "The address isn\u{2019}t right"
        case .notTaken: "They didn\u{2019}t take it"
        case .other: "Something else"
        case .notLeft: "It never left the shop. That was a slip."
        }
    }

    // MARK: - Buttons

    private func button(_ title: String, id: String, isMain: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(isMain ? 17 : 15, weight: isMain ? .bold : .semibold)
                .multilineTextAlignment(.center)
                .foregroundStyle(isMain ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .frame(maxWidth: .infinity, minHeight: isMain ? 54 : 48)
                .background(
                    isMain ? Theme.Color.businessSolid : Theme.Color.appSurface,
                    in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(isMain ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
                )
                .opacity(isBusy ? 0.6 : 1)
                .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessOrders.delivery.\(id)")
    }

    private func plain(_ title: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .multilineTextAlignment(.leading)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessOrders.delivery.\(id)")
    }
}

/// Asked at the button, for the order as it was at that tap.
private struct DeliveryQuestion<Answers: View>: ViewModifier {
    let title: String
    let message: String
    @Binding var isAsked: Bool
    /// The order's `rev` when it was asked.
    let asked: Int?
    @ViewBuilder let answers: (Int) -> Answers

    func body(content: Content) -> some View {
        content.confirmationDialog(title, isPresented: $isAsked, titleVisibility: .visible, presenting: asked) { rev in
            answers(rev)
            Button("Not yet", role: .cancel) {}
        } message: { _ in
            Text(message)
        }
    }
}

/// Where it goes: asked for on a tap, and on the ticket until it is hidden or the order moves on without this person.
@MainActor
private struct BusinessOrderAddress: View {
    let state: BusinessDeliveryMemory.Shown?
    let onShow: @MainActor () -> Void
    let onHide: @MainActor () -> Void
    @State private var isCopied = false
    /// Asked for by a tap here: only then is it read out as it comes.
    @State private var isAsked = false
    @Environment(\.openURL) private var openURL
    @AccessibilityFocusState private var readsAddress: Bool

    var body: some View {
        if case let .address(address, _)? = state {
            shown(address)
        } else {
            Button {
                isAsked = true
                onShow()
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.mapPin, size: 17, color: Theme.Color.business)
                        .accessibilityHidden(true)
                    Text(state == .loading ? "Opening\u{2026}" : "Show the address")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                .frame(maxWidth: .infinity, minHeight: 48)
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerLift()
            }
            .buttonStyle(.plain)
            .disabled(state == .loading)
            .accessibilityIdentifier("businessOrders.delivery.showAddress")
            if case let .failed(why)? = state {
                StorefrontNotice(icon: .alertCircle, text: why, tone: .error)
                    .accessibilityIdentifier("businessOrders.delivery.addressProblem")
            }
        }
    }

    private func shown(_ address: OrderAddressDTO) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            // Typed by a customer: shown as it is, never as formatting or a link.
            Text(verbatim: address.recipient)
                .scaledFont(15, weight: .bold)
                .accessibilityFocused($readsAddress)
            Text(verbatim: address.streetLine).scaledFont(17)
            Text(verbatim: address.cityLine).scaledFont(17)
            if let note = address.wayIn, !note.isEmpty {
                Text(OrderCarSide.said("Note:", note))
                    .scaledFont(14)
                    .padding(Spacing.s2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .padding(.top, Spacing.s1)
            }
            HStack(spacing: Spacing.s4) {
                link(isCopied ? "Copied" : "Copy", id: "copy") { copy(address) }
                if let phone = address.phone, let call = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") {
                    link("Call", id: "call") { openURL(call) }
                }
                link("Hide", id: "hide") { onHide() }
            }
            Text("Only for bringing this order. Pantopus notes who looked.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .foregroundStyle(Theme.Color.appText)
        .fixedSize(horizontal: false, vertical: true)
        // The app switcher keeps a picture of the screen: not of where a customer lives.
        .hiddenInAppSwitcher()
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .onAppear {
            isCopied = false
            if isAsked { readsAddress = true }
            isAsked = false
        }
        .onChange(of: address) { _, _ in isCopied = false }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOrders.delivery.address")
    }

    /// For a maps app on this phone: not on their other devices, and gone in ten minutes.
    private func copy(_ address: OrderAddressDTO) {
        UIPasteboard.general.setItems(
            [[UTType.utf8PlainText.identifier: "\(address.streetLine), \(address.cityLine)"]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(600)]
        )
        isCopied = true
    }

    private func link(_ title: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessOrders.delivery.\(id)")
    }
}

extension View {
    /// The queue's: what the server said of a photo at a door, and where customers live, which doesn't wait on a phone that was put away or
    /// behind another part of Business Mode.
    func looksAfterDeliveries(_ viewModel: BusinessOrdersViewModel) -> some View {
        modifier(LooksAfterDeliveries(viewModel: viewModel))
    }
}

private struct LooksAfterDeliveries: ViewModifier {
    let viewModel: BusinessOrdersViewModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isHiddenSubTab) private var isHidden

    func body(content: Content) -> some View {
        content
            .onChange(of: DeliveryPhotos.shared.heard) { _, heard in viewModel.hear(heard) }
            .onChange(of: scenePhase) { _, phase in if phase == .background { viewModel.brought.forgetAddresses() } }
            .onChange(of: isHidden) { _, hidden in if hidden { viewModel.brought.forgetAddresses() } }
    }
}
