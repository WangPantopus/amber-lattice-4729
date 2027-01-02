//
//  OrderDelivery.swift
//  Pantopus
//
//  An order the shop brings or ships, on its buyer's page: where it goes, which they can put right until it is on its way, and what was
//  left out of it.
//  The address is read for this page alone and goes with it.
//

import Observation
import SwiftUI

/// Where one order goes, for the person who ordered it.
@Observable
@MainActor
final class OrderAddressModel {
    enum State: Equatable {
        case loading
        case shown(OrderAddressDTO)
        /// Erased, as it is for every order: when.
        case removed(String?)
        case failed(String)
    }

    private(set) var state: State = .loading
    /// "Change the address" is open, with what was typed: the page can move under it without losing a word.
    var draft: Draft?
    private(set) var isSaving = false
    private(set) var isOpening = false
    private(set) var problem: Problem?

    struct Draft: Identifiable {
        let id = UUID()
        var address: OrderAddressDTO
    }

    struct Problem: Equatable {
        let text: String
        var field: OrderAddressSheet.Field?
    }

    private let orderId: String
    private let api: APIClient
    private var reads = 0

    init(orderId: String, api: APIClient) {
        self.orderId = orderId
        self.api = api
    }

    func read() async {
        reads += 1
        let mine = reads
        do {
            let answer: OrderAddressResponse = try await StorefrontAPI.send(StorefrontEndpoints.orderAddress(orderId: orderId), api: api)
            guard mine == reads else { return }
            show(answer)
        } catch let failure as StorefrontFailure {
            guard mine == reads else { return }
            // One already on screen stays there, unless the server says that it isn't theirs to see.
            if case .shown = state, failure.refusal == nil { return }
            state = .failed(failure.message(or: "Couldn't show the address."))
        } catch {}
    }

    /// Nothing of it stays behind a page that closed.
    func forget() {
        reads += 1
        (state, draft, problem) = (.loading, nil, nil)
    }

    /// With the address as it is now: it may have been put right on another device meanwhile.
    func change() async {
        guard !isOpening, draft == nil else { return }
        isOpening = true
        await read()
        isOpening = false
        guard case let .shown(address) = state else { return }
        problem = nil
        draft = Draft(address: address)
    }

    func typed() {
        problem = nil
    }

    /// True once the server has it.
    func save() async -> Bool {
        guard let draft, !isSaving else { return false }
        isSaving = true
        problem = nil
        defer { isSaving = false }
        do {
            let answer: OrderAddressResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.changeOrderAddress(orderId: orderId, to: draft.address), api: api
            )
            guard self.draft != nil else { return false }
            reads += 1
            show(answer)
            self.draft = nil
            return true
        } catch let failure as StorefrontFailure {
            problem = Problem(
                text: failure.message(or: "That didn't go through. Try again."),
                field: failure.refusal?.field.flatMap(OrderAddressSheet.Field.init(rawValue:))
            )
        } catch {}
        return false
    }

    private func show(_ answer: OrderAddressResponse) {
        state = answer.address.map(State.shown) ?? .removed(answer.removedAt)
    }
}

extension OrderTrackerModel {
    /// The shop doesn't bring or ship it (any more).
    var goesNowhere: Bool {
        guard let order, !order.isPickup else { return true }
        return OrderDeliveryCard.goesNowhere(order)
    }

    /// Pulled down: the address, too, may have been put right on another device.
    func refresh() async {
        await read()
        if !goesNowhere { await address.read() }
    }
}

extension View {
    /// The page's: where the order goes leaves with the page, and with an order that isn't brought any more; and the sheet to put it right.
    func looksAfterAddress(_ model: OrderTrackerModel) -> some View {
        onChange(of: model.goesNowhere) { _, nowhere in if nowhere { model.address.forget() } }
            .onDisappear { if model.address.draft == nil { model.address.forget() } }
            .asksWhatWasMissing(model.help, in: model.order)
            .sheet(item: Bindable(model.address).draft) { _ in
                OrderAddressSheet(
                    shop: model.order?.business.name ?? "The shop",
                    orderNumber: model.order?.orderNumber ?? "",
                    isShipped: model.order?.shipping != nil,
                    model: model.address
                ) { model.addressSaved() }
            }
    }
}

/// "Goes to 2417 Cedar Hollow Lane", or "Ships to", and what isn't in the order.
@MainActor
struct OrderDeliveryCard: View {
    let order: StorefrontOrderDTO
    let model: OrderTrackerModel
    @Environment(\.scenePhase) private var scenePhase

    private var address: OrderAddressModel {
        model.address
    }

    /// It ended without being brought or shipped, or they came for it: where it was to go says nothing any more.
    static func goesNowhere(_ order: StorefrontOrderDTO) -> Bool {
        order.delivery?.isCollected == true || [.declined, .expired, .cancelled].contains(order.status)
    }

    private var hidesAddress: Bool {
        Self.goesNowhere(order)
    }

    var body: some View {
        if !hidesAddress || !order.leftOut.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if !hidesAddress { place }
                if !hidesAddress, order.status == .completed, let proof = order.delivery?.proof {
                    Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                    OrderDeliveryPhotoRow(proof: proof, identifier: "orderTracker.delivery.photo") { try await model.deliveryPhoto() }
                }
                if !hidesAddress, order.status == .completed { sealed }
                if !hidesAddress, !order.leftOut.isEmpty { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
                if !order.leftOut.isEmpty { leftOut }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            // Its state is part of the key: changed elsewhere, or erased, it is read again.
            .task(id: "\(order.status.rawValue)-\(order.sentState ?? "")-\(hidesAddress)") {
                if hidesAddress { address.forget() } else { await address.read() }
            }
            // It doesn't wait on a phone that was put away: read again when they are back. What they are typing stays.
            .onChange(of: scenePhase) { _, phase in
                guard !hidesAddress, address.draft == nil else { return }
                if phase == .background { address.forget() }
                if phase == .active, address.state == .loading { Task { await address.read() } }
            }
            .hiddenInAppSwitcher(active: !hidesAddress)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("orderTracker.delivery")
        }
    }

    private var place: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.house, size: 18, color: Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                quiet(order.status == .completed ? "Delivered to" : order.shipping == nil ? "Goes to" : "Ships to", size: 13)
                switch address.state {
                case .loading:
                    Shimmer(width: 200, height: 18)
                case let .shown(goesTo):
                    shown(goesTo)
                case let .removed(at):
                    strong("The address was removed")
                    if let day = StorefrontTime.date(at)?.formatted(.dateTime.month(.wide).day()) {
                        quiet("On \(day), as it is for every order.")
                    }
                case let .failed(why):
                    strong("We couldn\u{2019}t show the address")
                    quiet(why)
                    link("Try again", id: "retry") { Task { await address.read() } }
                }
            }
        }
    }

    @ViewBuilder
    private func shown(_ goesTo: OrderAddressDTO) -> some View {
        strong(goesTo.streetLine)
            .accessibilityIdentifier("orderTracker.delivery.address")
        plain(goesTo.cityLine)
        if let note = goesTo.wayIn, !note.isEmpty {
            Text(OrderCarSide.said("Delivery note:", note))
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, Spacing.s1)
        }
        quiet(order.status == .completed
            ? "The shop doesn\u{2019}t see it any more. It\u{2019}s erased 30 days after delivery, or later while a refund is open."
            : "Only staff filling this order see it.")
        if order.delivery?.canChangeAddress == true || order.shipping?.canChangeAddress == true {
            link(address.isOpening ? "Opening\u{2026}" : "Change the address or note", id: "change") { Task { await address.change() } }
        }
    }

    /// What was packed and its seal, and for a day what was missing.
    @ViewBuilder private var sealed: some View {
        if let seal = order.delivery?.seal {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            OrderSealRow(seal: seal, identifier: "orderTracker.delivery.seal") { try await model.deliverySeal() }
        }
        if let help = order.help, help.isChoosing, help.reasons.contains(where: \.choosesItems) {
            link("Report something missing", id: "missing") { model.help.reportMissing(help) }
        }
    }

    private var leftOut: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.packageOpen, size: 18, color: Theme.Color.warningStrong)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                strong("Not in this order", size: 14)
                ForEach(Array(order.leftOut.enumerated()), id: \.offset) { _, entry in
                    plain(entry.words)
                    if let text = entry.text { quiet(text) }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("orderTracker.delivery.leftOut")
    }

    // What somebody typed is shown as it is: never read as formatting or a link.

    private func strong(_ words: String, size: CGFloat = 15) -> some View {
        Text(verbatim: words)
            .scaledFont(size, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func plain(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func quiet(_ words: String, size: CGFloat = 13) -> some View {
        Text(verbatim: words)
            .scaledFont(size)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func link(_ title: String, id: String, action: @escaping () -> Void) -> some View {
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
        .accessibilityIdentifier("orderTracker.delivery.\(id)")
    }
}

/// The address put right: the server says what can't be changed any more, and why.
@MainActor
struct OrderAddressSheet: View {
    enum Field: String, CaseIterable {
        case recipient, street, unit, city, state, zip, phone
        case wayIn = "way_in"
    }

    let shop: String
    let orderNumber: String
    let isShipped: Bool
    @Bindable var model: OrderAddressModel
    let onSaved: @MainActor () -> Void
    @FocusState private var focus: Field?
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 640

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    words("\(shop) \(isShipped ? "ships" : "brings") order \(orderNumber) here. The price stays the same.")
                    FittingColumns(minimum: 240, most: 2, spacing: Spacing.s3) {
                        ForEach(Field.allCases, id: \.self) { field($0) }
                    }
                    words("Another street can change the tax and the way there. Then it needs a new order: ask \(shop) to cancel this one, "
                        + "and all your money goes back.")
                    if let problem = model.problem {
                        StorefrontNotice(icon: .alertCircle, text: problem.text, tone: .error)
                            .accessibilityIdentifier("orderAddress.problem")
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Change the address")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { model.draft = nil }.disabled(model.isSaving) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                PantopusButton(title: "Save", kind: .business, isLoading: model.isSaving) {
                    Keyboard.close()
                    if await model.save() { onSaved() }
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                .accessibilityIdentifier("orderAddress.save")
            }
        }
        .onChange(of: model.problem) { _, problem in
            guard let problem else { return }
            focus = problem.field
            AccessibilityNotification.Announcement(problem.text).post()
        }
        .keepsTypedWords(true, isBusy: model.isSaving)
        .dismissesKeyboardOnTapOutside()
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .hiddenInAppSwitcher()
        .accessibilityIdentifier("orderAddress")
    }

    private func field(_ field: Field) -> some View {
        let look = Self.look(field)
        return PantopusTextField(
            look.label,
            text: Binding(
                get: { model.draft?.address[field] ?? "" },
                set: {
                    guard model.draft?.address[field] != $0 else { return }
                    model.draft?.address[field] = String($0.prefix(look.most))
                    model.typed()
                }
            ),
            placeholder: field == .wayIn ? "How to get in, or where to leave it" : "",
            keyboardType: field == .phone ? .phonePad : .default,
            contentType: look.content,
            identifier: "orderAddress.\(field.rawValue)"
        )
        .focused($focus, equals: field)
        .disabled(model.isSaving)
    }

    private struct Look {
        let label: String
        let most: Int
        var content: UITextContentType?
    }

    private static func look(_ field: Field) -> Look {
        switch field {
        case .recipient: Look(label: "Name", most: 80, content: .name)
        case .street: Look(label: "Street address", most: 120, content: .streetAddressLine1)
        case .unit: Look(label: "Apartment (optional)", most: 40, content: .streetAddressLine2)
        case .city: Look(label: "City", most: 80, content: .addressCity)
        case .state: Look(label: "State", most: 2, content: .addressState)
        case .zip: Look(label: "ZIP code", most: 10, content: .postalCode)
        case .phone: Look(label: "Phone (optional)", most: 20, content: .telephoneNumber)
        case .wayIn: Look(label: "Delivery note (optional)", most: 300)
        }
    }

    private func words(_ text: String) -> some View {
        Text(verbatim: text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private extension OrderAddressDTO {
    /// What a field shows and takes; an optional one left empty is none.
    subscript(field: OrderAddressSheet.Field) -> String {
        get {
            switch field {
            case .recipient: recipient
            case .street: street
            case .unit: unit ?? ""
            case .city: city
            case .state: state
            case .zip: zip
            case .phone: phone ?? ""
            case .wayIn: wayIn ?? ""
            }
        }
        set {
            switch field {
            case .recipient: recipient = newValue
            case .street: street = newValue
            case .unit: unit = newValue.isEmpty ? nil : newValue
            case .city: city = newValue
            case .state: state = newValue
            case .zip: zip = newValue
            case .phone: phone = newValue.isEmpty ? nil : newValue
            case .wayIn: wayIn = newValue.isEmpty ? nil : newValue
            }
        }
    }
}

// MARK: - Words

/// Where an order that is brought stands, in its buyer's words. The server's own where it has them.
enum OrderDeliveryWords {
    static func headline(_ order: StorefrontOrderDTO, _ delivery: OrderDeliveryDTO) -> String? {
        switch order.status {
        case .accepted, .preparing, .ready, .completed:
            order.statusText.flatMap { $0.isEmpty ? nil : $0 } ?? short(order.status, delivery)
        default: nil
        }
    }

    /// For an answer without words of its own.
    private static func short(_ status: StorefrontOrderStatus, _ delivery: OrderDeliveryDTO) -> String {
        switch delivery.state {
        case .out: "On its way"
        case .back: "Not delivered yet"
        case .done: delivery.isCollected ? "Collected" : "Delivered"
        case .here: status == .completed ? "Delivered" : "Accepted"
        }
    }

    /// The line under it. What there is to do (`delivery.line`) stands apart, in a box of its own.
    static func detail(_ order: StorefrontOrderDTO, _ delivery: OrderDeliveryDTO) -> String? {
        let shop = order.business.name
        func at(_ iso: String?) -> String? {
            StorefrontTime.date(iso).map { StorefrontTime.moment($0) }
        }
        if order.status == .completed {
            return [delivery.howText, at(delivery.deliveredAt)].compactMap(\.self).joined(separator: " at ")
        }
        if delivery.isCalledOff { return nil }
        switch delivery.state {
        case .out: return "It left \(shop)\(at(delivery.leftAt).map { " at \($0)" } ?? "")."
        case .back: return at(delivery.backAt).map { "\(shop) tried at \($0)." }
        case .here, .done: return delivery.line == nil ? "\(shop) brings it to you. You\u{2019}ll hear when it leaves." : nil
        }
    }

    /// Which of Sent, Accepted, On its way, Delivered it is at. Packed, or back at the shop, it isn't on its way, whatever happened before.
    /// Nil where it goes no way that these steps draw.
    static func step(_ status: StorefrontOrderStatus, _ delivery: OrderDeliveryDTO) -> Int? {
        guard !delivery.isCalledOff, !delivery.isCollected else { return nil }
        return switch status {
        case .pendingPayment, .placed, .other: 0
        case .accepted, .preparing: 1
        case .ready: delivery.state == .out ? 2 : 1
        case .completed: 3
        case .declined, .cancelled, .expired, .noShow: nil
        }
    }
}
