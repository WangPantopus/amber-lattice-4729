//
//  FewFoundSection.swift
//  Pantopus
//
//  "Shops you could try" and "Watch for this", after an item search that finds little (`FewFoundModel`). The shops are
//  the business map's: what one of them has or asks for isn't known, so a row says who and where it is and leads to the
//  map, its own website and directions; never to a price, a rating or a bag.
//

import SwiftUI

struct FewFoundSection: View {
    let words: String
    /// Where a person with no home looks; nil is around the home.
    let around: UserCoordinate?
    let openMap: (@MainActor (BusinessMapOpening?) -> Void)?
    @State private var model = FewFoundModel()
    @State private var watches = ShopWatches()
    @State private var showsWatches = false
    @Environment(\.openURL) private var openURL

    private var ask: FewFoundModel.Ask {
        FewFoundModel.Ask(words: words, around: around)
    }

    /// One card on a phone. On a big screen every shop has its own, in the page's columns, and so has the watch.
    private var apart: Bool {
        WideLayout.isBigScreen
    }

    var body: some View {
        VStack(alignment: .leading, spacing: apart ? Spacing.s3 : 0) {
            if model.reading, model.shops.isEmpty {
                Shimmer(height: 64, cornerRadius: Radii.lg).padding(apart ? 0 : Spacing.s3).modifier(OrderBookShopLine())
                line
            }
            if !model.shops.isEmpty { shops }
            if model.unread, !model.reading {
                note("We couldn\u{2019}t look for other shops just now.", way: "Try again") { await model.readShops(ask) }
                line
            } else if model.none, !model.reading {
                note("We don\u{2019}t know of other shops near there that sell it.")
                line
            }
            if model.watchesUnread {
                note("We couldn\u{2019}t check what you\u{2019}re watching for.", way: "Try again") { await model.readWatch(ask) }
            } else {
                watch.modifier(FewFoundCard(isOn: apart)).modifier(OrderBookShopLine())
            }
        }
        .modifier(FewFoundCard(isOn: !apart))
        .task(id: ask) { await model.read(ask) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("fewFound")
    }

    /// Between two parts of the one card.
    @ViewBuilder private var line: some View {
        if !apart { Theme.Color.appBorder.frame(height: 1) }
    }

    // MARK: The shops

    private var shops: some View {
        VStack(alignment: .leading, spacing: apart ? Spacing.s3 : 0) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Shops you could try")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                small(
                    "They\u{2019}re from a public directory. We don\u{2019}t know what they have or what it costs, "
                        + "so check with them before you go."
                )
            }
            .padding(apart ? 0 : Spacing.s3)
            .padding(.top, apart ? Spacing.s2 : 0)
            .modifier(OrderBookShopLine())
            line
            // Wide enough for the three ways side by side, and two across on the open Duo held upright.
            LevelCardGrid(minimum: 304, phoneSpacing: apart ? Spacing.s3 : 0) {
                ForEach(model.shops) { shop in
                    VStack(alignment: .leading, spacing: 0) {
                        row(shop)
                        line
                    }
                    .modifier(FewFoundCard(isOn: apart))
                }
            }
            small(BusinessMapWords.sources).padding(apart ? 0 : Spacing.s3).modifier(OrderBookShopLine())
            line
        }
    }

    private func row(_ shop: BusinessItemSearchResponse.Shop) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                Text(shop.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                small(Self.facts(shop))
            }
            .accessibilityElement(children: .combine)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { ways(shop) }
                HStack(spacing: Spacing.s1) { ways(shop) }
                VStack(alignment: .leading, spacing: Spacing.s2) { ways(shop) }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("fewFound.shop")
    }

    @ViewBuilder private func ways(_ shop: BusinessItemSearchResponse.Shop) -> some View {
        if let openMap {
            way("Map", icon: .map, spoken: "\(shop.name) on the map") { openMap(.link(id: shop.id, lat: shop.lat, lng: shop.lng)) }
        }
        if let site = shop.website.flatMap(Self.site) {
            way("Website", icon: .globe, spoken: "\(shop.name)\u{2019}s website") { openURL(site) }
        } else if let number = shop.phone.flatMap(BusinessMapOpen.call) {
            // Without a website, the one other way to ask them.
            way("Call", icon: .phone, spoken: "Call \(shop.name)") { openURL(number) }
        }
        MapsAsk { ask in
            way("Directions", icon: .navigation, spoken: "Directions to \(shop.name)") {
                ask(.point(latitude: shop.lat, longitude: shop.lng, name: shop.name))
            }
        }
    }

    private func way(_ title: String, icon: PantopusIcon, spoken: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Icon(icon, size: 14, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                Text(title)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .lineLimit(1)
                    .fixedSize()
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 36)
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
            .hitArea(vertical: 4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken)
    }

    /// "Bakery · 1.6 mi · Open now", and how old its listing is: the shop may have changed since.
    private static func facts(_ shop: BusinessItemSearchResponse.Shop) -> String {
        let hours = shop.openNow.map { $0 ? "Open now" : "Closed now" }
        return [
            shop.category.map(BusinessMapWords.kindLabel), String(format: "%.1f mi", max(shop.distanceMiles, 0.1)), hours,
            listed(shop.listedOn)
        ].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }

    private static func listed(_ day: String?) -> String? {
        guard let day, let date = try? Date(day, strategy: .iso8601.year().month().day()) else { return nil }
        return "listing from \(date.formatted(.dateTime.month(.wide).year()))"
    }

    /// Only a web page: a listing's link is somebody else's words.
    private static func site(_ text: String) -> URL? {
        let link = text.contains("://") ? text : "https://\(text)"
        guard let url = URL(string: link), ["https", "http"].contains(url.scheme?.lowercased()) else { return nil }
        return url
    }

    // MARK: Watch for this

    private var watch: some View {
        let elsewhere = model.isElsewhere(ask), paused = model.isPaused && !elsewhere
        let running = model.watch != nil && !elsewhere && !paused
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            small(watchWords(elsewhere: elsewhere))
            Button {
                Task {
                    if paused { await model.goOn(ask) } else if running { await model.stop() } else { await model.start(ask) }
                }
            } label: {
                Text(elsewhere ? "Watch here" : paused ? "Go on" : running ? "Stop watching" : "Watch for this")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(running ? Theme.Color.appText : Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(running ? Theme.Color.appSurface : Theme.Color.primarySolid, in: Capsule())
                    .overlay(Capsule().stroke(running ? Theme.Color.appBorder : .clear, lineWidth: 1))
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .disabled(model.changing || !model.knowsWatches)
            .accessibilityIdentifier("fewFound.watch")
            if model.watch != nil || model.problem == ShopWatches.full {
                ShopWatchButton(title: "Your watches", isBusy: false) { showsWatches = true }
                    .accessibilityIdentifier("fewFound.watches")
            }
            if let problem = model.problem {
                Text(problem)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("fewFound.problem")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(isPresented: $showsWatches, onDismiss: { Task { await model.readWatch(ask) } }, content: {
            ShopWatchesSheet(watches: watches) { link in
                showsWatches = false
                Task {
                    // Once the sheet is off the page.
                    try? await Task.sleep(for: .milliseconds(500))
                    DeepLinkRouter.shared.handle(path: link)
                }
            }
        })
    }

    private func watchWords(elsewhere: Bool) -> String {
        let miles = Int(FewFoundModel.miles)
        if elsewhere {
            return "Your watch for \u{201C}\(words)\u{201D} is around another area\(model.isPaused ? ", and paused" : ""). "
                + "Watch here to move it, for \(FewFoundModel.days) days."
        }
        if model.isPaused, let end = model.endText {
            return "Your watch for \u{201C}\(words)\u{201D} is paused. It ends \(end) either way."
        }
        if let end = model.endText {
            return "Watching for \u{201C}\(words)\u{201D} until \(end). "
                + "We\u{2019}ll tell you when a shop or a person within \(miles) miles adds it."
        }
        return "We can tell you when a shop or a person within \(miles) miles adds \u{201C}\(words)\u{201D}. "
            + "It lasts \(FewFoundModel.days) days, and only you see it."
    }

    // MARK: Words

    private func small(_ text: String) -> some View {
        Text(text)
            .scaledFont(12.5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func note(_ text: String, way: String? = nil, action: (() async -> Void)? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            small(text)
            if let way, let action {
                Button { Task { await action() } } label: {
                    Text(way)
                        .scaledFont(12.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .hitArea(horizontal: 6, vertical: 14)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(apart ? 0 : Spacing.s3)
        .modifier(OrderBookShopLine())
    }
}

/// The page's card, around the section on a phone and around each part of it on a big screen.
private struct FewFoundCard: ViewModifier {
    let isOn: Bool

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        content
            .background(isOn ? Theme.Color.appSurface : .clear, in: shape)
            .overlay(shape.stroke(isOn ? Theme.Color.appBorder : .clear, lineWidth: 1))
    }
}
