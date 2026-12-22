//
//  BusinessCustomersView.swift
//  Pantopus
//
//  "People you know" (board M3): everyone who has paid, booked or joined
//  something with the business, by first name — a search box, chips with the
//  server's counts, one row per person (how they first found you, what they
//  bought, since when) and the lock note. A row opens that person's history.
//  Wave F: the team's tags on each row and as filter chips, a Repeat badge,
//  and a person's dollar total only with `finance.view`.
//

import SwiftUI

public struct BusinessCustomersView: View {
    @State private var viewModel: BusinessCustomersViewModel
    /// The person whose history is open as a sheet (phones, narrow windows).
    @State private var selected: BusinessCustomerDTO?
    /// The person whose history is open beside the list (a big screen): their half-typed note asks before it goes.
    @State private var form = BesideForm<BusinessCustomerDTO>()
    /// Someone was listed since the page was opened.
    @State private var hasHadPeople = false
    /// The height the note has while it is alone on the page.
    @State private var pageHeight: CGFloat = 0
    @FocusState private var isSearching: Bool
    @Environment(\.dismiss) private var dismiss
    private let onOpenPayouts: (@MainActor () -> Void)?
    /// Opens a chat as the business from a person's history (Wave F); nil hides Message and Send quote.
    private let onOpenChat: (@MainActor (InboxConversationDestination) -> Void)?

    public init(
        businessId: String,
        filter: BusinessCustomerFilter = .all,
        onOpenPayouts: (@MainActor () -> Void)? = nil,
        onOpenChat: (@MainActor (InboxConversationDestination) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: BusinessCustomersViewModel(businessId: businessId, filter: filter))
        self.onOpenPayouts = onOpenPayouts
        self.onOpenChat = onOpenChat
    }

    public var body: some View {
        // On a big screen a person's history opens beside the list; elsewhere it opens as a sheet, as before.
        ListBesideDetail(opened: $form.opened, hasRows: hasSomeoneToPick, isNew: isNew) { beside in
            if isNew, WideLayout.isBigScreen {
                noteAlone
            } else {
                list(beside: beside)
            }
        } detail: { customer in
            history(customer, asSheet: false)
        } placeholder: {
            BesideListNote(
                icon: .usersRound,
                line: "Pick someone to see what they bought, booked and joined.",
                identifier: "customers.besidePlaceholder"
            )
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appBg)
        .navigationTitle("People you know")
        .navigationBarTitleDisplayMode(.inline)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("customers.screen")
        .task { await viewModel.load() }
        .onChange(of: hasPeople, initial: true) { _, has in if has { hasHadPeople = true } }
        .asksBeforeDiscarding($form) { dismiss() }
        .sheet(item: $selected) { customer in
            history(customer, asSheet: true)
        }
    }

    /// False once the list came back empty or couldn't be read: nothing beside it asks to pick someone then.
    private var hasSomeoneToPick: Bool {
        switch viewModel.state {
        case .loading, .loaded: true
        case .empty, .error: false
        }
    }

    private var hasPeople: Bool {
        if case .loaded = viewModel.state { true } else { false }
    }

    /// Nobody yet, or the first read failed: there is nobody to search, filter or pick.
    private var isNew: Bool {
        guard !hasHadPeople, viewModel.query.isEmpty, viewModel.tag == nil else { return false }
        return switch viewModel.state {
        case .loading, .loaded: false
        case .empty: viewModel.filter == .all || viewModel.counts?.all == 0
        case .error: true
        }
    }

    /// Until the first person a big screen has the note alone, in the middle of the page.
    private var noteAlone: some View {
        ScrollView {
            stateBody(beside: false)
                .centeredClearOfFold(minHeight: pageHeight)
        }
        .refreshable { await Task { await viewModel.refresh() }.value }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
    }

    private func list(beside: Bool) -> some View {
        ScrollViewReader { page in
            rows(beside: beside)
                .offersKeys(search: AppCommandAction(title: "Search by First Name") {
                    page.scrollTo(Self.fieldMark)
                    isSearching = true
                })
        }
    }

    private static let fieldMark = "businessCustomers.field"

    private func rows(beside: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                intro
                searchField.id(Self.fieldMark)
                chips
                tagChips
                stateBody(beside: beside)
                lockNote
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s10)
        }
        .scrollDismissesKeyboard(.interactively)
        // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
        .refreshable { await Task { await viewModel.refresh() }.value }
        .listKeys(people, opened: form.item?.id) { open($0, beside: beside) }
    }

    private var people: [BusinessCustomerDTO] {
        if case let .loaded(people) = viewModel.state { people } else { [] }
    }

    /// One person's history: as a sheet it closes before a chat or Payouts opens; beside the list it stays, and what
    /// it opens is pushed over both.
    private func history(_ customer: BusinessCustomerDTO, asSheet: Bool) -> some View {
        BusinessCustomerHistorySheet(
            businessId: viewModel.businessId,
            customer: customer,
            access: viewModel.access,
            canEditMeta: viewModel.canEditMeta,
            onOpenPayouts: onOpenPayouts.map { open in
                {
                    if asSheet { selected = nil }
                    open()
                }
            },
            onOpenChat: onOpenChat.map { open in
                { destination in
                    if asSheet { selected = nil }
                    open(destination)
                }
            },
            onUpdated: { viewModel.replace($0) },
            onGone: { viewModel.remove(userId: $0) }
        )
    }

    private var intro: some View {
        Text(introText)
            .font(.system(size: 15))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("customers.intro")
    }

    private var introText: String {
        let base = "Everyone who has paid, booked or joined something with you."
        guard let counts = viewModel.counts else { return base }
        let people = counts.all == 1 ? "1 person" : "\(counts.all) people"
        return "\(base) \(people), \(counts.new) new this month."
    }

    private var searchField: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.search, size: 16, color: Theme.Color.appTextMuted)
                .allowsHitTesting(false)
            TextField("Search by first name", text: $viewModel.query)
                .font(.system(size: 15))
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .focused($isSearching)
                .accessibilityIdentifier("customers.search")
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 44)
        .typesInFieldOnTap($isSearching)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(BusinessCustomerFilter.allCases) { option in
                    let isOn = viewModel.filter == option
                    Button { Task { await viewModel.select(option) } } label: {
                        Text(option.count(in: viewModel.counts).map { "\(option.label) · \($0)" } ?? option.label)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(isOn ? Theme.Color.business : Theme.Color.appText)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.vertical, Spacing.s2)
                            .background(isOn ? Theme.Color.businessBg : Theme.Color.appSurface)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(isOn ? Theme.Color.business : Theme.Color.appBorderStrong, lineWidth: 1))
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isOn ? .isSelected : [])
                    .accessibilityIdentifier("customers.filter.\(option.rawValue)")
                }
            }
            .padding(.vertical, 1)
        }
    }

    /// The team's tags, once any customer has one (Wave F): a tap shows only the people with it.
    @ViewBuilder private var tagChips: some View {
        if !viewModel.knownTags.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    Icon(.tag, size: 14, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    ForEach(viewModel.knownTags, id: \.self) { tag in
                        let isOn = viewModel.tag == tag
                        Button { Task { await viewModel.selectTag(tag) } } label: {
                            Text(tag)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.business)
                                .padding(.horizontal, Spacing.s3)
                                .padding(.vertical, 6)
                                .background(isOn ? Theme.Color.businessSolid : Theme.Color.businessBg)
                                .clipShape(Capsule())
                                .pointerLift(cornerRadius: Radii.pill)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Tag \(tag)")
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                        .accessibilityIdentifier("customers.tag.\(tag)")
                    }
                }
                .padding(.vertical, 1)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("customers.tags")
        }
    }

    @ViewBuilder private func stateBody(beside: Bool) -> some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                ForEach(0..<4, id: \.self) { _ in Shimmer(height: 92, cornerRadius: Radii.lg) }
            }
            .accessibilityIdentifier("customers.loading")
        case .empty:
            EmptyState(
                icon: .usersRound,
                headline: emptyHeadline,
                subcopy: viewModel.query.isEmpty && viewModel.tag == nil
                    ? "People show up here once they pay, book or join something with you."
                    : "Try another first name or tag.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("customers.empty")
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load people",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("customers.error")
        case let .loaded(customers):
            LazyVStack(spacing: Spacing.s0) {
                ForEach(Array(customers.enumerated()), id: \.element.id) { index, customer in
                    // One view a person: the arrow keys scroll to the person, not to the line over them.
                    VStack(spacing: Spacing.s0) {
                        if index > 0 {
                            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                        }
                        CustomerRow(
                            customer: customer,
                            index: index,
                            showsMoney: viewModel.canSeeMoney,
                            isOpened: beside && form.item?.id == customer.id
                        ) {
                            open(customer, beside: beside)
                        }
                        .listKeyHighlight(customer.id, cornerRadius: Radii.md)
                    }
                    .onAppear {
                        if customer.id == customers.last?.id {
                            Task { await viewModel.loadMoreIfNeeded() }
                        }
                    }
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("customers.list")
        }
    }

    /// The person already open is read again when their row is newer (a teammate's tag), as every tap on a phone does;
    /// while something is typed about them they stay as they are.
    private func open(_ customer: BusinessCustomerDTO, beside: Bool) {
        guard beside else {
            selected = customer
            return
        }
        if form.item?.id != customer.id || !form.hasChanges { form.show(customer) }
    }
}

private extension BusinessCustomersView {
    var emptyHeadline: String {
        if !viewModel.query.isEmpty { return "No one by that name" }
        if let tag = viewModel.tag { return "No one tagged \u{201C}\(tag)\u{201D}" }
        return "No one here yet"
    }

    var lockNote: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.lock, size: 16, color: Theme.Color.appTextSecondary)
                .padding(.top, 2)
            Text(
                "You see a first name, how each person first found you and what they bought. Never a last name, "
                    + "address, phone or email. Someone who hides from you leaves this list."
            )
            .font(.system(size: 14))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("customers.lockNote")
    }
}

/// One person: initial · first name · "N paid · last …" · badge · since.
@MainActor
struct CustomerRow: View {
    let customer: BusinessCustomerDTO
    let index: Int
    /// The person's dollar total, with `finance.view` only.
    var showsMoney = false
    /// Open beside the list (a big screen): the row is tinted.
    var isOpened = false
    let onOpen: @MainActor () -> Void

    /// "$45.00 in all", with `finance.view` and once something was paid.
    private var paidTotal: String? {
        guard showsMoney, customer.paidCount > 0, let paid = customer.paidText else { return nil }
        return "\(paid) in all"
    }

    /// The way-in badge and "since Dec 2026".
    @ViewBuilder private var wayInLine: some View {
        CustomerBadge(broughtBy: customer.broughtBy, wayIn: customer.wayIn, wayText: customer.wayText)
        if let since = BusinessMoneyFormat.shortMonth(customer.firstMet) {
            Text("since \(since)")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private static let tints: [(Color, Color)] = [
        (Theme.Color.primary100, Theme.Color.primary700),
        (Theme.Color.successBg, Theme.Color.successDk),
        (Theme.Color.roseBg, Theme.Color.rose),
        (Theme.Color.warningBg, Theme.Color.warningDeep),
        (Theme.Color.businessBg, Theme.Color.businessDark)
    ]

    var body: some View {
        Button { onOpen() } label: {
            HStack(alignment: .top, spacing: Spacing.s4) {
                let tint = Self.tints[index % Self.tints.count]
                ZStack {
                    Circle().fill(tint.0)
                    Text(String(customer.firstName.prefix(1)).uppercased())
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(tint.1)
                }
                .frame(width: 48, height: 48)
                .padding(.top, 4)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    HStack(spacing: Spacing.s2) {
                        Text(customer.firstName)
                            .font(.system(size: 17, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        if customer.paidCount >= 2 {
                            Text("Repeat")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(Theme.Color.successDk)
                                .padding(.horizontal, Spacing.s2)
                                .padding(.vertical, 2)
                                .background(Theme.Color.successBg)
                                .clipShape(Capsule())
                        }
                    }
                    Text(["\(customer.paidCount) paid", paidTotal, customer.lastText].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    // The way in reads whole ("You brought them · the Business Map"): "since" moves under it when both
                    // don't fit.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: Spacing.s2) { wayInLine }
                        VStack(alignment: .leading, spacing: Spacing.s1) { wayInLine }
                    }
                    if !customer.tags.isEmpty {
                        HStack(spacing: Spacing.s1) {
                            ForEach(customer.tags.prefix(3), id: \.self) { CustomerTagPill(text: $0) }
                            if customer.tags.count > 3 {
                                Text("+\(customer.tags.count - 3)")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                        }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Tagged \(customer.tags.joined(separator: ", "))")
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s4)
            .background(isOpened ? Theme.Color.businessBg : Color.clear, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerRowHover(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpened ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("customers.row.\(customer.userId)")
    }
}

/// "Pantopus · the map" (blue) or "You brought them · your invoice" (grey).
@MainActor
struct CustomerBadge: View {
    let broughtBy: String?
    let wayIn: String?
    var wayText: String?

    var body: some View {
        let byPantopus = broughtBy == "pantopus"
        Text(BusinessMoneyFormat.broughtByBadge(broughtBy: broughtBy, wayIn: wayIn, wayText: wayText))
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(byPantopus ? Theme.Color.primary700 : Theme.Color.appTextStrong)
            .lineLimit(1)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 3)
            .background(byPantopus ? Theme.Color.primary100 : Theme.Color.appSurfaceSunken)
            .clipShape(Capsule())
    }
}
