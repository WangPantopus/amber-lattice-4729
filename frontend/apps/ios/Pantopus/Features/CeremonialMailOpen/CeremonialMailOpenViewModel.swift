//
//  CeremonialMailOpenViewModel.swift
//  Pantopus
//
//  Fetches the mail item via `GET /api/mailbox/v2/item/:id`, projects
//  it into a `CeremonialMailLetter`, owns the four-phase progression
//  (sealed → breaking → open → replying), and exposes a play/pause
//  hook for the optional voice postscript. The first day's porch instead
//  draws Pantopus's welcome letter from the Mailbox's list, because that
//  fetch marks a letter opened.
//

import Foundation
import Observation

@Observable
@MainActor
public final class CeremonialMailOpenViewModel {
    public private(set) var state: CeremonialMailOpenState = .loading
    public private(set) var isVoicePlaying: Bool = false
    public private(set) var isSaved = false
    public private(set) var actionInFlight = false
    public private(set) var didArchive = false
    public var toast: String?
    /// Where in the letter somebody is, for the page a turned iPad lays out anew. Not drawn from here.
    let readingPlace = MailReadingPlace()

    private let mailId: String
    private let api: APIClient
    /// The letter came sealed from the Mailbox's list (the first day's porch).
    private let drawnFromList: Bool

    init(mailId: String, api: APIClient = .shared) {
        self.mailId = mailId
        self.api = api
        drawnFromList = false
    }

    /// The first day's porch: Pantopus's welcome letter as the Mailbox listed
    /// it. Nothing is fetched, so closing the porch leaves the letter sealed;
    /// the letter page opens it once the seal breaks.
    init(sealed mail: DrawerItemsResponse.DrawerMail, api: APIClient = .shared) {
        mailId = mail.id
        self.api = api
        drawnFromList = true
        state = .loaded(Self.project(sealed: mail), phase: .sealed)
    }

    public func load() async {
        guard !drawnFromList else { return }
        // An iPad or the Duo draws the page anew when it is turned or folded: an opened letter isn't sealed again.
        if WideLayout.mayBeBigScreen, letter != nil { return }
        state = .loading
        do {
            let response: MailboxV2ItemResponse =
                try await api.request(MailboxV2Endpoints.item(mailId: mailId))
            let letter = Self.project(response: response, mailId: mailId)
            isSaved = response.mail.base.lifecycle == "filed"
            state = .loaded(letter, phase: .sealed)
        } catch {
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load this letter."
            state = .error(message: message)
        }
    }

    public var phase: CeremonialMailPhase {
        if case let .loaded(_, phase) = state { return phase }
        return .sealed
    }

    public var letter: CeremonialMailLetter? {
        if case let .loaded(letter, _) = state { return letter }
        return nil
    }

    /// Step the seal-break ceremony forward. View calls this once
    /// the user taps the envelope; the breaking phase animates and
    /// then transitions to `.open` after `~750ms` (300ms envelope
    /// lift + 450ms flap rotate). Per T6.5d the total time from
    /// `.sealed` → `.open` stays under 2 seconds so users can
    /// dismiss quickly.
    ///
    /// When `skipAnimation` is true (reduce-motion enabled, or user
    /// tapped the Skip button) we jump straight to `.open` without
    /// the intermediate `.breaking` frame.
    public func startBreakingSeal(skipAnimation: Bool = false) async {
        guard case let .loaded(letter, phase) = state, phase == .sealed else { return }
        if skipAnimation {
            state = .loaded(letter, phase: .open)
            return
        }
        state = .loaded(letter, phase: .breaking)
        try? await Task.sleep(nanoseconds: 750_000_000)
        if case .loaded = state {
            state = .loaded(letter, phase: .open)
        }
    }

    /// Skip the seal-break animation entirely and jump to the reading
    /// frame. Wired to the Skip button (visible in `.sealed` /
    /// `.breaking`) and used automatically when reduce-motion is on.
    public func openImmediately() {
        guard case let .loaded(letter, _) = state else { return }
        state = .loaded(letter, phase: .open)
    }

    public func enterReplying() {
        guard case let .loaded(letter, _) = state else { return }
        state = .loaded(letter, phase: .replying)
    }

    public func resetToOpen() {
        guard case let .loaded(letter, _) = state else { return }
        state = .loaded(letter, phase: .open)
    }

    public func toggleVoicePlayback() {
        isVoicePlaying.toggle()
    }

    public func stopVoicePlayback() {
        isVoicePlaying = false
    }

    /// The same filing/archive endpoints and mailbox updates as the standard letter reader.
    public func performOutcome(_ action: String) async {
        guard letter != nil, !actionInFlight, ["save", "archive"].contains(action),
              !(action == "save" && isSaved) else { return }
        actionInFlight = true
        defer { actionInFlight = false }
        do {
            if action == "save" {
                let _: MailboxItemActionResponse = try await api.request(
                    MailboxV2Endpoints.itemAction(mailId: mailId, action: "file")
                )
                isSaved = true
                toast = "Saved to the Vault."
            } else {
                let _: ArchiveMailResponse = try await api.request(MailboxEndpoints.archive(mailId: mailId))
                didArchive = true
            }
            NotificationCenter.default.post(name: .mailboxMailLeftList, object: mailId)
        } catch {
            toast = (error as? APIError)?.errorDescription ?? "Couldn't \(action) this letter. Try again."
        }
    }

    // MARK: - Projection

    static func project(
        response: MailboxV2ItemResponse,
        mailId: String
    ) -> CeremonialMailLetter {
        let item = response.mail
        let payload = composePayload(in: item.objectPayload)
        let stationery = CeremonialMailStationeryTone(
            wire: payload["stationeryTheme"]?.stringValue
        )
        let ink = CeremonialMailInkTone(wire: payload["inkSelection"]?.stringValue)
        let seal = CeremonialMailSealTone(wire: payload["sealChoice"]?.stringValue)
        let voiceUri = payload["voicePostscriptUri"]?.stringValue
        let body = item.base.content ?? ""
        let paragraphs = CeremonialMailLetter.paragraphs(in: body)
        let sender = CeremonialSenderCard(
            displayName: item.senderDisplay,
            handle: item.sender?.username,
            trustLabel: trustLabel(for: item.senderTrust),
            avatarUrl: nil
        )
        let category = "letter"
        var letter = CeremonialMailLetter(
            mailId: mailId,
            sender: sender,
            category: category,
            subject: item.base.subject ?? "A letter",
            bodyParagraphs: paragraphs.isEmpty ? [body] : paragraphs,
            stationery: stationery,
            ink: ink,
            seal: seal,
            voicePostscriptUri: voiceUri,
            receivedAt: item.base.createdAt,
            outcomeCtas: CeremonialMailLetter.defaultOutcomeCtas()
        )
        letter.isFromPantopus = item.base.fromPantopus
        return letter
    }

    /// The sealed envelope from a list row: the porch shows only who sent it
    /// and its seal (Pantopus's letters carry no stationery), never the body.
    static func project(sealed mail: DrawerItemsResponse.DrawerMail) -> CeremonialMailLetter {
        var letter = CeremonialMailLetter(
            mailId: mail.id,
            sender: CeremonialSenderCard(
                displayName: mail.senderDisplay,
                handle: mail.sender?.username,
                trustLabel: trustLabel(for: mail.senderTrust),
                avatarUrl: nil
            ),
            category: "letter",
            subject: mail.item.subject ?? "A letter",
            bodyParagraphs: [],
            stationery: CeremonialMailStationeryTone(wire: nil),
            ink: CeremonialMailInkTone(wire: nil),
            seal: CeremonialMailSealTone(wire: nil),
            voicePostscriptUri: nil,
            receivedAt: mail.item.createdAt,
            outcomeCtas: CeremonialMailLetter.defaultOutcomeCtas()
        )
        letter.isFromPantopus = mail.item.fromPantopus
        return letter
    }

    /// Locate the compose metadata inside `object_payload`.
    ///
    /// `POST /api/mailbox/send` writes the object as
    /// `{ version, objectFormat, envelope, recipient, policy, body: {
    /// content, payload } }` (`backend/routes/mailbox.js:605-638`), so the
    /// ceremonial keys (`stationeryTheme`, `inkSelection`,
    /// `voicePostscriptUri`) live under `body.payload` — **not** at the
    /// top level. Older / hand-written objects put them under `payload`
    /// or at the root, so probe all three in the same order RN does
    /// (`src/app/mailbox/detail.tsx:44`).
    static func composePayload(in objectPayload: JSONValue?) -> [String: JSONValue] {
        guard let root = objectPayload?.dictValue else { return [:] }
        if let nested = root["payload"]?.dictValue, nested["stationeryTheme"] != nil {
            return nested
        }
        if let body = root["body"]?.dictValue,
           let nested = body["payload"]?.dictValue {
            return nested
        }
        if let nested = root["payload"]?.dictValue {
            return nested
        }
        return root
    }

    static func trustLabel(for raw: String?) -> String? {
        switch raw {
        case "verified_gov", "verified_utility", "verified_business": "Verified"
        case "pantopus_user": "Pantopus friend"
        case "partial": "Partial trust"
        case "none", nil: nil
        default: nil
        }
    }
}
