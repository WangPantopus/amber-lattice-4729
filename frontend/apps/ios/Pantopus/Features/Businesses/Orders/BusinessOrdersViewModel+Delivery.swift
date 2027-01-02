//
//  BusinessOrdersViewModel+Delivery.swift
//  Pantopus
//
//  An order the shop brings itself: its steps, where it goes, and what isn't in it. Each step names what the ticket showed, so an old
//  screen
//  changes nothing. What the server says is what may be done.
//

import Foundation
import Observation

/// What the counter's screen holds of orders that are brought, in memory alone: the addresses somebody opened, each for the very step it
/// was
/// read at, and what was left out without an answer.
@Observable
@MainActor
final class BusinessDeliveryMemory {
    enum Shown: Equatable {
        case loading
        case address(OrderAddressDTO, rev: Int)
        case failed(String)
    }

    /// Sent, and no answer came: exactly this is sent again, with the amount that was shown.
    struct Unsettled {
        let body: OrderLeftOutBody
        let amount: String?
    }

    private(set) var shown: [String: Shown] = [:]
    @ObservationIgnored var unsettled: [String: Unsettled] = [:]
    /// A step of this person's own is on its way: a live message about it doesn't close what they have open.
    @ObservationIgnored private var stepping: Set<String> = []

    /// The address, while the order is where it was when it was read; the customer may have changed it since.
    func state(of order: BusinessOrderDTO) -> Shown? {
        guard let shown = shown[order.id] else { return nil }
        if case let .address(_, rev) = shown, rev != order.core.stepRev { return nil }
        return shown
    }

    func set(_ now: Shown?, for orderId: String) {
        shown[orderId] = now
    }

    func moved(_ order: BusinessOrderDTO) {
        guard !stepping.contains(order.id), case let .address(_, rev)? = shown[order.id] else { return }
        if rev != order.core.stepRev || !order.status.isOpen { shown[order.id] = nil }
    }

    /// The whole queue, read again: what moved, or isn't in it any more, was brought by somebody else.
    func read(_ open: [BusinessOrderDTO]) {
        let ids = Set(open.map(\.id))
        for id in shown.keys where !ids.contains(id) && !stepping.contains(id) {
            shown[id] = nil
        }
        open.forEach(moved)
    }

    func forgetAddresses() {
        shown = [:]
    }

    func stepBegins(_ orderId: String) {
        stepping.insert(orderId)
    }

    /// `rev`: where the order is after this person's own step, for whom the address stays; nil for anybody else's, or once it is over.
    func stepEnds(_ orderId: String, from seen: Int, to rev: Int?) {
        stepping.remove(orderId)
        guard case let .address(address, at)? = shown[orderId] else { return }
        shown[orderId] = rev.flatMap { at == seen ? .address(address, rev: $0) : nil }
    }

    func forgetAll() {
        shown = [:]
        unsettled = [:]
    }
}

/// What the ticket of an order that is brought may ask for.
struct BusinessOrderDeliveryActions {
    let address: BusinessDeliveryMemory.Shown?
    let onShowAddress: @MainActor () -> Void
    let onHideAddress: @MainActor () -> Void
    let onStep: @MainActor (OrderDeliveryStepBody) -> Void
    let onPeople: @MainActor () -> Void
    let onMissing: @MainActor () -> Void
    /// Left at the door: a new photo. One of this trip that the server has already goes with the step itself.
    let onDoor: @MainActor () -> Void
    /// The photo it was left at the door with.
    let photo: @MainActor () async throws -> OrderDeliveryPhotoDTO
    /// A photo of what was packed, and the number of the seal.
    let onSeal: @MainActor () -> Void
    let sealPhoto: @MainActor () async throws -> OrderSealPhotoDTO
    /// The order moved while a question about it was open.
    let onMoved: @MainActor () -> Void
    /// One the shop ships: a step of it, or the sheet that asks for more first.
    let onShippingStep: @MainActor (OrderShippingStepBody) -> Void
    let onSheet: @MainActor (BusinessOrdersSheet) -> Void
}

/// What came of leaving something out.
enum BusinessLeaveOutOutcome: Equatable {
    case done
    /// The server's no: another choice is another request.
    case refused(String)
    /// A colleague was faster: this was asked about an order that isn't so any more.
    case moved
    case unsure
}

extension BusinessOrdersViewModel {
    func deliveryActions(
        for order: BusinessOrderDTO,
        open: @escaping @MainActor (BusinessOrdersSheet) -> Void
    ) -> BusinessOrderDeliveryActions {
        BusinessOrderDeliveryActions(
            address: brought.state(of: order),
            onShowAddress: { Task { await self.showAddress(of: order) } },
            onHideAddress: { self.brought.set(nil, for: order.id) },
            onStep: { step in Task { await self.take(step, on: order) } },
            onPeople: { open(.deliveryPeople(order)) },
            onMissing: { open(.leaveOut(order)) },
            onDoor: { open(.doorPhoto(order)) },
            photo: { try await self.photo(of: order) },
            onSeal: { open(.seal(order)) },
            sealPhoto: { try await self.sealPhoto(of: order) },
            onMoved: { self.sayMoved(order) },
            onShippingStep: { step in Task { await self.ship(step, on: order) } },
            onSheet: open
        )
    }

    func sayMoved(_ order: BusinessOrderDTO) {
        toast = ToastMessage(text: "\(order.orderNumber) just changed. Look at it again.", kind: .neutral)
    }

    /// A colleague sealed it while this person was at it: the first seal counts, and what they made isn't kept.
    func saySealedFirst(_ order: BusinessOrderDTO, typed: String) {
        guard let seal = shown(order).delivery?.seal, seal.at != order.delivery?.seal?.at else { return sayMoved(order) }
        let lost = typed.isEmpty ? "Your photo wasn't kept." : "Your photo and \(typed) weren't kept."
        toast = ToastMessage(
            text: "\(order.orderNumber) is already sealed with \(seal.number). \(lost) If yours is the seal on it, tap Seal it again.",
            kind: .neutral
        )
    }

    // MARK: - Where it goes

    /// On a tap, each time anew: the server writes down who looked.
    func showAddress(of order: BusinessOrderDTO) async {
        guard let rev = order.core.stepRev, brought.state(of: order) != .loading else { return }
        brought.set(.loading, for: order.id)
        do {
            let answer: OrderAddressResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.showOrderAddress(businessId: businessId, orderId: order.id), api: api
            )
            // Hidden, or taken away, while it was on its way.
            guard brought.shown[order.id] == .loading else { return }
            brought.set(
                answer.address.map { .address($0, rev: rev) } ?? .failed("The address isn't shown for this order any more."),
                for: order.id
            )
        } catch let failure as StorefrontFailure {
            brought.set(.failed(Self.words(for: failure, or: "Couldn't show the address. Try again.")), for: order.id)
        } catch {
            brought.set(nil, for: order.id)
        }
    }

    // MARK: - The steps

    /// True once the server has it.
    @discardableResult
    func take(_ step: OrderDeliveryStepBody, on order: BusinessOrderDTO, by person: String? = nil) async -> Bool {
        guard begins(order.id) else { return false }
        defer { ends(order.id) }
        brought.stepBegins(order.id)
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.moveDelivery(businessId: businessId, orderId: order.id, body: step), api: api
            )
            // Handed to somebody else, or over: this person needs the address no longer.
            let keepsAddress = step.by == nil && step.step != .done
            brought.stepEnds(order.id, from: step.seen, to: keepsAddress ? answer.order.delivery?.rev : nil)
            put(answer.order)
            follow(answer.order)
            toast = ToastMessage(text: Self.said(step, order, by: person), kind: .success)
            return true
        } catch {
            brought.stepEnds(order.id, from: step.seen, to: step.seen)
            guard let failure = error as? StorefrontFailure else { return false }
            let now = await read(order.id)
            if let now {
                put(now)
                follow(now)
            } else {
                await load()
            }
            // Only the answer was lost.
            if !failure.isPlainNo, let now, Self.took(step, now) {
                if step.by != nil || step.step == .done { brought.set(nil, for: order.id) }
                toast = ToastMessage(text: Self.said(step, order, by: person), kind: .success)
                return true
            }
            // A colleague was faster, or it was cancelled: that is no error of theirs, and the ticket shows how it stands.
            toast = ToastMessage(
                text: Self.words(for: failure, or: "That didn't go through. Try again."),
                kind: failure.refusal?.status == 409 ? .neutral : .error
            )
            return false
        }
    }

    /// The order stands where this very step leads.
    private static func took(_ step: OrderDeliveryStepBody, _ order: BusinessOrderDTO) -> Bool {
        guard let delivery = order.delivery, delivery.rev == step.seen + 1 else { return false }
        return switch step.step {
        case .leave, .handOn: delivery.state == .out && (step.by == nil || step.by == delivery.by?.id)
        case .back: step.why == .notLeft ? delivery.state == .here : delivery.state == .back || delivery.isToBringBack || !order.status
            .isOpen
        case .done: order.status == .completed && delivery.isCollected == (step.how == .collected)
        }
    }

    /// It left from here, or never did after all: the screen goes with it to the list it is in now.
    func follow(_ order: BusinessOrderDTO) {
        let next = Self.tab(of: order)
        if !tab.isApart, next == .onTheWay || (next == .ready && tab == .onTheWay) { tab = next }
    }

    private static func said(_ step: OrderDeliveryStepBody, _ order: BusinessOrderDTO, by person: String?) -> String {
        let number = order.orderNumber
        let customer = order.customer.firstName
        switch step.step {
        case .leave:
            guard let person else { return "\(customer) knows \(number) is on its way." }
            return "\(person) brings \(number). \(customer) knows it is on its way."
        case .handOn: return "\(person ?? "Somebody else") has \(number) now."
        case .done: return step.how == .collected ? "\(number) is done." : "\(number) is delivered."
        case .back:
            if step.why == .notLeft { return "\(number) is back to packed. \(customer) hears that it hasn't left yet." }
            // Being cancelled already: they were told of that.
            return order.delivery?.isCalledOff == true ? "\(number) is back at the shop."
                : "\(customer) knows \(number) couldn't be delivered."
        }
    }

    // MARK: - Left at the door

    /// Kept on this phone and on its way: the ticket shows how far it is. False where the phone had no room.
    func leftAtDoor(_ order: BusinessOrderDTO, _ jpeg: Data, _ shot: DeliveryPhotos.DoorShot) -> Bool {
        DeliveryPhotos.shared.keep(jpeg, of: order, businessId: businessId, shot)
    }

    // MARK: - Packed and sealed

    /// One request for one photo with one number: sent again after a lost answer, it changes nothing.
    func seal(_ order: BusinessOrderDTO, _ jpeg: Data, number: String, requestId: String) async -> BusinessLeaveOutOutcome {
        guard begins(order.id) else { return .refused("This order is being changed. Try again in a moment.") }
        defer { ends(order.id) }
        do {
            let now = try await MultipartUploader.shared.uploadPackedPhoto(
                jpeg, businessId: businessId, order: order, number: number, requestId: requestId
            )
            put(now)
            toast = ToastMessage(text: "\(order.orderNumber) is sealed with \(now.delivery?.seal?.number ?? number).", kind: .success)
            return .done
        } catch {
            let failure = error as? StorefrontFailure
            guard failure?.isPlainNo == true, let refusal = failure?.refusal else { return .unsure }
            if let now = await read(order.id) { put(now) }
            if refusal.code == "DELIVERY_MOVED_ON" { return .moved }
            return .refused(refusal.message ?? "That didn't go through. Try again.")
        }
    }

    private func sealPhoto(of order: BusinessOrderDTO) async throws -> OrderSealPhotoDTO {
        try await StorefrontAPI.send(StorefrontEndpoints.deliverySeal(businessId: businessId, orderId: order.id), api: api)
    }

    /// Also what was heard before this queue opened: its own first read says how the orders stand.
    func hearOfPhotos() {
        for heard in DeliveryPhotos.shared.take(for: businessId) {
            toast = heard.toast
            guard state == .loaded else { continue }
            if let order = heard.order { put(order) } else { Task { await load() } }
        }
    }

    private func photo(of order: BusinessOrderDTO) async throws -> OrderDeliveryPhotoDTO {
        try await StorefrontAPI.send(StorefrontEndpoints.deliveryPhoto(businessId: businessId, orderId: order.id), api: api)
    }

    func deliveryPeople() async throws -> [OrderDeliveryPeopleResponse.Person] {
        let answer: OrderDeliveryPeopleResponse = try await StorefrontAPI.send(
            StorefrontEndpoints.deliveryPeople(businessId: businessId), api: api
        )
        return answer.people
    }

    // MARK: - Something isn't in it

    /// What it comes to: nothing is written, and nothing goes back.
    func leaveOutAmount(_ order: BusinessOrderDTO, _ body: OrderLeftOutBody) async throws -> OrderLeftOutRefund {
        let answer: OrderLeftOutPreview = try await StorefrontAPI.send(
            StorefrontEndpoints.leaveOut(businessId: businessId, orderId: order.id, body: body), api: api
        )
        return answer.refund
    }

    func leaveOut(_ order: BusinessOrderDTO, _ sent: BusinessDeliveryMemory.Unsettled) async -> BusinessLeaveOutOutcome {
        guard begins(order.id) else { return .refused("This order is being changed. Try again in a moment.") }
        defer { ends(order.id) }
        brought.unsettled[order.id] = sent
        do {
            let answer: OrderLeftOutResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.leaveOut(businessId: businessId, orderId: order.id, body: sent.body), api: api
            )
            brought.unsettled[order.id] = nil
            put(answer.order)
            toast = Self.toast(for: answer.refund, order.customer.firstName)
            return .done
        } catch {
            let failure = error as? StorefrontFailure
            let isNo = failure?.isPlainNo == true
            if isNo { brought.unsettled[order.id] = nil }
            if let now = await read(order.id) { put(now) }
            guard isNo, let refusal = failure?.refusal else { return .unsure }
            if refusal.code == "DELIVERY_MOVED_ON" || refusal.code == "SHIPPING_MOVED_ON" { return .moved }
            return .refused(refusal.message ?? "That didn't go through. Try again.")
        }
    }

    private static func toast(for refund: OrderLeftOutRefund?, _ customer: String) -> ToastMessage {
        guard let refund else { return ToastMessage(text: "It stands on the order.", kind: .success) }
        switch refund.status {
        case "refused":
            let why = refund.text.map { ": \($0)" } ?? "."
            return ToastMessage(text: "It stands on the order. Its money didn't go back\(why)", kind: .error)
        case "pending": return ToastMessage(text: "\(refund.amountText) is being given back to \(customer).", kind: .success)
        default: return ToastMessage(text: "\(refund.amountText) went back to \(customer).", kind: .success)
        }
    }

    // MARK: - The lists

    static func tab(of order: BusinessOrderDTO) -> BusinessOrdersTab {
        switch order.status {
        case .placed, .pendingPayment, .other: .placed
        case .accepted, .preparing: .inProgress
        case .ready: order.hasLeft ? .onTheWay : .ready
        case .completed, .declined, .cancelled, .expired, .noShow: .completed
        }
    }

    /// One that came back, is late or is being cancelled waits for somebody to decide; the others stay as they were.
    static func decisionsFirst(_ orders: [BusinessOrderDTO]) -> [BusinessOrderDTO] {
        orders.filter(\.waitsForDecision) + orders.filter { !$0.waitsForDecision }
    }
}

extension BusinessOrderDTO {
    /// It isn't waiting at the counter for its customer: it left the shop, or came back.
    var hasLeft: Bool {
        guard core.status == .ready else { return false }
        if let shipping = core.shipping { return shipping.isOnItsWay || shipping.state == .back }
        return [.out, .back].contains(core.delivery?.state)
    }

    var waitsForDecision: Bool {
        if let shipping = core.shipping {
            return shipping.state == .back || shipping.state == .lost || shipping.isLate || shipping.isCalledOff
        }
        return core.delivery.map { $0.state == .back || $0.isLate || $0.isCalledOff } ?? false
    }

    /// " Hal is told to bring it back.", where cancelling it calls somebody back.
    var toldToBringItBack: String? {
        guard let delivery = core.delivery, core.status.isOpen, delivery.state == .out, !delivery.isCalledOff else { return nil }
        return " \(delivery.by?.firstName ?? "Whoever has it") is told to bring it back."
    }
}
