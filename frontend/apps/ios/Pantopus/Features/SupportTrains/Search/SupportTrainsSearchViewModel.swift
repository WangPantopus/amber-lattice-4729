//
//  SupportTrainsSearchViewModel.swift
//  Pantopus
//
//  P4.6 — Support Trains search. Reuses the shared `SearchListShell`
//  scaffold; the only per-surface customization is the data-source
//  filter (this VM) and the row template (mirrors the Support Trains
//  list row — category-gradient tile + status chip).
//
//  The corpus is the same `/me/support-trains` feed the list screen
//  loads. Filtering is client-side over the already-fetched rows, so the
//  shell never sees a per-keystroke fetch — `isLoading` only reflects the
//  one-shot corpus load.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
public final class SupportTrainsSearchViewModel {
    /// Live query text. Bound to the shell's search field.
    public var query: String = ""

    /// True only while the one-shot corpus fetch is in flight. Client-side
    /// filtering is synchronous, so the shell shows the typing shimmer just
    /// for the initial load, never per keystroke.
    public private(set) var isLoading = false
    public private(set) var errorMessage: String?

    private var corpus: [SupportTrainListItemDTO] = []
    private var loadedOnce = false
    private var isFetching = false
    /// The newest read: the answer to an older one is dropped.
    @ObservationIgnored private var latestRead = 0

    private let api: APIClient
    private let onOpenTrain: @MainActor (String) -> Void
    private let onCancelSearch: @MainActor () -> Void

    init(
        api: APIClient = .shared,
        onOpenTrain: @escaping @MainActor (String) -> Void = { _ in },
        onCancel: @escaping @MainActor () -> Void = {}
    ) {
        self.api = api
        self.onOpenTrain = onOpenTrain
        onCancelSearch = onCancel
    }

    /// Trains matching the current query, case-insensitive over the
    /// recipient / title / train-type label. An empty query yields no
    /// results so the shell renders the recent phase rather than the full
    /// corpus.
    public var results: [SupportTrainListItemDTO] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return [] }
        return corpus.filter { Self.searchableText(for: $0).contains(needle) }
    }

    /// No word typed yet.
    var isBlank: Bool {
        query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Every train, in the list's order: what a big screen shows before a word is typed.
    var allTrains: [SupportTrainListItemDTO] {
        corpus
    }

    // MARK: - Lifecycle

    public func load() async {
        guard !isFetching else { return }
        await reload()
    }

    /// Reads the trains and returns once they are read, for a change on the train open beside the results: also while
    /// another read runs, which may have begun before the change and gives way to this one.
    func reload() async {
        latestRead += 1
        let read = latestRead
        isFetching = true
        errorMessage = nil
        // After the first load, each appearance re-reads quietly, so a train
        // deleted from its detail or Manage screen drops out of the results.
        if !loadedOnce { isLoading = true }
        defer {
            if read == latestRead {
                isLoading = false
                isFetching = false
            }
        }
        do {
            let trains = try await SupportTrainsEndpoints.allMine { endpoint in
                try await api.request(endpoint)
            }
            guard read == latestRead else { return }
            corpus = trains
            loadedOnce = true
        } catch is CancellationError {
            return
        } catch {
            guard read == latestRead else { return }
            if !loadedOnce || ScreenStore.isRefusal(error) {
                corpus = []
                loadedOnce = false
            }
            errorMessage = loadedOnce
                ? "Couldn't refresh support trains. Showing previous results."
                : "Couldn't load support trains. Try again."
        }
    }

    // MARK: - Intents

    public func openResult(_ train: SupportTrainListItemDTO) {
        onOpenTrain(train.id)
    }

    public func cancel() {
        onCancelSearch()
    }

    // MARK: - Filtering

    static func searchableText(for train: SupportTrainListItemDTO) -> String {
        [
            train.recipientName,
            train.title,
            train.supportTrainType.map { _ in SupportTrainType.from(train.supportTrainType).label }
        ]
        .compactMap { $0 }
        .joined(separator: " ")
        .lowercased()
    }

    // MARK: - Row mapping

    /// Mirrors `SupportTrainsViewModel.rowModel(for:)` — category-gradient
    /// leading tile + recipient/title headline + "type · role" subtitle +
    /// status chip. Tapping a result opens the train.
    func rowModel(for train: SupportTrainListItemDTO) -> RowModel {
        let type = SupportTrainType.from(train.supportTrainType)
        let chip = statusChip(for: train.status)
        return RowModel(
            id: train.id,
            title: train.recipientName ?? train.title ?? "Support train",
            subtitle: subtitleLine(for: train, type: type),
            template: .statusChip,
            leading: .categoryGradientIcon(type.icon, gradient: type.gradient),
            trailing: .statusChip(text: chip.text, variant: chip.variant),
            onTap: { [weak self] in
                MainActor.assumeIsolated { self?.openResult(train) }
            },
            metaTail: metaTail(for: train)
        )
    }

    private func subtitleLine(
        for train: SupportTrainListItemDTO,
        type: SupportTrainType
    ) -> String? {
        let parts: [String?] = [
            train.supportTrainType.map { _ in type.label },
            roleLabel(for: train.myRole)
        ]
        let flattened = parts.compactMap { $0 }.filter { !$0.isEmpty }
        return flattened.isEmpty ? nil : flattened.joined(separator: " · ")
    }

    private func roleLabel(for role: String?) -> String? {
        switch role ?? "" {
        case "organizer": "You organize"
        case "co_organizer": "You co-organize"
        case "recipient": "For you"
        case "helper": "Helper"
        default: nil
        }
    }

    private func metaTail(for train: SupportTrainListItemDTO) -> String? {
        if let total = train.slotsTotal {
            let filled = train.slotsFilled ?? 0
            let left = max(0, total - filled)
            return left == 0 ? "\(filled) / \(total) slots" : "\(filled) / \(total) slots · \(left) open"
        }
        if let starts = train.startsOn, let ends = train.endsOn {
            return "\(starts) — \(ends)"
        }
        return nil
    }

    private func statusChip(for status: String?) -> (text: String, variant: StatusChipVariant) {
        switch status ?? "" {
        case "draft": ("Draft", .neutral)
        case "active": ("Active", .success)
        case "filling": ("Filling up", .info)
        case "full": ("Slots full", .neutral)
        case "wrapping": ("Wrapping up", .warning)
        case "complete": ("Complete", .neutral)
        case "paused": ("Paused", .warning)
        case "completed": ("Completed", .neutral)
        case "archived": ("Archived", .neutral)
        case "invited": ("Invited", .business)
        case "proposed": ("Proposed", .neutral)
        default: ("Active", .info)
        }
    }
}
