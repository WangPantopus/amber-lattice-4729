//
//  OrderBookShopView.swift
//  Pantopus
//
//  "Order, book & shop" (Navigation & UX Simplification, founder 2026-12-20, spec 2.1b): the one door into local
//  commerce, behind 🔍 on Today and Pulse, Today's 🛍 Order & Book pill and the side menu's "Order, book & shop". A
//  search box ("Search food, items, services, or businesses…") with the business map one tap away while `business_map`
//  is on; four intent chips (Order pickup · Book a service · Ask for a quote · Open now); the person's own shortcuts
//  only when there are some (Order again, punch cards); then what matches: items with an unmistakable action pill
//  (Order · Book · Ask quote · Sold out) and businesses. Every read is one the app already makes (business search,
//  item search, the person's orders and punch cards); a failed one leaves its part out. Global search (people, homes,
//  tasks) stays one tap away at the end of the results.
//

import SwiftUI

/// Where the doorway's rows go, given by the stack that shows it.
struct OrderBookShopActions {
    let openBusiness: @MainActor (String) -> Void
    /// The business map, on what is asked for or (nil) where it was left; nil while `business_map` is off.
    let openMap: (@MainActor (BusinessMapOpening?) -> Void)?
    /// Global search (people, homes, tasks too), on what is typed here.
    let openSearch: @MainActor (String) -> Void
    /// The person's punch cards ("Orders, bookings & rewards" → Rewards).
    let openRewards: @MainActor () -> Void
    /// Adding a home, for a person with nowhere to look yet.
    let addHome: @MainActor () -> Void
    /// What people sell themselves (founder, 2026-12-27); nil while `marketplace` is off.
    var openMarketplace: (@MainActor () -> Void)?
    /// A card to send ("birthday card"), or with no kind all of them.
    let openCard: @MainActor (CardSheetList.Kind?, CardGoing) -> Void
    /// A screen of Pantopus the words ask for ("my receipts").
    let goTo: @MainActor (GoToPlace) -> Void
}

struct OrderBookShopView: View {
    let actions: OrderBookShopActions
    @State var model = OrderBookShopModel()
    @State private var asking = false
    @State private var goTo = GoToFinder()
    /// The room the page scrolls in.
    @State private var room = CGSize.zero
    /// The result open beside the others, on a big screen.
    @State var opened: OrderBookShopOpened?
    /// The width of the results and of what is open beside them.
    @State var pageWidth: CGFloat = 0
    @FocusState private var fieldFocused: Bool
    @Environment(\.dynamicTypeSize) var typeSize
    @Environment(\.openBeside) var openBeside

    var body: some View {
        Group {
            if WideLayout.mayBeBigScreen, openBeside != nil {
                besideResults { page }
            } else {
                page
            }
        }
        .background(Theme.Color.appBg)
        .navigationTitle("Order, book & shop")
        .navigationBarTitleDisplayMode(.inline)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task {
            async let shortcuts: Void = model.loadShortcuts()
            async let first: Void = model.search()
            _ = await (shortcuts, first)
        }
        .onChange(of: model.intent) { _, _ in Task { await model.search() } }
        .onChange(of: model.query) { _, words in
            model.scheduleSearch()
            goTo.find(words)
        }
        .sheet(isPresented: $asking) {
            DispatchNeedSheet(homeId: HomesStoreReads.requestHomeId) { asking = false }
        }
        .modifier(ReinventedLocationOffAlert())
        .accessibilityIdentifier("orderBookShop")
    }

    private static let boxMark = "orderBookShop.box"

    private var page: some View {
        ScrollViewReader { page in
            list
                .offersKeys(search: AppCommandAction(title: "Search Food, Items and Businesses") {
                    page.scrollTo(Self.boxMark)
                    fieldFocused = true
                })
                .onChange(of: opened) { before, now in keepInView(before, now, in: page) }
        }
    }

    private var list: some View {
        ScrollView {
            ListKeySections(spacing: Spacing.s3) {
                searchBox.modifier(OrderBookShopLine()).id(Self.boxMark)
                chips
                card.modifier(OrderBookShopLine())
                goToRows.modifier(OrderBookShopLine())
                shortcuts
                if model.intent == .quote, DispatchFlags.shared.isOn {
                    dispatchCard.modifier(OrderBookShopLine())
                }
                results
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s10)
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await Task { await model.search() }.value }
        .listKeys(opened: opened?.row, lines: resultLines, open: openResult)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { room = $0 }
        // The results take a big screen's width, two to four side by side. The page keeps it whatever it shows, so the
        // search box doesn't move when a search finds nothing.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !typeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
        )
    }

    // MARK: Search box

    /// On a big screen a note stands in the middle of what the search box, the chips and the link under it leave, and the
    /// shortcuts and "What do you need?" while they are there.
    var noteHeight: CGFloat {
        guard WideLayout.isBigScreen else { return 0 }
        let shortcuts: CGFloat = model.orderAgain.isEmpty && model.punchCards.isEmpty ? 0 : 52
        let card: CGFloat = model.intent == .quote && DispatchFlags.shared.isOn ? 76 : 0
        return max(0, room.height - 216 - shortcuts - card)
    }

    /// Chips run on past the page's margin, but not over the fold beside them.
    private var chipsRunOn: Bool {
        !WideLayout.splits(width: room.width, dynamicTypeSize: typeSize)
    }

    /// Around chips that end at the margin: room for the lift of the one under an iPad's pointer.
    private var liftRoom: CGFloat {
        chipsRunOn ? 0 : 6
    }

    private var searchBox: some View {
        HStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(.search, size: 17, color: Theme.Color.appTextMuted)
                    .allowsHitTesting(false)
                TextField("Search food, items, services, or businesses\u{2026}", text: $model.query)
                    .focused($fieldFocused)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit { Task { await model.search() } }
                    .font(.system(size: 15))
                    .accessibilityIdentifier("orderBookShop.field")
                if !model.query.isEmpty {
                    Button { model.clearQuery() } label: {
                        Icon(.x, size: 15, strokeWidth: 2.2, color: Theme.Color.appTextMuted)
                            .frame(width: 28, height: 28)
                            .pointerHighlight()
                            .hitArea(horizontal: 8, vertical: 8)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                    .accessibilityIdentifier("orderBookShop.clear")
                }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .typesInFieldOnTap($fieldFocused)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            if let openMap = actions.openMap {
                // What is typed and picked goes with it.
                Button { openMap(model.mapOpening(words: model.query)) } label: {
                    HStack(spacing: 5) {
                        Icon(.map, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                        Text("Map")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 44)
                    .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .contentShape(Rectangle())
                    .pointerLift(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Business map")
                .accessibilityIdentifier("orderBookShop.map")
            }
        }
    }

    // MARK: Intent chips

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(OrderBookShopIntent.allCases, id: \.self) { intent in
                    let on = model.intent == intent
                    Button {
                        model.intent = on ? nil : intent
                    } label: {
                        Text(intent.label)
                            .scaledFont(13.5, weight: .semibold)
                            .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .padding(.horizontal, Spacing.s3)
                            .frame(minHeight: 34)
                            .background(on ? Theme.Color.primarySolid : Theme.Color.appSurface, in: Capsule())
                            .overlay(Capsule().stroke(on ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                            .pointerLift(cornerRadius: Radii.pill)
                            .hitArea(vertical: 5)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("orderBookShop.intent.\(intent.rawValue)")
                }
            }
            .padding(.vertical, 2)
            .padding(liftRoom)
        }
        .modifier(OrderBookShopChipRow(runsOn: chipsRunOn, liftRoom: liftRoom))
    }

    // MARK: Shortcuts (only when there are some)

    @ViewBuilder private var shortcuts: some View {
        if !model.orderAgain.isEmpty || !model.punchCards.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    ForEach(model.orderAgain) { order in
                        let text = "Order again \u{00B7} \(order.business.name)"
                        shortcut(icon: .rotateCcw, text: text, identifier: "orderBookShop.orderAgain") {
                            StorefrontReorder.start(order)
                        }
                    }
                    ForEach(model.punchCards, id: \.id) { card in
                        let progress = card.progress.text ?? "\(card.progress.value) of \(card.program.target)"
                        shortcut(icon: .ribbon, text: "\(card.business.name) \u{00B7} \(progress)", identifier: "orderBookShop.punchCard") {
                            actions.openRewards()
                        }
                    }
                }
                .padding(.vertical, 2)
                .padding(liftRoom)
            }
            // In here, not on the whole: without shortcuts it would stand in the page as an empty row, with its gap.
            .modifier(OrderBookShopChipRow(runsOn: chipsRunOn, liftRoom: liftRoom))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("orderBookShop.shortcuts")
        }
    }

    private func shortcut(icon: PantopusIcon, text: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Icon(icon, size: 14, strokeWidth: 2.2, color: Theme.Color.business)
                Text(text)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 36)
            .background(Theme.Color.businessBg, in: Capsule())
            .pointerLift(cornerRadius: Radii.pill)
            .hitArea(vertical: 4)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    // MARK: "What do you need?" (Ask for a quote, while it is on)

    private var dispatchCard: some View {
        Button { asking = true } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.sparkles, size: 18, strokeWidth: 2.2, color: Theme.Color.magic)
                VStack(alignment: .leading, spacing: 2) {
                    Text("What do you need?")
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Ask Pantopus to match local pros, privately")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.magicBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.dispatch")
    }

    // MARK: Results

    /// One result a row on every iPhone; two to four side by side on an iPad, one each side of the open Duo's fold.
    func resultGrid(@ViewBuilder _ rows: @escaping () -> some View) -> some View {
        LevelCardGrid(minimum: 280, phoneSpacing: Spacing.s3, cards: rows)
    }

    /// How many results stand side by side in a page this wide, as `resultGrid` lays them: the arrow keys go by it.
    func resultsAcross(in width: CGFloat) -> Int {
        guard !typeSize.isAccessibilitySize else { return 1 }
        let room = width - 2 * WideLayout.margin(in: width)
        return WideLayout.gridColumnCount(width: room, phone: 1, minimum: 280, spacing: WideLayout.gap)
    }

    @ViewBuilder private var results: some View {
        if model.loading, model.businesses.isEmpty, model.items.isEmpty, model.listings.isEmpty {
            resultGrid {
                ForEach(0..<(WideLayout.isBigScreen ? 6 : 3), id: \.self) { _ in Shimmer(height: 76, cornerRadius: Radii.lg) }
            }
        } else if model.needsPlace {
            needsPlace
            globalSearch
        } else if model.failed {
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't search right now",
                subcopy: "Check your connection and try again.",
                cta: EmptyState.CTA(title: "Try again") { await model.search() }
            )
            .centeredClearOfFold(minHeight: noteHeight)
        } else if WideLayout.isBigScreen, hasNothing {
            nothing
        } else {
            if !model.shownItems.isEmpty {
                heading("Items")
                resultGrid { ForEach(model.shownItems) { item in itemRow(item).listKeyHighlight(item.id) } }
            }
            if let line = model.closestLine {
                BusinessMapClosestLine(text: line)
                    .modifier(OrderBookShopLine())
            }
            if !model.shownBusinesses.isEmpty {
                heading(model.searched.isEmpty ? "Businesses near you" : "Businesses on Pantopus")
                resultGrid { ForEach(model.shownBusinesses) { business in businessRow(business).listKeyHighlight(business.id) } }
            }
            if model.noneFit, let intent = model.intent, !model.loading {
                noneFit(intent)
            }
            places
            if model.isEmpty, !model.loading {
                Text(model.emptyWords)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.vertical, Spacing.s3)
                    .accessibilityIdentifier("orderBookShop.empty")
                marketplace
            }
            globalSearch
        }
    }

    /// Under "No businesses nearby yet.": the way on. It never says that something is for sale, because this page hasn't looked.
    @ViewBuilder var marketplace: some View {
        if let open = actions.openMarketplace {
            link(icon: .tag, "See what people sell in the Marketplace", identifier: "orderBookShop.marketplace", action: open)
        }
    }

    var globalSearch: some View {
        link(icon: .search, "Search people, homes and more", identifier: "orderBookShop.globalSearch") {
            actions.openSearch(model.query.trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }

    func heading(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .bold))
            .kerning(0.9)
            .foregroundStyle(Theme.Color.appTextMuted)
            .padding(.top, Spacing.s2)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A row of chips that scrolls sideways; on the half-folded Duo on one side of the crease.
private struct OrderBookShopChipRow: ViewModifier {
    let runsOn: Bool
    /// What the chips keep around them inside the row, taken off around it: they stand where they would without it.
    let liftRoom: CGFloat

    func body(content: Content) -> some View {
        content
            .scrollClipDisabled(runsOn)
            .padding(-liftRoom)
            .besideFold()
    }
}

/// A search box, a card of one line and small print stay about as wide as a page of text, at the page's leading edge; on
/// the half-folded Duo on one side of the crease.
struct OrderBookShopLine: ViewModifier {
    func body(content: Content) -> some View {
        content
            .frame(maxWidth: 640, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .besideFold()
    }
}

private extension OrderBookShopView {
    /// The screens of ours they ask for; this one is open already.
    @ViewBuilder var goToRows: some View {
        let places = goTo.places.filter { $0.key != "shop" }
        // Nothing at all while there are none: an empty row would keep its gap.
        if !places.isEmpty {
            GoToRows(places: places) { place in
                fieldFocused = false
                actions.goTo(place)
            }
        }
    }

    /// The card the words ask for ("birthday card for my sister"), matched on this phone, over what the shops have.
    @ViewBuilder var card: some View {
        if let answer = CardSearchAnswer.Answer(model.query, in: HolidayCardDoors.shared.sheet) {
            CardSearchAnswer(
                answer: answer,
                onOpen: { kind, going in
                    fieldFocused = false
                    actions.openCard(kind, going)
                },
                onAll: {
                    fieldFocused = false
                    actions.openCard(nil, CardGoing())
                }
            )
        }
    }
}
