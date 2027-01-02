//
//  GigTaskQuotes.swift
//  Pantopus
//
//  On a person's own task: the quotes the businesses they asked have sent,
//  with the same terms in the same order. Accepting stays on the quote itself,
//  in its conversation. Nobody is ranked or marked as the best.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class GigTaskQuotesModel {
    struct Quote: Identifiable {
        let sent: MyQuoteDTO
        let detail: BusinessQuoteDetailResponse

        var id: String {
            sent.card.id
        }
    }

    private let api: APIClient
    private let session: Int
    /// Nil until they have been read once.
    private(set) var quotes: [Quote]?
    private(set) var failed = false
    var isOpen = false
    /// The conversation to open once the comparison has closed.
    var conversation: InboxConversationDestination?

    init(api: APIClient, session: Int) {
        self.api = api
        self.session = session
    }

    var count: String {
        let count = quotes?.count ?? 0
        return count == 1 ? "1 quote" : "\(count) quotes"
    }

    /// The open quotes sent since each business was asked, oldest first. What was read before stays when this can't be.
    func load(asked businesses: [GigBusinessChoice]) async {
        var since: [String: Date] = [:]
        for business in businesses {
            since[business.id] = QuoteTime.date(business.sentAt)
        }
        guard !since.isEmpty else { return }
        do {
            var found: [MyQuoteDTO] = []
            var cursor: String?
            for _ in 0..<4 {
                let page: MyQuotesResponse = try await api.request(
                    BusinessQuotesEndpoints.mine(status: "open", cursor: cursor),
                    expectedSessionGeneration: session
                )
                found += page.quotes.filter { quote in
                    guard let id = quote.card.business?.id, let asked = since[id],
                          let sent = QuoteTime.date(quote.createdAt) else { return false }
                    return sent >= asked
                }
                cursor = page.nextCursor
                if cursor == nil { break }
            }
            var read: [Quote] = []
            for sent in found.reversed() {
                let detail: BusinessQuoteDetailResponse = try await api.request(
                    BusinessQuotesEndpoints.quote(id: sent.card.id),
                    expectedSessionGeneration: session
                )
                read.append(Quote(sent: sent, detail: detail))
            }
            guard !Task.isCancelled else { return }
            quotes = read
            failed = false
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

/// How many quotes there are. It opens the comparison.
struct GigTaskQuotesButton: View {
    let model: GigTaskQuotesModel
    let onRetry: @MainActor () async -> Void

    var body: some View {
        if let quotes = model.quotes {
            if !quotes.isEmpty {
                Button { model.isOpen = true } label: {
                    Text("\(quotes.count == 1 ? "See" : "Compare") \(model.count)")
                        .scaledFont(16, weight: .semibold)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.Color.primary700)
                .accessibilityIdentifier("taskQuotes.open")
            }
        } else if model.failed {
            Text("We couldn’t check for quotes.").scaledFont(15)
            Button("Try again") { Task { await onRetry() } }
                .frame(minHeight: 44)
        }
    }
}

struct GigTaskQuotesSheet: View {
    let model: GigTaskQuotesModel
    /// Nil where the page can't open a conversation.
    let canOpenChat: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                list
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(model.count)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("taskQuotes")
    }

    private var list: some View {
        let quotes = model.quotes ?? []
        return VStack(alignment: .leading, spacing: Spacing.s4) {
            if quotes.isEmpty {
                Text("None of these quotes is open any more. Their conversations have the latest.").scaledFont(15)
            } else {
                Text("Prices can cover different work. Check what each one includes before you choose. Only you see them together.")
                    .scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
                if model.failed {
                    Text("We couldn’t check these again, so one may have changed. Its conversation has the latest.")
                        .scaledFont(15)
                }
                LazyVGrid(
                    columns: WideLayout.gridColumns(phone: 1, minimum: 300, spacing: Spacing.s4, alignment: .top),
                    spacing: Spacing.s4
                ) {
                    ForEach(quotes) { quote in
                        GigTaskQuoteCard(quote: quote, canOpen: canOpenChat) { open(quote) }
                    }
                }
            }
        }
    }

    private func open(_ quote: GigTaskQuotesModel.Quote) {
        guard let room = quote.sent.roomId else { return }
        let name = quote.detail.card.business?.displayName ?? "the business"
        model.conversation = InboxConversationDestination(
            mode: .room(id: room),
            displayName: name,
            initials: String(name.prefix(1)).uppercased(),
            identityKind: nil,
            verified: false,
            scrollToMessageId: quote.sent.messageId
        )
        dismiss()
    }
}

private struct GigTaskQuoteCard: View {
    let quote: GigTaskQuotesModel.Quote
    let canOpen: Bool
    let onOpen: @MainActor () -> Void

    private var name: String {
        quote.detail.card.business?.displayName ?? "A business"
    }

    var body: some View {
        let card = quote.detail.card
        let note = QuoteVisitTerms.compared(quote.detail.note)
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(name).scaledFont(17, weight: .semibold).accessibilityAddTraits(.isHeader)
            Text(card.title).scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
            Text(card.totalText).scaledFont(20, weight: .bold)
            term("To pay when you accept", card.depositText ?? "Nothing")
            term("When", card.whenText ?? (note.timeIsOpen ? "To be agreed" : nil))
            ForEach(note.terms ?? [], id: \.label) { term($0.label, $0.value) }
            if quote.detail.lines.count > 1 {
                term("Price made up of", quote.detail.lines.map { "\($0.description): \($0.totalText ?? "")" }.joined(separator: "\n"))
            }
            if !note.rest.isEmpty || note.terms == nil { term("Note", note.rest.isEmpty ? nil : note.rest) }
            term("Good until", goodUntil)
            if canOpen, quote.sent.roomId != nil {
                GhostButton(title: "Ask or accept in the conversation") { onOpen() }
                    .accessibilityLabel("Ask or accept in the conversation with \(name)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("taskQuotes.quote")
    }

    private func term(_ label: String, _ value: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
            Text(value ?? "Not said")
                .scaledFont(15)
                .foregroundStyle(value == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, Spacing.s1)
        .accessibilityElement(children: .combine)
    }

    /// Where the business is, as the quote's own times are.
    private var goodUntil: String? {
        guard let date = QuoteTime.date(quote.detail.card.expiresAt) else { return nil }
        var style = Date.FormatStyle(locale: Locale(identifier: "en_US"))
        style.timeZone = quote.detail.card.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
        return date.formatted(style.weekday().month().day().hour().minute().timeZone())
    }
}

extension QuoteVisitTerms {
    struct Compared {
        struct Term {
            let label: String
            /// Nil where the business said nothing.
            let value: String?
        }

        /// Nil for a note without visit terms.
        let terms: [Term]?
        /// Whatever else the business wrote: the whole note, when it has no visit terms.
        let rest: String
        let timeIsOpen: Bool
    }

    private static let labels = [
        ("Included", "Work per visit — "), ("Not included", "Excluded — "), ("First visit only", "First visit only — "),
        ("Repeat visits", "Optional repeats — "), ("Who comes", "Team — "), ("Moving or canceling", "Changes and cancellations — ")
    ]

    /// A note's visit terms line by line, in the business's words, so that several quotes read in the same order.
    static func compared(_ note: String?) -> Compared {
        let text = (note ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = text.components(separatedBy: "\n\n")
        let lines = parts[0].components(separatedBy: "\n")
        let timeIsOpen = text.components(separatedBy: "\n").contains("Time to be agreed.")
        guard [firstVisit, QuoteRepeatOffer.thisVisit].contains(lines[0]) else {
            return Compared(terms: nil, rest: text, timeIsOpen: timeIsOpen)
        }
        var known: Set = ["No repeats offered.", "Time to be agreed."]
        let terms = labels.map { label, start -> Compared.Term in
            guard let line = lines.dropFirst().first(where: { $0.hasPrefix(start) }) else {
                return .init(label: label, value: label == "Repeat visits" && lines.contains("No repeats offered.") ? "None offered" : nil)
            }
            known.insert(line)
            let value = line.dropFirst(start.count).trimmingCharacters(in: .whitespaces)
            return .init(label: label, value: value.isEmpty ? nil : value)
        }
        let own = lines.dropFirst().filter { !known.contains($0) }.joined(separator: "\n")
        let rest = ([own] + parts.dropFirst()).filter { !$0.isEmpty }.joined(separator: "\n\n")
        return Compared(terms: terms, rest: rest, timeIsOpen: timeIsOpen)
    }
}
