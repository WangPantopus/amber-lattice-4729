//
//  ItemAskSection.swift
//  Pantopus
//
//  The unanswered questions, for a buyer (`docs/product/deal-agent/12-eight-screens.html`, 29A): they tick what they want to know and ask
//  once. Nobody here is told that others asked, and the seller never learns who did.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ItemAskModel {
    /// The most that can be asked at once.
    static let most = 6

    var ticked: Set<String> = []
    /// What the answers said, until the listing has been read again.
    private(set) var told: [String: ItemAskResponse.Answer] = [:]
    private(set) var problem: String?
    private(set) var isAsking = false
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// The listing was read again: it says itself what became of each.
    func follow(_ block: ListingItemBlock) {
        told = [:]
        ticked = ticked.filter { key in block.missing.contains { $0.key == key && $0.asked == nil } }
    }

    func toggle(_ key: String) {
        problem = nil
        if ticked.contains(key) { ticked.remove(key) } else if ticked.count < Self.most { ticked.insert(key) }
    }

    /// Asks once; true when the listing has to be read again.
    func ask(_ block: ListingItemBlock, listingId: String) async -> Bool {
        let keys = block.missing.map(\.key).filter(ticked.contains)
        guard !keys.isEmpty, !isAsking else { return false }
        problem = nil
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return false
        }
        isAsking = true
        defer { isAsking = false }
        do {
            let response: ItemAskResponse = try await api.request(ListingItemEndpoints.ask(listingId: listingId, keys: keys))
            told = Dictionary(response.answers.map { ($0.key, $0) }, uniquingKeysWith: { first, _ in first })
            ticked = []
            return true
        } catch {
            guard DealWords.refused(error) == nil else {
                problem = DealWords.words(for: error)
                return true
            }
            // Only the answer may have got lost: the listing as it is now says whether they were asked.
            let now: ListingItemBlock? = try? await api.request(ListingItemEndpoints.item(listingId: listingId))
            if let now, keys.allSatisfy({ key in now.missing.first { $0.key == key }?.asked != nil }) {
                ticked = []
            } else {
                problem = now == nil ? DealWords.unsure : DealWords.notSent
            }
            return true
        }
    }
}

struct ItemAskSection: View {
    let block: ListingItemBlock
    /// A listing's id, or a private thing's address.
    let listingId: String
    /// "seller", or "owner" of a private thing.
    var who = "seller"
    let model: ItemAskModel
    let onAsked: () async -> Void

    private var mayAsk: Bool {
        block.canAsk == true
    }

    private var isOpen: Bool {
        mayAsk && block.missing.contains { $0.asked == nil && model.told[$0.key] == nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Unanswered questions")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(block.missing.enumerated()), id: \.element.id) { index, fact in
                    if index > 0 { PlaceRowDivider() }
                    row(fact)
                }
            }
            if let problem = model.problem { DealCard(title: problem, tone: .warning, identifier: "listingItem.ask.problem") }
            if isOpen { button }
        }
        .onChange(of: block) { _, now in model.follow(now) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listingItem.ask")
    }

    @ViewBuilder
    private func row(_ fact: ListingItemBlock.Missing) -> some View {
        let state = model.told[fact.key]?.state ?? fact.asked
        if let state {
            answered(fact, state: state)
        } else if mayAsk {
            let isTicked = model.ticked.contains(fact.key)
            DealTickRow(title: fact.question, isOn: isTicked, identifier: "listingItem.ask.\(fact.key)") { model.toggle(fact.key) }
                .disabled(model.isAsking || !isTicked && model.ticked.count >= ItemAskModel.most)
                .opacity(!isTicked && model.ticked.count >= ItemAskModel.most ? 0.5 : 1)
        } else {
            Text(fact.question)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
    }

    /// Asked, answered to them alone, or the seller isn't sure.
    private func answered(_ fact: ListingItemBlock.Missing, state: String) -> some View {
        let isAnswer = ["answered", "known"].contains(state)
        let line = state == "asked" ? "Asked. You\u{2019}ll hear when the \(who) answers." : model.told[fact.key]?.line ?? fact.heard
        return VStack(alignment: .leading, spacing: 2) {
            Text(fact.question)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
            if let line {
                Text(line)
                    .scaledFont(isAnswer ? 15 : 14, weight: isAnswer ? .semibold : .regular)
                    .foregroundStyle(isAnswer ? Theme.Color.appText : Theme.Color.appTextSecondary)
            }
            if state == "answered" {
                Text(who == "seller" ? "The seller told you this. It isn\u{2019}t on the listing." : "The owner told only you this.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("listingItem.asked.\(fact.key)")
    }

    private var button: some View {
        let count = model.ticked.count
        return DecisionButton(act: Decision.Act(
            id: "ask",
            title: count > 1 ? "Ask the \(who) \(count) things" : "Ask the \(who)",
            style: .outlined,
            isBusy: model.isAsking,
            isEnabled: count > 0
        )) {
            Task { if await model.ask(block, listingId: listingId) { await onAsked() } }
        }
        .disabled(count == 0 || model.isAsking)
        .accessibilityIdentifier("listingItem.ask.send")
    }
}
