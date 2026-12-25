//
//  PayWalletActions.swift
//  Pantopus
//
//  "Pay & Wallet" (Navigation & UX Simplification, founder 2026-12-20, spec 2.3): the Wallet with Pay · Request ·
//  Scan QR always at its top, even at $0.00, and what the person was asked to pay above the balance while anything is
//  owed. Pay and Request pick one of the person's connections and open the same "Pay" / "Request money" sheet a
//  one-to-one chat opens (money loop, December 3); the request's card lands in the chat with that person, as from the
//  chat. Scan QR reads a business's counter or pay-link QR (or any Pantopus link) and opens it in the app.
//

import SwiftUI

// MARK: - Pay · Request · Scan QR

/// One of the three, asked for from elsewhere in the app.
public enum PayWalletAsk: String, Hashable, Sendable {
    case pay, request, scan
}

/// The three buttons at the top of Pay & Wallet.
struct PayWalletTrio: View {
    let onPay: () -> Void
    let onRequest: () -> Void
    let onScan: () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            tile(icon: .send, label: "Pay", identifier: "payWallet.pay", action: onPay)
            tile(icon: .handCoins, label: "Request", identifier: "payWallet.request", action: onRequest)
            tile(icon: .qrCode, label: "Scan QR", identifier: "payWallet.scan", action: onScan)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("payWallet.trio")
    }

    private func tile(icon: PantopusIcon, label: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: Spacing.s2) {
                Circle()
                    .fill(Theme.Color.primary50)
                    .frame(width: 40, height: 40)
                    .overlay { Icon(icon, size: 19, strokeWidth: 2.2, color: Theme.Color.primaryInk) }
                Text(label)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s3)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.lg)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - To pay

/// What the person was asked to pay (`GET /api/businesses/invoices/received?state=owed`, the "To pay" list's read):
/// the first few with a Pay button each, and the whole list. Nothing while nothing is owed or the read fails.
@Observable
@MainActor
final class PayWalletToPayModel {
    private(set) var owed: [BusinessInvoiceDTO] = []
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func load() async {
        do {
            let response: BusinessInvoiceListResponse = try await api.request(
                BusinessInvoicesEndpoints.receivedInvoices(page: 1, pageSize: 50, state: "owed")
            )
            // A person's own "Pay" was paid at once: never something to pay (as the "To pay" list reads it).
            owed = response.invoices.filter { $0.kind != "payment" && $0.wayIn != "person_pay" }
        } catch {
            // Keep what showed: the card is only ever a shortcut to the list.
        }
    }
}

struct PayWalletToPayCard: View {
    let model: PayWalletToPayModel
    let onOpenInvoice: (String) -> Void
    let onSeeAll: () -> Void

    var body: some View {
        if !model.owed.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(alignment: .firstTextBaseline) {
                    Text("To pay")
                        .font(.system(size: 10.5, weight: .bold))
                        .tracking(0.8)
                        .textCase(.uppercase)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: Spacing.s2)
                    Button(action: onSeeAll) {
                        Text(model.owed.count > 3 ? "See all \(model.owed.count)" : "See all")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .hitArea(horizontal: 8, vertical: 15)
                    }
                    .buttonStyle(.plain)
                    .pointerHighlightsWords()
                    .accessibilityIdentifier("payWallet.toPay.seeAll")
                }
                VStack(spacing: Spacing.s0) {
                    ForEach(Array(model.owed.prefix(3).enumerated()), id: \.element.id) { index, invoice in
                        if index > 0 { Divider().background(Theme.Color.appBorderSubtle) }
                        row(invoice)
                    }
                }
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.warningLight, lineWidth: 1)
                )
            }
            .padding(.top, Spacing.s4)
            .accessibilityIdentifier("payWallet.toPay")
        }
    }

    private func row(_ invoice: BusinessInvoiceDTO) -> some View {
        Button { onOpenInvoice(invoice.id) } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.receiptText, size: 18, strokeWidth: 2, color: Theme.Color.warning)
                VStack(alignment: .leading, spacing: 2) {
                    Text(invoice.toPayTitle)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Text(InvoiceDetailViewModel.money(invoice.totalCents))
                        .scaledFont(12.5)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                Text("Pay")
                    .scaledFont(13, weight: .bold)
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 30)
                    .background(Theme.Color.primarySolid, in: Capsule())
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHover(cornerRadius: Radii.lg)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("payWallet.toPay.row")
    }
}

private extension BusinessInvoiceDTO {
    /// Who asked, as the invoice reads name them; what it is for when it says.
    var toPayTitle: String {
        let what = memo?.trimmingCharacters(in: .whitespacesAndNewlines)
        return [askerName, what].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }
}

// MARK: - Pick a connection

/// Pay or Request: which of the person's connections. A tap reads what the two of them may do with money
/// (`GET /api/money/people/:userId`) and opens the chat's own sheet with it.
struct PayWalletPersonPicker: View {
    let mode: PersonMoneyMode
    let onPicked: (PersonMoneyViewModel) -> Void
    let onScan: () -> Void
    let onClose: () -> Void
    /// Pay a business: "Order, book & shop" (lead, PR 6272 review); nil leaves the row out.
    var onBusiness: (() -> Void)?

    @State private var people: [RelationshipDTO] = []
    @State private var loaded = false
    @State private var failed = false
    @State private var search = ""
    @State private var opening: String?
    @State private var asking: Task<Void, Never>?
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                if mode == .pay {
                    Section {
                        if let onBusiness {
                            Button(action: onBusiness) {
                                Label {
                                    Text("A business: find it in Order, book & shop")
                                        .scaledFont(14, weight: .semibold)
                                        .foregroundStyle(Theme.Color.primaryInk)
                                } icon: {
                                    Icon(.store, size: 18, color: Theme.Color.primaryInk)
                                }
                                .pointerHighlightsWords()
                            }
                            .accessibilityIdentifier("payWallet.picker.business")
                        }
                        Button(action: onScan) {
                            Label {
                                Text("Paying a business at its counter? Scan its QR")
                                    .scaledFont(14, weight: .semibold)
                                    .foregroundStyle(Theme.Color.primaryInk)
                            } icon: {
                                Icon(.qrCode, size: 18, color: Theme.Color.primaryInk)
                            }
                            .pointerHighlightsWords()
                        }
                        .accessibilityIdentifier("payWallet.picker.scan")
                    }
                }
                Section {
                    if !loaded {
                        ForEach(0..<3, id: \.self) { _ in Shimmer(height: 40, cornerRadius: Radii.md) }
                    } else if failed {
                        Text("Couldn't load your connections. Pull down to try again.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    } else if shown.isEmpty {
                        Text(search.isEmpty
                            ? "Connect with someone first: money goes between connections."
                            : "No connection by that name.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityIdentifier("payWallet.picker.empty")
                    } else {
                        ForEach(shown, id: \.id) { relationship in
                            personRow(relationship)
                        }
                    }
                } header: {
                    Text("Your connections")
                }
            }
            .searchable(text: $search, prompt: "Search your connections")
            .autocorrectionDisabled()
            .refreshable { await load() }
            // Under the list, so it is seen whichever person was tapped.
            .safeAreaInset(edge: .bottom, spacing: Spacing.s0) {
                if let problem {
                    Text(problem)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.vertical, Spacing.s3)
                        .background(Theme.Color.errorBg)
                        .accessibilityIdentifier("payWallet.picker.problem")
                }
            }
            .mailClosesOnEscape("Cancel", perform: onClose)
            .navigationTitle(mode == .pay ? "Pay someone" : "Request money")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onClose)
                        .accessibilityIdentifier("payWallet.picker.cancel")
                }
            }
        }
        .task { await load() }
        // Closed while it asks about someone: that answer opens nothing.
        .onDisappear { asking?.cancel() }
        .accessibilityIdentifier("payWallet.picker")
        // On an iPad a card as tall as the people in it (a search changes nothing about it), up to the window's height.
        .presentationFitsRowsOnIPad(max(4, people.count), rowHeight: 60, rest: mode == .request ? 190 : onBusiness == nil ? 275 : 320)
    }

    private var shown: [RelationshipDTO] {
        let words = SearchWords(search)
        return words.isEmpty ? people : people.filter { words.match(Self.name(of: $0)) }
    }

    private static func name(of relationship: RelationshipDTO) -> String? {
        ConnectionsViewModel.displayName(for: relationship.otherUser)
    }

    private func personRow(_ relationship: RelationshipDTO) -> some View {
        let name = Self.name(of: relationship) ?? "Member"
        return Button {
            asking = Task { await open(relationship, name: name) }
        } label: {
            HStack(spacing: Spacing.s3) {
                Circle()
                    .fill(Theme.Color.primary50)
                    .frame(width: 36, height: 36)
                    .overlay {
                        Text(ConnectionsViewModel.initials(for: relationship.otherUser, displayName: name))
                            .scaledFont(13, weight: .bold)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .overlay { AvatarPhoto(url: ConnectionsViewModel.avatarURL(relationship.otherUser)) }
                    .accessibilityHidden(true)
                Text(name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                if opening == relationship.otherUser?.id {
                    ProgressView()
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges(vertical: 6)
        .disabled(opening != nil)
        .accessibilityIdentifier("payWallet.picker.person")
    }

    private func load() async {
        do {
            let connections = try await RelationshipsEndpoints.allAccepted { try await APIClient.shared.request($0) }
            people = connections.filter { $0.otherUser != nil }
            failed = false
        } catch {
            if !Task.isCancelled { failed = people.isEmpty }
        }
        loaded = true
    }

    private func open(_ relationship: RelationshipDTO, name: String) async {
        guard let userId = relationship.otherUser?.id, opening == nil else { return }
        opening = userId
        problem = nil
        defer { opening = nil }
        do {
            let moneyPeople: MoneyPeopleDTO = try await APIClient.shared.request(MoneyEndpoints.people(userId: userId))
            guard !Task.isCancelled else { return }
            onPicked(PersonMoneyViewModel(mode: mode, otherUserId: userId, otherName: name, people: moneyPeople))
        } catch {
            problem = MoneyErrorBody.message(for: error, fallback: "Couldn't start this. Try again.")
        }
    }
}
