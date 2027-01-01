//
//  CrewDayThread.swift
//  Pantopus
//
//  The private conversation of one home with its crew: the messages, each quote as it was sent, and what happened. A
//  message never changes a price; the box says so.
//

import SwiftUI

struct CrewDayThread: View {
    enum Side { case household, crew }

    let items: [CrewDayThreadItemDTO]
    let side: Side
    /// Who is on the other end: the crew's name, or "the household".
    let other: String
    let canWrite: Bool
    /// What doesn't belong in a message, and where it goes.
    var hint: String?
    /// Answers what went wrong, or nil once it is sent.
    let onSend: @MainActor (String) async -> String?
    @State private var text = ""
    @State private var isSending = false
    @State private var problem: String?
    @State private var showsAll = false
    @FocusState private var isTyping: Bool

    /// The last ones; the earlier are a tap away.
    private static let recent = 8

    var body: some View {
        let shown = showsAll ? items : Array(items.suffix(Self.recent))
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if items.count > shown.count {
                CrewDayQuietButton(title: "Show earlier (\(items.count - shown.count))", icon: .chevronUp) { showsAll = true }
            }
            if items.isEmpty { CrewDayWords(text: "Nothing here yet. Ask anything about the visit.", isQuiet: true) }
            ForEach(shown) { row($0) }
            if canWrite { composer }
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            TextField("Message \(other)", text: $text, axis: .vertical)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1...6)
                .focused($isTyping)
                .accessibilityLabel("Message \(other)")
                .accessibilityIdentifier("crewDay.thread.field")
                .crewDayBox(isTyping: $isTyping)
                .onChange(of: text) { _, now in if now.count > 1000 { text = String(now.prefix(1000)) } }
            CrewDayProblemNote(text: problem)
            HStack(alignment: .center, spacing: Spacing.s3) {
                Text("Private. Only an approved quote can change the price.")
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                PrimaryButton(title: "Send", isLoading: isSending, isEnabled: !words.isEmpty) { await send() }
                    .frame(maxWidth: 110)
                    .accessibilityIdentifier("crewDay.thread.send")
            }
            if let hint { CrewDayQuietLine(icon: .keyRound, text: hint) }
        }
        .sendsOnCommandReturn(enabled: isTyping && !words.isEmpty, isSending: isSending) { Task { await send() } }
    }

    private var words: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func send() async {
        guard !words.isEmpty, !isSending else { return }
        isSending = true
        let sent = text
        problem = await onSend(words)
        // What was typed meanwhile stays.
        if problem == nil, text == sent { text = "" }
        isSending = false
    }

    @ViewBuilder
    private func row(_ item: CrewDayThreadItemDTO) -> some View {
        if item.kind == "update" {
            Text(item.text ?? "")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                .accessibilityLabel("\(item.text ?? ""), \(Self.when(item.at))")
        } else if item.kind == "quote", let quote = item.quote {
            quoteRow(item, quote)
        } else if item.kind == "extra", let extra = item.extra {
            boxed {
                CrewDayLabelled(label: "Extra work proposed:", text: "\(item.text ?? ""), \(CrewDayMoney.text(extra.amountCents)) more.")
            }
        } else if item.kind == "message" {
            bubble(item)
        }
    }

    private func quoteRow(_ item: CrewDayThreadItemDTO, _ quote: CrewDayThreadItemDTO.Quote) -> some View {
        let title = quote.listed ? "Listed price" : item.from == "you" ? "Your quote" : "Quote from \(other)"
        return boxed {
            CrewDayBeside {
                Text(title)
                    .scaledFont(14, weight: .semibold)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(CrewDayMoney.text(quote.totalCents)).scaledFont(17, weight: .bold).monospacedDigit().wholePrice()
            }
            .foregroundStyle(Theme.Color.appText)
            if let text = item.text, !text.isEmpty { CrewDayWords(text: text) }
            CrewDayBeside(alignment: .center) {
                Text(Self.when(item.at) + (quote.taxCents > 0 ? ", tax included" : ""))
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if quote.acceptedAt != nil {
                    CrewDayChip(text: "Accepted", tone: "good")
                } else if quote.current {
                    CrewDayChip(text: side == .crew ? "Waiting" : "Yours to accept", tone: "info")
                } else {
                    CrewDayChip(text: "Replaced")
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func boxed(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2, content: content)
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    private func bubble(_ item: CrewDayThreadItemDTO) -> some View {
        let isMine = item.from == "you"
        let name = isMine ? "You" : item.from == "pantopus" ? "Pantopus" : other.prefix(1).uppercased() + other.dropFirst()
        return VStack(alignment: .leading, spacing: 2) {
            Text("\(name) \u{00B7} \(Self.when(item.at))")
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(isMine ? Theme.Color.appTextInverse.opacity(0.9) : Theme.Color.appTextSecondary)
            Text(item.text ?? "")
                .scaledFont(15.5)
                .foregroundStyle(isMine ? Theme.Color.appTextInverse : Theme.Color.appText)
                .textSelection(.enabled)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(
            isMine ? (side == .crew ? Theme.Color.businessSolid : Theme.Color.primarySolid) : Theme.Color.appSurfaceSunken,
            in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        )
        .frame(maxWidth: .infinity, alignment: isMine ? .trailing : .leading)
        .padding(isMine ? .leading : .trailing, Spacing.s10)
        .accessibilityElement(children: .combine)
    }

    /// "Dec 26, 9:41 AM".
    static func when(_ iso: String) -> String {
        guard let date = StorefrontTime.date(iso) else { return "" }
        return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }
}
