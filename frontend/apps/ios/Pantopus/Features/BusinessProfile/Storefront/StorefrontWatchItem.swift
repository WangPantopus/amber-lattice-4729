//
//  StorefrontWatchItem.swift
//  Pantopus
//
//  "Watch this item", in an item's sheet: we tell the person once when it is back, when one costs no more than their price with
//  tax, or when a pickup time opens on a day. The server decides with the bag's own total, right before it tells.
//

import SwiftUI

@MainActor
struct StorefrontWatchItem<Choices: View>: View {
    let item: StorefrontItem
    let shop: StorefrontShop
    /// The options chosen so far, and the needed one still open.
    let optionIds: [String]
    let missing: String?
    /// Closes the sheet this is in, then opens another page.
    let onLeave: @MainActor (String) -> Void
    /// Where to choose them, for an item that is sold out: its sheet shows none elsewhere.
    @ViewBuilder let choices: Choices

    @State private var watches = ShopWatches()
    @State private var isOpen = false
    /// Nil until one is tapped: the first one there is.
    @State private var picked: ShopWatchWish?
    @State private var price = ""
    @State private var day: Date?
    @State private var days = ShopWatches.days
    @State private var wrong: String?
    @State private var wasThere = false
    @State private var showsAll = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private static var terms: [Int] {
        [30, 60, 90]
    }

    private var isSoldOut: Bool {
        item.whyNot != nil
    }

    private var wish: ShopWatchWish {
        picked ?? (isSoldOut ? .stock : .price)
    }

    /// The first location that sells it, as "How you can get it" says.
    private var place: Storefront.Place? {
        shop.storefront.places.first { item.soldAt?.contains($0.id) ?? true }
    }

    private var mine: [ShopWatchDTO] {
        let all = watches.list?.watches.filter { $0.itemId == item.id } ?? []
        return all.filter { !$0.isOver } + all.filter(\.isOver)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            head
            if isOpen {
                line
                form
            }
            if wasThere {
                line
                small("You had this watch already, so we changed it.").padding(.vertical, Spacing.s3)
            }
            if watches.isUnread, watches.list == nil {
                line
                small("We couldn\u{2019}t check what you\u{2019}re watching.").padding(.top, Spacing.s3)
                ShopWatchButton(title: "Try again", isBusy: false) { await watches.read() }
            }
            ForEach(mine) { watch in
                line
                ShopWatchRow(watch: watch, watches: watches)
            }
            if watches.list?.watches.isEmpty == false {
                line
                ShopWatchButton(title: "Your watches", isBusy: false) { showsAll = true }
                    .accessibilityIdentifier("storefront.watch.all")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storefront.item.watch")
        .task { await watches.read() }
        .sheet(isPresented: $showsAll) {
            ShopWatchesSheet(watches: watches) { link in
                showsAll = false
                onLeave(link)
            }
        }
    }

    private var line: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
    }

    // MARK: - What it is

    private var opener: some View {
        Button { isOpen = true } label: {
            Text(mine.contains { !$0.isOver } ? "Add another" : "Watch")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 34)
                .background(Theme.Color.businessBg, in: Capsule())
                .pointerHighlight(cornerRadius: Radii.pill)
                .hitArea(horizontal: 4, vertical: 5)
        }
        .buttonStyle(.plain)
        .fixedSize()
        .disabled(watches.list == nil && !watches.isUnread)
        .accessibilityIdentifier("storefront.watch.open")
    }

    private var head: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.bell, size: 18, color: Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Watch this item")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                small("\(offer) Only you see it, and nothing is bought or held.")
                // Beside it the words would be left a column of one or two each.
                if !isOpen, typeSize.isAccessibilitySize { opener.padding(.top, Spacing.s2) }
            }
            Spacer(minLength: Spacing.s0)
            if !isOpen, !typeSize.isAccessibilitySize { opener }
        }
        .padding(.vertical, Spacing.s3)
    }

    private var offer: String {
        if isSoldOut { return "We can tell you once, when it\u{2019}s back." }
        return shop.storefront.takesSchedule
            ? "We can tell you once, when it costs less or a pickup time opens."
            : "We can tell you once, when it costs less."
    }

    // MARK: - What to wait for

    private var form: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if isSoldOut, !item.options.isEmpty { choices }
            VStack(alignment: .leading, spacing: Spacing.s0) {
                title("Tell me when")
                if isSoldOut { radio(.stock, "It\u{2019}s back in stock") }
                radio(.price, isSoldOut ? "It\u{2019}s back and costs no more than my price" : "It costs no more than my price")
                if wish == .price {
                    PantopusTextField(
                        "The most you\u{2019}d pay for one, tax included",
                        text: $price,
                        placeholder: "7.50",
                        keyboardType: .decimalPad,
                        identifier: "storefront.watch.price",
                        leadingText: "$"
                    )
                    .padding(.leading, Self.indent)
                    .padding(.bottom, Spacing.s2)
                }
                if shop.storefront.takesSchedule {
                    radio(
                        .pickup,
                        isSoldOut ? "It\u{2019}s back, with a pickup time on a day I choose" : "A pickup time opens on a day I choose"
                    )
                    if wish == .pickup { dayField }
                }
            }
            if wish != .pickup {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    title("For how long")
                    Picker("For how long", selection: $days) {
                        ForEach(Self.terms, id: \.self) { Text("\($0) days").tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("storefront.watch.days")
                }
            }
            if let place, shop.storefront.places.count > 1 { small("For pickup at \(place.name).") }
            if let wrong {
                Text(wrong)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("storefront.watch.wrong")
            }
            ShopWatchProblem(watches: watches, about: ShopWatches.starting)
            HStack(spacing: Spacing.s4) {
                Button { Task { await start() } } label: {
                    Text("Start watching")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(Theme.Color.businessSolid, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .pointerLift()
                        .opacity(watches.busy == nil ? 1 : 0.5)
                }
                .buttonStyle(.plain)
                .disabled(watches.busy != nil)
                .accessibilityIdentifier("storefront.watch.start")
                ShopWatchButton(title: "Cancel", isBusy: false) { close() }
                    .accessibilityIdentifier("storefront.watch.cancel")
            }
        }
        .padding(.vertical, Spacing.s3)
    }

    /// Under the words of a choice, past its circle.
    private static var indent: CGFloat {
        30
    }

    private func radio(_ one: ShopWatchWish, _ words: String) -> some View {
        let isOn = wish == one
        return Button {
            picked = one
            wrong = nil
            watches.forget(ShopWatches.starting)
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(isOn ? .checkCircle : .circle, size: 18, color: isOn ? Theme.Color.business : Theme.Color.appTextMuted)
                Text(words)
                    .scaledFont(14, weight: isOn ? .semibold : .regular)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("storefront.watch.\(one.rawValue)")
    }

    // MARK: - The day, by the shop's own clock

    private var calendar: Calendar {
        var there = Calendar(identifier: .gregorian)
        there.timeZone = place?.timezone.flatMap(TimeZone.init(identifier:)) ?? .current
        return there
    }

    private var dayField: some View {
        let today = calendar.startOfDay(for: Date())
        let last = calendar.date(byAdding: .day, value: 89, to: today) ?? today
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            DatePicker(selection: Binding(get: { day ?? today }, set: { day = $0 }), in: today...last, displayedComponents: .date) {
                small("The day you\u{2019}d pick it up, at the shop. The watch ends with it.")
            }
            .tint(Theme.Color.business)
            .environment(\.timeZone, calendar.timeZone)
            .environment(\.calendar, calendar)
            .accessibilityIdentifier("storefront.watch.day")
        }
        .padding(.leading, Self.indent)
    }

    private var dayWords: String {
        let parts = calendar.dateComponents([.year, .month, .day], from: day ?? Date())
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    // MARK: - Starting it

    private func start() async {
        wrong = nil
        wasThere = false
        if let missing {
            wrong = "Choose \(missing) first."
            return
        }
        let cents = Self.cents(price)
        if wish == .price, (cents ?? 0) < 50 {
            wrong = "Type a price of $0.50 or more, like 7.50."
            return
        }
        var body = StartShopWatchBody(itemId: item.id, optionIds: optionIds, locationId: place?.id, wish: wish)
        switch wish {
        case .price: body.maxTotalCents = cents
        case .pickup: body.pickupDay = dayWords
        case .stock: break
        }
        if wish != .pickup { body.days = days }
        guard let updated = await watches.start(body) else { return }
        close()
        wasThere = updated
    }

    private func close() {
        isOpen = false
        wrong = nil
        price = ""
        day = nil
        picked = nil
        watches.forget(ShopWatches.starting)
    }

    /// "7", "7.5", "$7.50", and "7,50" as some keypads have it, in cents; nil for what is no price.
    static func cents(_ typed: String) -> Int? {
        let bare = typed.filter { !$0.isWhitespace && $0 != "$" }
        let plain = bare.contains(".") ? bare.replacingOccurrences(of: ",", with: "") : bare.replacingOccurrences(of: ",", with: ".")
        guard plain.wholeMatch(of: /\d{1,5}(\.\d{1,2})?/) != nil, let amount = Decimal(string: plain) else { return nil }
        return NSDecimalNumber(decimal: amount * 100).intValue
    }

    // MARK: - Words

    private func title(_ text: String) -> some View {
        Text(text)
            .scaledFont(14, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    private func small(_ text: String) -> some View {
        Text(text)
            .scaledFont(12.5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}
