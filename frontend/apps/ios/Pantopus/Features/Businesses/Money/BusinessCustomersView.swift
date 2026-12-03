//
//  BusinessCustomersView.swift
//  Pantopus
//
//  "People you know" (board M3): everyone who has paid, booked or joined
//  something with the business, by first name — a search box, chips with the
//  server's counts, one row per person (how they first found you, what they
//  bought, since when) and the lock note. A row opens that person's history.
//

import SwiftUI

public struct BusinessCustomersView: View {
    @State private var viewModel: BusinessCustomersViewModel
    @State private var selected: BusinessCustomerDTO?
    private let onOpenPayouts: (@MainActor () -> Void)?

    public init(
        businessId: String,
        filter: BusinessCustomerFilter = .all,
        onOpenPayouts: (@MainActor () -> Void)? = nil
    ) {
        _viewModel = State(initialValue: BusinessCustomersViewModel(businessId: businessId, filter: filter))
        self.onOpenPayouts = onOpenPayouts
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                intro
                searchField
                chips
                stateBody
                lockNote
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s10)
        }
        .scrollDismissesKeyboard(.interactively)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appBg)
        .navigationTitle("People you know")
        .navigationBarTitleDisplayMode(.inline)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("customers.screen")
        .task { await viewModel.load() }
        // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
        .refreshable { await Task { await viewModel.refresh() }.value }
        .sheet(item: $selected) { customer in
            BusinessCustomerHistorySheet(
                businessId: viewModel.businessId,
                customer: customer,
                access: viewModel.access,
                onOpenPayouts: onOpenPayouts.map { open in
                    {
                        selected = nil
                        open()
                    }
                }
            )
        }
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
                .accessibilityIdentifier("customers.search")
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 44)
        .typesInFieldOnTap()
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
                            .foregroundStyle(isOn ? Theme.Color.primary700 : Theme.Color.appText)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.vertical, Spacing.s2)
                            .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(isOn ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isOn ? .isSelected : [])
                    .accessibilityIdentifier("customers.filter.\(option.rawValue)")
                }
            }
            .padding(.vertical, 1)
        }
    }

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                ForEach(0..<4, id: \.self) { _ in Shimmer(height: 92, cornerRadius: Radii.lg) }
            }
            .accessibilityIdentifier("customers.loading")
        case .empty:
            EmptyState(
                icon: .usersRound,
                headline: viewModel.query.isEmpty ? "No one here yet" : "No one by that name",
                subcopy: viewModel.query.isEmpty
                    ? "People show up here once they pay, book or join something with you."
                    : "Try another first name.",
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
                    if index > 0 {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                    }
                    CustomerRow(customer: customer, index: index) { selected = customer }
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

    private var lockNote: some View {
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
    let onOpen: @MainActor () -> Void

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
                    Text(customer.firstName)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(["\(customer.paidCount) paid", customer.lastText].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    HStack(spacing: Spacing.s2) {
                        CustomerBadge(broughtBy: customer.broughtBy, wayIn: customer.wayIn, wayText: customer.wayText)
                        if let since = BusinessMoneyFormat.shortMonth(customer.firstMet) {
                            Text("since \(since)")
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("customers.row.\(customer.userId)")
    }
}

/// "Pantopus · the map" (blue) or "You · your invoice" (grey).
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
