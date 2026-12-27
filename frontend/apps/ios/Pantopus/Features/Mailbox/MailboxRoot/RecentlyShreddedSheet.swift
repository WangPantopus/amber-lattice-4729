//
//  RecentlyShreddedSheet.swift
//  Pantopus
//
//  "Recently shredded", from the Mailbox's menu: the mail shredded in the last 30 days that this person could see, with
//  who shredded it and until when it can be brought back, as on the web (`/app/mailbox/deleted`). Bringing one back puts
//  it back for everyone who could see it.
//

import Observation
import SwiftUI

public struct ShreddedMailResponse: Decodable, Sendable {
    public let mail: [ShreddedMailDTO]
}

public struct ShreddedMailDTO: Decodable, Sendable, Identifiable {
    public let id: String
    let displayTitle: String?
    let subject: String?
    let deletedAt: String
    let restorableUntil: String
    let deletedByName: String?
    let deletedByMe: Bool?

    enum CodingKeys: String, CodingKey {
        case id, subject
        case displayTitle = "display_title"
        case deletedAt = "deleted_at"
        case restorableUntil = "restorable_until"
        case deletedByName = "deleted_by_name"
        case deletedByMe = "deleted_by_me"
    }

    var title: String {
        [displayTitle, subject].compactMap(\.self).first { !$0.isEmpty } ?? "Untitled"
    }

    /// "Shredded by Sam · Dec 24. You can bring it back until Jan 23."
    var line: String {
        let by = deletedByMe == true ? " by you" : deletedByName.map { " by \($0)" } ?? ""
        return "Shredded\(by) · \(Self.day(deletedAt)). You can bring it back until \(Self.day(restorableUntil))."
    }

    private static func day(_ value: String) -> String {
        guard let date = ISO8601DateFormatter.flexible(value) else { return "" }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
}

private extension ISO8601DateFormatter {
    static func flexible(_ value: String) -> Date? {
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }
}

@Observable
@MainActor
final class RecentlyShreddedModel {
    enum Phase { case loading, ready, failed }

    private(set) var phase = Phase.loading
    private(set) var mail: [ShreddedMailDTO] = []
    private(set) var bringing: String?
    private(set) var error: String?

    func load() async {
        if mail.isEmpty { phase = .loading }
        do {
            let response: ShreddedMailResponse = try await APIClient.shared.request(MailboxEndpoints.shredded())
            mail = response.mail
            phase = .ready
        } catch {
            guard !Task.isCancelled else { return }
            phase = .failed
        }
    }

    /// True once it is back.
    func bringBack(_ item: ShreddedMailDTO) async -> Bool {
        guard bringing == nil else { return false }
        bringing = item.id
        error = nil
        defer { bringing = nil }
        do {
            let _: EmptyResponse = try await APIClient.shared.request(MailboxEndpoints.restore(mailId: item.id))
            mail.removeAll { $0.id == item.id }
            return true
        } catch {
            self.error = "Couldn't bring it back. Check your connection and try again."
            return false
        }
    }
}

struct RecentlyShreddedSheet: View {
    @State private var model = RecentlyShreddedModel()
    /// One came back: the Mailbox behind reads its lists again.
    let onBroughtBack: () -> Void
    let onClose: () -> Void

    var body: some View {
        NavigationStack {
            Group {
                switch model.phase {
                case .loading:
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                case .failed:
                    EmptyState(
                        icon: .wifiOff,
                        headline: "Couldn't load it",
                        subcopy: "Check your connection and try again.",
                        cta: .init(title: "Try again") { await model.load() }
                    )
                case .ready where model.mail.isEmpty:
                    EmptyState(icon: .mail, headline: "Nothing shredded", subcopy: "Mail you shred stays here for 30 days.")
                case .ready:
                    list
                }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Recently shredded")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onClose)
                        .accessibilityIdentifier("recentlyShredded.close")
                }
            }
        }
        .task { await model.load() }
        .closesOnEscape("Close", perform: onClose)
        .accessibilityIdentifier("recentlyShredded")
    }

    private var list: some View {
        List {
            Section {
                ForEach(model.mail) { item in
                    HStack(spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.title)
                                .pantopusTextStyle(.body)
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(2)
                            Text(item.line)
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: Spacing.s2)
                        Button(model.bringing == item.id ? "Bringing it back…" : "Bring it back") {
                            Task { if await model.bringBack(item) { onBroughtBack() } }
                        }
                        .buttonStyle(.borderless)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .disabled(model.bringing != nil)
                        .accessibilityLabel("Bring back \(item.title)")
                        .accessibilityIdentifier("recentlyShredded.bringBack")
                    }
                    .frame(minHeight: 44)
                }
            } header: {
                Text(model.error ?? "Shredded mail stays here for 30 days. Anyone who could see it can bring it back.")
                    .foregroundStyle(model.error == nil ? Theme.Color.appTextSecondary : Theme.Color.error)
                    .textCase(nil)
            }
        }
        .refreshable { await model.load() }
    }
}
