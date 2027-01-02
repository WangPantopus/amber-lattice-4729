//
//  BusinessOrderDeliverySheets.swift
//  Pantopus
//
//  Two questions about an order the shop brings that need more than a tap: who has it, and what isn't in it. Both are about the order as it
//  was when they opened, and close once that isn't so any more.
//

import SwiftUI

/// The queue's sheet about an order the shop brings or ships.
@MainActor
struct BusinessDeliverySheet: View {
    let sheet: BusinessOrdersSheet
    let viewModel: BusinessOrdersViewModel

    var body: some View {
        switch sheet {
        case let .deliveryPeople(order): BusinessDeliveryPeopleSheet(opened: order, viewModel: viewModel)
        case let .leaveOut(order): BusinessLeaveOutSheet(opened: order, viewModel: viewModel)
        case let .doorPhoto(order): BusinessDoorPhotoSheet(opened: order, viewModel: viewModel)
        case let .seal(order): BusinessSealSheet(opened: order, viewModel: viewModel)
        case let .ship(order): BusinessCarrierSheet(opened: order, changes: false, viewModel: viewModel)
        case let .trackingNumber(order): BusinessCarrierSheet(opened: order, changes: true, viewModel: viewModel)
        case let .cameBack(order): BusinessCameBackSheet(opened: order, viewModel: viewModel)
        default: EmptyView()
        }
    }
}

/// Who on the team left with it, or has it now.
@MainActor
struct BusinessDeliveryPeopleSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var people: [OrderDeliveryPeopleResponse.Person]?
    @State private var problem: String?
    @State private var isSending = false
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 380

    private var isOut: Bool {
        opened.delivery?.state == .out
    }

    /// Whoever has it already isn't "somebody else"; nor is this person, whose own button is on the ticket.
    private var others: [OrderDeliveryPeopleResponse.Person] {
        (people ?? []).filter { isOut ? $0.id != opened.delivery?.by?.id : !$0.isYou }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    quiet(isOut ? "They\u{2019}re told, and can open the address."
                        :
                        "\(opened.customer.firstName) is told now that it\u{2019}s on its way. "
                        + "Whoever you choose is told too, and can open the address.")
                    if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                        GhostButton(title: "Try again") { await load() }
                    } else if people == nil {
                        ForEach(0..<2, id: \.self) { _ in Shimmer(height: 48, cornerRadius: Radii.lg) }
                    } else if others.isEmpty {
                        quiet("Nobody else on your team handles orders. You can change that in Team.")
                    } else {
                        ForEach(others) { person in
                            StorefrontChoiceRow(title: person.firstName + (person.isYou ? " (you)" : ""), isOn: false) { choose(person) }
                                .accessibilityIdentifier("businessOrders.delivery.person")
                        }
                    }
                }
                .padding(Spacing.s4)
                .disabled(isSending)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(isOut ? "Who has \(opened.orderNumber) now?" : "Who left with \(opened.orderNumber)?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() }.disabled(isSending) }
            }
        }
        .task { await load() }
        .closesOnceMoved(opened, in: viewModel, isSending: isSending, byStep: true)
        .keepsTypedWords(false, isBusy: isSending)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .closesOnEscape("Back", enabled: !isSending) { dismiss() }
        .accessibilityIdentifier("businessOrders.delivery.peopleSheet")
    }

    private func load() async {
        problem = nil
        do {
            people = try await viewModel.deliveryPeople()
        } catch let failure as StorefrontFailure {
            problem = BusinessOrdersViewModel.words(for: failure, or: "Couldn't load your team.")
        } catch {}
    }

    private func choose(_ person: OrderDeliveryPeopleResponse.Person) {
        guard !isSending, let rev = opened.delivery?.rev else { return }
        isSending = true
        Task {
            await viewModel.take(.init(step: isOut ? .handOn : .leave, seen: rev, by: person.id), on: opened, by: person.firstName)
            // Done, or a colleague was faster: either way the ticket says how it stands.
            dismiss()
        }
    }

    private func quiet(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Something isn't there: it is left out and its money goes back, the rest is still brought or shipped. One request for one choice, so a
/// lost answer is finished and never paid twice.
@MainActor
struct BusinessLeaveOutSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    /// How many of each line, by its id.
    @State private var gone: [String: Int] = [:]
    @State private var amount: OrderLeftOutRefund?
    @State private var problem: String?
    /// The amount couldn't be asked for: asked again on a tap.
    @State private var tries = 0
    @State private var isSending = false
    @State private var unsure: BusinessDeliveryMemory.Unsettled?
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 460

    private static let lost = "We couldn\u{2019}t tell if that went through. Send it again: it only counts once."

    private var lines: [StorefrontOrderLineDTO] {
        opened.items.filter { left(of: $0) > 0 || gone[$0.id] != nil }
    }

    private var chosen: [OrderLeftOutBody.Item] {
        opened.items.compactMap { line in gone[line.id].flatMap { $0 > 0 ? .init(id: line.id, quantity: $0) : nil } }
    }

    private var seen: Int {
        opened.core.leftOut.count
    }

    private var isShipped: Bool {
        opened.shipping != nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text(
                        "\(opened.customer.firstName) gets the money for it back. The \(isShipped ? "shipping" : "delivery") fee stays, "
                            + "and the rest is still \(isShipped ? "shipped" : "delivered")."
                    )
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    VStack(spacing: Spacing.s3) { ForEach(lines) { row($0) } }
                    if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: unsure == nil ? .error : .warning)
                            .accessibilityIdentifier("businessOrders.leaveOutSheet.error")
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("What isn\u{2019}t in \(opened.orderNumber)?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(unsure == nil ? "It\u{2019}s all there" : "Close") { dismiss() }.disabled(isSending)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                DestructiveButton(title: title, isLoading: isSending, isEnabled: canSend) { await send() }
                    .padding(Spacing.s4)
                    .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                    .accessibilityIdentifier("businessOrders.leaveOut.send")
            }
        }
        .onAppear {
            guard let before = viewModel.brought.unsettled[opened.id] else { return }
            unsure = before
            gone = Dictionary(uniqueKeysWithValues: before.body.items.map { ($0.id, $0.quantity) })
            problem = Self.lost
        }
        // What it comes to, by the server, before anything goes back.
        .task(id: "\(chosen.map { "\($0.id):\($0.quantity)" }.joined())-\(tries)-\(unsure == nil)") { await price() }
        .closesOnceMoved(opened, in: viewModel, isSending: isSending || unsure != nil)
        .keepsTypedWords(!chosen.isEmpty, isBusy: isSending)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        // No key gives money back: only the button does.
        .closesOnEscape("Close", enabled: !isSending && chosen.isEmpty) { dismiss() }
        .accessibilityIdentifier("businessOrders.leaveOutSheet")
    }

    private var title: String {
        if let unsure { return "Send it again" + (unsure.amount.map { " \u{00B7} refund \($0)" } ?? "") }
        if let amount { return amount.amountCents > 0 ? "Leave out and refund \(amount.amountText)" : "Leave out" }
        return problem != nil && !chosen.isEmpty ? "Try again" : "Leave out and refund"
    }

    private var canSend: Bool {
        unsure != nil || (!chosen.isEmpty && (amount != nil || problem != nil))
    }

    private func left(of line: StorefrontOrderLineDTO) -> Int {
        opened.core.left(of: line)
    }

    private func row(_ line: StorefrontOrderLineDTO) -> some View {
        let left = left(of: line)
        return OrderCountRow(
            line: line,
            detail: "\(left) to \(isShipped ? "ship" : "deliver")",
            chosen: gone[line.id] ?? 0,
            most: left,
            word: "left out",
            changes: !isSending && unsure == nil
        ) { set(line, $0) }
    }

    private func set(_ line: StorefrontOrderLineDTO, _ count: Int) {
        (amount, problem) = (nil, nil)
        gone[line.id] = max(0, min(count, left(of: line)))
    }

    /// A question of its own, with an id of its own: it never stands in for the request that gives money back.
    private func price() async {
        guard unsure == nil, !chosen.isEmpty, !isSending else { return }
        amount = nil
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        let body = OrderLeftOutBody(items: chosen, requestId: UUID().uuidString.lowercased(), seenLeftOut: seen, isPreview: true)
        do {
            let answer = try await viewModel.leaveOutAmount(opened, body)
            if !Task.isCancelled { amount = answer }
        } catch let failure as StorefrontFailure {
            if !Task.isCancelled { problem = failure.message(or: "Couldn't work out the amount. Try again.") }
        } catch {}
    }

    private func send() async {
        if unsure == nil, amount == nil {
            problem = nil
            tries += 1
            return
        }
        let sent = unsure ?? .init(
            body: OrderLeftOutBody(items: chosen, requestId: UUID().uuidString.lowercased(), seenLeftOut: seen),
            amount: amount.flatMap { $0.amountCents > 0 ? $0.amountText : nil }
        )
        isSending = true
        problem = nil
        switch await viewModel.leaveOut(opened, sent) {
        case .done: return dismiss()
        case .moved:
            viewModel.sayMoved(opened)
            return dismiss()
        case let .refused(words):
            (unsure, amount, problem) = (nil, nil, words)
        case .unsure:
            (unsure, problem) = (sent, Self.lost)
        }
        isSending = false
        if let problem { AccessibilityNotification.Announcement(problem).post() }
    }
}

// MARK: - Closing with the order

extension View {
    /// A sheet about one the shop brings or ships closes once what it says isn't true any more: it was accepted, delivered or cancelled,
    /// something was left out or refunded, or (`byStep`) it took any step. Not while it is being sent. Nothing for one that is picked up.
    func closesOnceMoved(
        _ opened: BusinessOrderDTO,
        in viewModel: BusinessOrdersViewModel,
        isSending: Bool,
        byStep: Bool = false,
        byContents: Bool = true,
        byRefund: Bool = true
    ) -> some View {
        modifier(ClosesOnceMoved(
            opened: opened,
            viewModel: viewModel,
            isSending: isSending,
            byStep: byStep,
            byContents: byContents,
            byRefund: byRefund
        ))
    }
}

private struct ClosesOnceMoved: ViewModifier {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    let isSending: Bool
    let byStep: Bool
    /// What was left out, or went back, changes what the sheet says.
    let byContents: Bool
    let byRefund: Bool
    @Environment(\.dismiss) private var dismiss

    private func footing(_ order: BusinessOrderDTO) -> [Int] {
        let stage = order.status == .placed ? 0 : order.status.isOpen ? 1 : 2
        // A live message's copy may not say what was refunded: then only what it says counts.
        return [stage, byContents ? order.core.leftOut.count : 0, byStep ? order.core.stepRev ?? 0 : 0]
    }

    private var hasMoved: Bool {
        guard !opened.core.isPickup, !isSending else { return false }
        if viewModel.hasGone(opened) { return true }
        let now = viewModel.shown(opened)
        if byRefund, let before = opened.refundedCentsSaid, let after = now.refundedCentsSaid, before != after { return true }
        return footing(now) != footing(opened)
    }

    func body(content: Content) -> some View {
        content.onChange(of: hasMoved) { _, moved in
            guard moved else { return }
            viewModel.sayMoved(opened)
            dismiss()
        }
    }
}

// MARK: - With the queue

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
            .onChange(of: DeliveryPhotos.shared.heard, initial: true) { _, _ in viewModel.hearOfPhotos() }
            .onChange(of: scenePhase) { _, phase in if phase == .background { viewModel.brought.forgetAddresses() } }
            .onChange(of: isHidden) { _, hidden in if hidden { viewModel.brought.forgetAddresses() } }
    }
}
