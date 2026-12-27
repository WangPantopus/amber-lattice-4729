//
//  GoodsEndings.swift
//  Pantopus
//
//  How an item's problem ends between the two people, and a rental's deposit (Track A Sub-Wave 2C; addendum
//  `ta-goods` 2C.14): "It's fine after all" (the person whose money it is; the item goes back to where it stood) or
//  "Give it all back" (the person who would be paid; every hold released, anything taken refunded in full); the owner
//  of a rental asks to keep some or all of the deposit, the renter agrees or leaves it to the Pantopus team. The
//  server says who may do which (`actions`); nothing here moves money by itself.
//

import SwiftUI

// MARK: - What the server says

/// `rental.deposit` as built: the amount, whether a part may be kept, and a proposal to answer.
public struct GoodsDepositDTO: Decodable, Sendable, Hashable {
    public let cents: Int?
    public let text: String?
    public let keepPart: Bool
    public let proposal: GoodsDepositProposalDTO?

    private enum CodingKeys: String, CodingKey {
        case cents, text, proposal
        case keepPart = "keep_part"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cents = c.lenient(Int.self, forKey: .cents)
        text = c.lenient(String.self, forKey: .text)
        keepPart = c.lenient(Bool.self, forKey: .keepPart) ?? false
        proposal = c.lenient(GoodsDepositProposalDTO.self, forKey: .proposal)
    }
}

/// The owner's ask to keep part of a deposit: what they keep, what goes back, why, and the terms the renter agrees to.
public struct GoodsDepositProposalDTO: Decodable, Sendable, Hashable {
    public let keptText: String?
    public let backText: String?
    public let notes: String?
    public let termsDigest: String?

    private enum CodingKeys: String, CodingKey {
        case notes
        case keptText = "kept_text"
        case backText = "back_text"
        case termsDigest = "terms_digest"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        keptText = c.lenient(String.self, forKey: .keptText)
        backText = c.lenient(String.self, forKey: .backText)
        notes = c.lenient(String.self, forKey: .notes)
        termsDigest = c.lenient(String.self, forKey: .termsDigest)
    }
}

/// An item's handoff record as built: `{ before: { media }, after: { media }, handoff: { media } }`.
public struct GoodsProofDTO: Decodable, Sendable, Hashable {
    public let before: [DispatchPhotoDTO]
    public let after: [DispatchPhotoDTO]

    private enum CodingKeys: String, CodingKey {
        case before, after
    }

    private struct Step: Decodable {
        let media: [DispatchPhotoDTO]

        private enum CodingKeys: String, CodingKey {
            case media
        }

        init(from decoder: any Decoder) throws {
            media = try decoder.container(keyedBy: CodingKeys.self).lossyList(DispatchPhotoDTO.self, forKey: .media)
        }
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        before = c.lenient(Step.self, forKey: .before)?.media ?? []
        after = c.lenient(Step.self, forKey: .after)?.media ?? []
    }
}

/// The condition photos the two took, at pickup and at return, for either of them to look at.
struct GoodsConditionPhotos: View {
    let proof: GoodsProofDTO

    var body: some View {
        if !proof.before.isEmpty || !proof.after.isEmpty {
            Group {
                if WideLayout.isBigScreen, !proof.before.isEmpty, !proof.after.isEmpty {
                    // Next to each other, to compare.
                    HStack(alignment: .top, spacing: Spacing.s4) {
                        VStack(alignment: .leading, spacing: Spacing.s2) { atPickup }
                        VStack(alignment: .leading, spacing: Spacing.s2) { atReturn }
                    }
                } else {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        if !proof.before.isEmpty { atPickup }
                        if !proof.after.isEmpty { atReturn }
                    }
                }
            }
            .accessibilityIdentifier("goods.conditionPhotos")
        }
    }

    @ViewBuilder private var atPickup: some View {
        DispatchHeading(text: "At pickup")
        DispatchPhotoStrip(photos: proof.before, size: 80)
    }

    @ViewBuilder private var atReturn: some View {
        DispatchHeading(text: "At return")
        DispatchPhotoStrip(photos: proof.after, size: 80)
    }
}

/// Who the other person is to the owner, by what kind of item it is.
func goodsPartyLabel(routeMode: String?, owner: Bool) -> String {
    guard owner else { return "From" }
    return switch routeMode {
    case "item_rent": "Renting"
    case "item_borrow": "Borrowing"
    case "item_free": "Taking it"
    default: "Buying"
    }
}

/// `POST /goods/:id/resolve { outcome }`.
public struct GoodsResolveBody: Encodable, Sendable, Hashable {
    /// `sorted` or `give_back`.
    public let outcome: String
}

/// `POST /goods/:id/deposit`: the owner's `{ kept_cents, notes? }`, or the renter's `{ accept, terms_digest? }`.
public struct GoodsDepositBody: Encodable, Sendable, Hashable {
    public var keptCents: Int?
    public var notes: String?
    public var accept: Bool?
    public var termsDigest: String?

    private enum CodingKeys: String, CodingKey {
        case notes, accept
        case keptCents = "kept_cents"
        case termsDigest = "terms_digest"
    }
}

public extension DispatchGoodsEndpoints {
    /// `POST /goods/:id/resolve { outcome }` — ends a problem between the two. Route `backend/routes/dispatchGoods.js`
    /// (addendum `ta-goods` 2C.14).
    static func resolve(id: String, outcome: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/goods/\(id)/resolve", body: GoodsResolveBody(outcome: outcome), timeout: 40)
    }

    /// `POST /goods/:id/deposit` — a rental's deposit after a problem. Route `backend/routes/dispatchGoods.js` (2C.14).
    static func deposit(id: String, body: GoodsDepositBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/goods/\(id)/deposit", body: body, timeout: 40)
    }
}

// MARK: - Doing it

extension GoodsItemActions {
    func resolve(_ outcome: String) async {
        let done = outcome == "sorted" ? "Back where it was." : "Called off. Everything was given back in full."
        await run("resolve.\(outcome)", done: done) {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.resolve(id: dispatchId, outcome: outcome))
        }
    }

    func proposeDeposit(keptCents: Int, notes: String) async {
        let words = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = GoodsDepositBody(keptCents: keptCents, notes: words.isEmpty ? nil : String(words.prefix(500)))
        await run("deposit", done: "Asked. They agree, or the Pantopus team looks at it.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.deposit(id: dispatchId, body: body))
        }
    }

    func answerDeposit(accept: Bool, digest: String?) async {
        let body = GoodsDepositBody(accept: accept, termsDigest: accept ? digest : nil)
        await run("deposit", done: accept ? "Agreed. The rest comes back to your card." : "Left to the Pantopus team.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.deposit(id: dispatchId, body: body))
        }
    }
}

// MARK: - The panel

struct GoodsEndingsPanel: View {
    let dispatch: DispatchDTO
    let actions: GoodsItemActions
    @State private var keptText = ""
    @State private var notes = ""
    /// Both as they were last asked. They stay in their boxes after that, with nothing left to ask.
    @State private var asked = ["", ""]

    private var can: GoodsActionsDTO? {
        dispatch.goods?.actions
    }

    private var deposit: GoodsDepositDTO? {
        dispatch.goods?.rental?.deposit
    }

    static func shows(_ dispatch: DispatchDTO) -> Bool {
        guard let can = dispatch.goods?.actions else { return false }
        return can.resolveSorted || can.resolveGiveBack || can.proposeDeposit || can.answerDeposit
    }

    var body: some View {
        DispatchPanel(identifier: "goods.endings") {
            if can?.proposeDeposit == true { proposeRows }
            if can?.answerDeposit == true, let proposal = deposit?.proposal { answerRows(proposal) }
            if can?.resolveSorted == true {
                GhostButton(title: "It's fine after all", isLoading: actions.working == "resolve.sorted") { await actions.resolve("sorted")
                }
                .accessibilityIdentifier("goods.resolveSorted")
            }
            if can?.resolveGiveBack == true {
                GhostButton(title: "Give it all back", isLoading: actions.working == "resolve.give_back") {
                    await actions.resolve("give_back")
                }
                .accessibilityIdentifier("goods.resolveGiveBack")
            }
        }
        .hasUnsavedChanges(can?.proposeDeposit == true && !(keptText + notes).isEmpty && [keptText, notes] != asked)
    }

    @ViewBuilder private var proposeRows: some View {
        DispatchHeading(text: "The deposit")
        if let asked = deposit?.proposal, let kept = asked.keptText {
            DispatchNote(
                text: "You asked to keep \(kept)\(asked.backText.map { "; \($0) goes back" } ?? ""). Waiting for their answer.",
                icon: .clock
            )
            .accessibilityIdentifier("goods.depositAsked")
        }
        DispatchNote(
            text: "Keep some or all of the \(deposit?.text ?? "deposit") for what happened. They agree, or the Pantopus team looks at it.",
            icon: .shield
        )
        HStack(spacing: Spacing.s2) {
            Text("Keep").scaledFont(14.5).frame(maxWidth: .infinity, alignment: .leading)
            Text("$").scaledFont(14.5).foregroundStyle(Theme.Color.appTextSecondary)
            TextField("0", text: $keptText)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .frame(width: 90)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("goods.depositKeep")
        }
        TextField("What happened (optional)", text: $notes, axis: .vertical)
            .lineLimit(2...4)
            .textFieldStyle(.roundedBorder)
        let cents = BusinessMoneyFormat.cents(fromDollars: keptText).flatMap { cents in
            cents >= 100 && cents <= (deposit?.cents ?? Int.max) ? cents : nil
        }
        PrimaryButton(title: "Ask to keep it", isLoading: actions.working == "deposit", isEnabled: cents != nil) {
            guard let cents else { return }
            let words = [keptText, notes]
            await actions.proposeDeposit(keptCents: cents, notes: notes)
            if actions.problem == nil { asked = words }
        }
        .accessibilityIdentifier("goods.depositPropose")
    }

    @ViewBuilder
    private func answerRows(_ proposal: GoodsDepositProposalDTO) -> some View {
        DispatchHeading(text: "The deposit")
        if let kept = proposal.keptText { QuoteAmountRow(label: "They'd keep", text: kept) }
        if let back = proposal.backText { QuoteAmountRow(label: "Back to you", text: back) }
        if let why = proposal.notes, !why.isEmpty { DispatchNote(text: why, icon: .messageCircle) }
        PrimaryButton(title: "Agree", isLoading: actions.working == "deposit") {
            await actions.answerDeposit(accept: true, digest: proposal.termsDigest)
        }
        .accessibilityIdentifier("goods.depositAgree")
        GhostButton(title: "Leave it to Pantopus") { await actions.answerDeposit(accept: false, digest: nil) }
            .accessibilityIdentifier("goods.depositDecline")
    }
}
