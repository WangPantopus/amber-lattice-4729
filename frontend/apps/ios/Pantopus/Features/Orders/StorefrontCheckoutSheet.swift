//
//  StorefrontCheckoutSheet.swift
//  Pantopus
//
//  "Your bag" (Wave D): where and when to pick up, the items, a coupon, how to pay, a tip, the server's lines and the
//  one button. Once the order is in, the same sheet shows it (`OrderTrackerView`). `StorefrontCheckoutModel` does the
//  work.
//

import SwiftUI

/// What opens the bag of a business.
struct StorefrontCheckoutTarget: Identifiable, Hashable {
    let businessId: String
    let businessName: String
    var places: [Storefront.Place] = []
    var openNow: [String: Bool] = [:]
    /// The locations of each item that isn't sold at all of them.
    var soldAt: [String: [String]] = [:]
    var takesCards = true
    var takesSchedule = false
    /// The items that are offered as a batch.
    var batches: [String: ItemBatchDTO] = [:]
    /// Where to park, while the shop brings orders out to the car.
    var parkAt: String?
    /// The pickup time a link asked for.
    var pickupAt: Date?
    /// What of a suggestion couldn't go in the bag.
    var missing: String?

    var id: String {
        businessId
    }
}

extension StorefrontCheckoutTarget {
    /// The bag at the business whose page this is; nil while it takes no orders.
    /// `menu`: the page's, with things from further down it.
    init?(_ page: BusinessProfileContent, menu: Storefront? = nil, pickupAt: Date? = nil) {
        guard let storefront = menu ?? page.storefront else { return nil }
        self.init(
            businessId: page.businessId,
            businessName: page.header.displayName,
            places: storefront.places,
            openNow: storefront.openNow,
            soldAt: Dictionary(storefront.items.compactMap { item in item.soldAt.map { (item.id, $0) } }) { first, _ in first },
            takesCards: storefront.commerce.prepaidAvailable,
            takesSchedule: storefront.takesSchedule,
            batches: Dictionary(storefront.items.compactMap { item in item.batch.map { (item.id, $0) } }) { first, _ in first },
            parkAt: storefront.commerce.carParkAt,
            pickupAt: pickupAt
        )
    }
}

@MainActor
struct StorefrontCheckoutSheet: View {
    @State var model: StorefrontCheckoutModel
    @State private var note = ""
    @State var typesCode = false
    @State var code = ""
    @State var typesTip = false
    @State var tipText = ""
    /// "Verify your phone", over the bag.
    @State var verifying: PhoneVerificationModel?
    /// The pickup times, over the bag.
    @State var picksTime = false
    @State var picksDelivery = false
    @State var typesGiftCode = false
    /// A line whose options are chosen again, over the bag; its item is read first.
    @State private var choosing: ChoosingAgain?
    @State private var isReadingItem = false
    @State private var cantChoose: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(RootTabModel.self) var rootTabs: RootTabModel?
    /// The sheet's width, for the bag in two columns on a wide sheet.
    @State private var width: CGFloat = 0
    let missing: String?
    private let openNow: [String: Bool]
    private let onClose: (@MainActor () -> Void)?

    init(target: StorefrontCheckoutTarget, onClose: (@MainActor () -> Void)? = nil) {
        _model = State(initialValue: StorefrontCheckoutModel(
            businessId: target.businessId,
            businessName: target.businessName,
            places: target.places,
            soldAt: target.soldAt,
            startsWith: target.takesCards ? .prepaid : .payAtPickup,
            takesSchedule: target.takesSchedule,
            batches: target.batches,
            parkAt: target.parkAt,
            pickupAt: target.pickupAt
        ))
        missing = target.missing
        openNow = target.openNow
        self.onClose = onClose
    }

    var body: some View {
        Group {
            if let order = model.placed {
                OrderTrackerView(orderId: order.id, seed: order, justPlaced: true, onBack: close) { again in
                    model.orderAgain(again)
                }
            } else {
                form
            }
        }
        .keepsTypedWords(model.placed == nil && isTyping, isBusy: model.isPlacing)
        .presentationDragIndicator(.visible)
        // A long form: a page-sized sheet on an iPad, where the bag lays out in two columns; phones keep their sheet.
        .presentationSizingPageOnIPad()
        // A sheet isn't in the screen's reading column: the placed order's bar stays inside the sheet.
        .environment(\.readableColumnInsets, .zero)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .dismissesKeyboardOnTapOutside()
        // The bag and its note are kept; a code or a tip being typed isn't. No key places an order: only the button does.
        .closesOnEscape(enabled: !model.isPlacing && (model.placed != nil || !isTyping), perform: close)
        .onReceive(NotificationCenter.default.publisher(for: .storefrontOpens)) { _ in if !model.isPlacing { close() } }
        // The last moment to order passes while the bag is open: it says so by itself.
        .task(id: model.lastMoment) {
            guard let end = model.lastMoment, end > Date() else { return }
            try? await Task.sleep(for: .seconds(end.timeIntervalSinceNow + 0.5))
            if !Task.isCancelled, !model.isPlacing, model.placed == nil { await model.price() }
        }
    }

    private var isTyping: Bool {
        (typesCode && !code.isEmpty) || (typesTip && !tipText.isEmpty) || typesGiftCode || model.delivery.isTyping
    }

    func close() {
        if let onClose { onClose() } else { dismiss() }
    }

    /// A sheet wide enough for two columns (the shared rule).
    private var isWide: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    private var form: some View {
        NavigationStack {
            Group {
                if let bag = model.bag {
                    ScrollViewReader { reader in
                        ScrollView {
                            // On a wide sheet: where and what (pickup, time, the lines, reward, coupon) in one column, how
                            // to pay and the total beside them. Elsewhere one column, in this order, as on a phone.
                            WideColumns {
                                VStack(alignment: .leading, spacing: Spacing.s4) {
                                    howYouGetIt
                                    if model.isBringing, !model.isNothingHere {
                                        broughtTo
                                    } else {
                                        pickup()
                                        if model.timeGone { timeGone }
                                        if model.showsTime { pickupTime(bag) }
                                        car
                                    }
                                    priceChanged
                                    lines(bag)
                                    reward(bag)
                                    coupon(bag)
                                }
                                .placeColumn(.leading, order: 0)
                                VStack(alignment: .leading, spacing: Spacing.s4) {
                                    payment
                                    giftCard(bag)
                                    if model.mode == .prepaid { tips }
                                    messages
                                    summary
                                    punchCardLine
                                }
                                // In one column the gap is the stack's own; beside the other column it is left out.
                                .padding(.top, Spacing.s4)
                                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                            }
                            .padding(Spacing.s4)
                            .frame(maxWidth: isWide ? .infinity : 640)
                            .frame(maxWidth: .infinity)
                        }
                        .scrollDismissesKeyboard(.interactively)
                        .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
                        // Nothing was ordered: why is said below the fold on a phone, under the button.
                        .onChange(of: model.isPlacing) { was, isPlacing in
                            guard was, !isPlacing, model.placed == nil else { return }
                            withAnimation { reader.scrollTo(whyId, anchor: .center) }
                        }
                    }
                } else {
                    EmptyState(
                        icon: .shoppingBag,
                        headline: "Your bag is empty",
                        subcopy: "Add something from \(model.businessName) and it shows up here.",
                        cta: EmptyState.CTA(title: "Back to the menu") { close() },
                        tint: Theme.Color.businessBg,
                        accent: Theme.Color.business
                    )
                    .frame(maxHeight: .infinity)
                    .accessibilityIdentifier("checkout.empty")
                }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Your bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { close() }
                        .disabled(model.isPlacing)
                        .accessibilityIdentifier("checkout.close")
                }
            }
        }
        .task {
            note = model.bag?.note ?? ""
            await model.open()
        }
        .onChange(of: model.codeRefused) { _, refused in if refused { typesCode = true } }
        .sheet(isPresented: $picksTime) {
            PickupTimeSheet(
                businessName: model.businessName,
                times: model.times,
                picked: model.bag?.pickup,
                noneWords: model.noTimesWords,
                onRead: { await model.readTimes() },
                onPick: { model.pick($0) }
            )
        }
        .sheet(isPresented: $picksDelivery) {
            DeliveryTimeSheet(businessName: model.businessName, delivery: model.delivery) { model.pick($0) }
        }
        .sheet(item: $verifying) { verifying in
            PhoneVerificationSheet(
                model: verifying,
                reason: "With a verified phone you can pay \(model.businessName) "
                    + (model.goesToCar ? "when they bring it out." : "at the counter when you pick up.")
            )
        }
        .sheet(item: $choosing) { choosing in
            StorefrontItemSheet(item: choosing.item, before: choosing.line) { model.change(choosing.line, to: $0) }
        }
        .accessibilityIdentifier("checkout")
    }

    private func chooseAgain(_ line: StorefrontBagLine) {
        guard !isReadingItem else { return }
        isReadingItem = true
        cantChoose = nil
        Task {
            do throws(StorefrontCheckoutModel.CantChoose) {
                let gone = model.problem?.soldOutOptionId
                choosing = try await ChoosingAgain(line: line, item: model.readItem(of: line).soldOut(gone))
            } catch {
                cantChoose = error.words
                AccessibilityNotification.Announcement(error.words).post()
            }
            isReadingItem = false
        }
    }
}

// MARK: - Pickup and items

extension StorefrontCheckoutSheet {
    func card(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3, content: content)
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    func title(_ text: String) -> some View {
        Text(text)
            .scaledFont(14, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    func pickup() -> some View {
        card {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.store, size: 18, color: Theme.Color.business)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Pick up at \(model.businessName)")
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    if model.places.count > 1, let place = model.pickupPlace {
                        Text(place.name)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("checkout.placeName")
                    }
                    if let address = model.pickupPlace?.address {
                        Text(address)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    if let preview = model.preview, preview.storeOpenNow, !model.isScheduling {
                        if let place = model.pickupPlace, openNow[place.id] == nil {
                            Text("Pickup hours are unavailable. Check with the shop before you go.")
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        } else if model.pickupPlace.flatMap({ openNow[$0.id] }) == true {
                            let ready = preview.estimatedPrepMinutes.map { " · Ready in about \($0) min" } ?? ""
                            Text("Open now\(ready)")
                                .scaledFont(13, weight: .semibold)
                                .foregroundStyle(Theme.Color.success)
                        }
                    }
                    if let words = model.comeTo, !model.goesToCar {
                        Text(words)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            if model.places.count > 1 {
                Menu {
                    Picker("Pick up at", selection: Binding(get: { model.pickupPlace?.id }, set: { model.setPlace($0) })) {
                        ForEach(model.places) { Text($0.name).tag(Optional($0.id)) }
                    }
                } label: {
                    HStack(spacing: Spacing.s1) {
                        Text("Change where")
                            .scaledFont(13, weight: .semibold)
                        Icon(.chevronDown, size: 13, color: Theme.Color.business)
                    }
                    .foregroundStyle(Theme.Color.business)
                    .pointerHighlight(outset: 6)
                    .hitArea(horizontal: 6, vertical: 12)
                }
                .accessibilityIdentifier("checkout.place")
            }
        }
    }

    /// The time they chose was a batch's, and isn't offered any more.
    var timeGone: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            StorefrontNotice(icon: .info, text: "The pickup time you chose isn't offered any more.", tone: .warning)
                .accessibilityIdentifier("checkout.when.gone")
            GhostButton(title: "Pick it up as soon as it's ready") { model.takeItNow() }
                .accessibilityIdentifier("checkout.when.now")
        }
    }

    /// As soon as possible, or a time they choose (Phase C1).
    func pickupTime(_ bag: StorefrontBag) -> some View {
        card {
            title("Pickup time")
            // Before a batch's window begins there is nothing to have as soon as possible.
            if !model.mustSchedule {
                Picker("Pickup time", selection: Binding(get: { model.isScheduling }, set: { model.schedule($0) })) {
                    Text("As soon as possible").tag(false)
                    Text("Schedule").tag(true)
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("checkout.when")
            }
            if model.isScheduling {
                Button { picksTime = true } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.calendarClock, size: 16, color: Theme.Color.business)
                        Text(bag.pickup.map { pick in
                            "\(pick.words)\(model.pickupZone.map { " (\($0))" } ?? "")"
                        } ?? "Choose a day and time")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(bag.pickup == nil ? Theme.Color.business : Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 46)
                    .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the pickup times")
                .accessibilityIdentifier("checkout.when.pick")
                if let lost = model.timeLost {
                    Text(lost)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.warningStrong)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("checkout.when.lost")
                } else if model.preview?.storeOpenNow == false, !model.mustSchedule {
                    Text("\(model.pickupPlaceName) is closed right now.")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .disabled(model.isPlacing)
    }

    func lines(_ bag: StorefrontBag) -> some View {
        card {
            ForEach(bag.lines) { line in
                lineRow(line)
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            }
            PantopusTextField(
                "A note for your order (optional)",
                text: $note,
                placeholder: model.isBringing ? "Anything they should know" : "Will be there in 15 min",
                identifier: "checkout.note"
            )
            .onChange(of: note) { _, new in
                if new.count > 300 { note = String(new.prefix(300)) }
                model.setNote(note)
            }
        }
    }

    func lineRow(_ line: StorefrontBagLine) -> some View {
        let left = model.problem?.short[line.itemId]
        return HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(line.name)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let made = [line.optionsText, line.note].compactMap({ $0 }).nilIfEmpty {
                    Text(made.joined(separator: " \u{00B7} "))
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let notHere = model.notHereWords(line) {
                    Text(notHere)
                        .scaledFont(12.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("checkout.line.notHere")
                } else if model.problem?.asksAgain(line) == true {
                    Text(model.problem?.optionSoldOut.map { "\($0) is sold out" } ?? "Its options changed")
                        .scaledFont(12.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                    Button { chooseAgain(line) } label: {
                        Text(isReadingItem ? "One moment\u{2026}" : "Choose again")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(isReadingItem || model.isPlacing)
                    .accessibilityLabel("Choose the options for \(line.name) again")
                    .accessibilityIdentifier("checkout.line.chooseAgain")
                    if let cantChoose {
                        Text(cantChoose)
                            .scaledFont(12.5)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("checkout.line.cantChoose")
                    }
                } else if let left {
                    Text(left > 0 ? "Only \(left) left" : model.overWords(line))
                        .scaledFont(12.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                } else {
                    if let words = model.batchWords(line) {
                        Text(words)
                            .scaledFont(12.5, weight: model.isApart ? .semibold : .regular)
                            .foregroundStyle(model.isApart ? Theme.Color.error : Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("checkout.line.batch")
                    }
                    if let price = priced(line) {
                        Text(price)
                            .scaledFont(13, weight: .semibold)
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
            Spacer(minLength: Spacing.s2)
            howMany(line)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("checkout.line")
    }
}

/// A line of the bag with its item as it is sold now.
private struct ChoosingAgain: Identifiable {
    let line: StorefrontBagLine
    let item: StorefrontItem

    var id: String {
        line.id
    }
}

private extension Array {
    var nilIfEmpty: Self? {
        isEmpty ? nil : self
    }
}
