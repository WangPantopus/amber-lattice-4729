//
//  DispatchNeedModel.swift
//  Pantopus
//
//  "What do you need?" (Track A Sub-Wave 2A, spec §4 2A steps 1–3): the person's words go to the server, which
//  drafts the job (category, whether it needs a licensed pro, the home's allowed facts) and suggests where it goes: a
//  1-tap rebook of a business they paid before, 2–3 claimed local businesses to ask privately, or a local shop's
//  storefront (Wave D, never a second checkout). Nothing is sent to any business until the person approves the list.
//  One `client_request_id` goes with a draft across its retries, so a lost answer never makes two.
//

import Foundation
import Observation

@Observable
@MainActor
final class DispatchNeedModel {
    enum Step: Equatable {
        /// Writing what they need.
        case asking
        /// The server is drafting it.
        case drafting
        /// The draft, the person's to check and approve.
        case drafted
        /// Sent: the businesses were asked.
        case sent(DispatchDTO)
    }

    /// When the person would like it done (spec §5.1 `preferred_window`).
    enum When: String, CaseIterable, Identifiable {
        case soon
        case thisWeek
        case nextWeek
        case flexible

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .soon: "As soon as possible"
            case .thisWeek: "This week"
            case .nextWeek: "Next week"
            case .flexible: "No rush"
            }
        }

        func window(from now: Date = Date(), calendar: Calendar = .autoupdatingCurrent) -> DispatchWindowDTO {
            let day = calendar.startOfDay(for: now)
            func plus(_ days: Int) -> Date {
                calendar.date(byAdding: .day, value: days, to: day) ?? day
            }
            let iso = ISO8601DateFormatter()
            switch self {
            case .soon: return DispatchWindowDTO(startAt: iso.string(from: now), endAt: iso.string(from: plus(3)), label: label)
            case .thisWeek: return DispatchWindowDTO(startAt: iso.string(from: now), endAt: iso.string(from: plus(7)), label: label)
            case .nextWeek: return DispatchWindowDTO(startAt: iso.string(from: plus(7)), endAt: iso.string(from: plus(14)), label: label)
            case .flexible: return DispatchWindowDTO(label: label)
            }
        }
    }

    /// The most businesses one ask goes to from the picker (spec §4 2A: "2–3").
    static let mostPicked = 3

    private(set) var step: Step = .asking
    var prompt = ""
    private(set) var draft: DispatchDraftResponse?
    /// The businesses ticked in the picker.
    private(set) var picked: Set<String> = []
    /// The picker shows beside the 1-tap rebook only when asked for.
    private(set) var showsOthers = false
    var when: When?
    private(set) var isSending = false
    /// What went wrong, in the server's words when it sent some.
    var problem: String?
    /// The routes are off for this person (404): the sheet closes.
    private(set) var isOff = false
    /// Photos for the ask (optional), already sent and stripped of their location.
    let photos = DispatchPhotoTray()

    let homeId: String?
    private let api: APIClient
    /// The words a request id was made for: a retry of the same words keeps it.
    @ObservationIgnored private var pending: (prompt: String, id: String)?

    init(homeId: String?, prompt: String = "", api: APIClient = .shared) {
        self.homeId = homeId
        self.prompt = prompt
        self.api = api
    }

    var canDraft: Bool {
        prompt.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3 && step != .drafting && !photos.isSending
    }

    // MARK: - Drafting

    func makeDraft() async {
        let words = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard words.count >= 3, step != .drafting else { return }
        let key = ([words] + photos.fileIds).joined(separator: "|")
        if pending?.prompt != key { pending = (key, UUID().uuidString.lowercased()) }
        guard let requestId = pending?.id else { return }
        problem = nil
        step = .drafting
        let body = DispatchDraftBody(
            prompt: String(words.prefix(2000)),
            dispatchKind: nil,
            homeId: homeId,
            photoFileIds: photos.fileIds.isEmpty ? nil : photos.fileIds,
            rebookBusinessId: nil,
            clientRequestId: requestId
        )
        do {
            let answer: DispatchDraftResponse = try await api.request(DispatchEndpoints.draft(body))
            draft = answer
            showsOthers = answer.rebook == nil
            picked = Self.firstPicks(answer.rebook == nil ? answer.businesses : [])
            step = .drafted
        } catch {
            step = .asking
            if DispatchFailure.isOff(error) {
                DispatchFlags.shared.noteOff()
                isOff = true
                return
            }
            problem = DispatchFailure.message(error, fallback: "Couldn't read that. Try again.")
        }
    }

    /// Back to the words, to say it differently.
    func editWords() {
        step = .asking
        problem = nil
    }

    /// The server's own picks (`preselected`), up to three; none when it suggested none.
    private static func firstPicks(_ businesses: [DispatchCandidateDTO.Business]) -> Set<String> {
        Set(businesses.filter(\.preselected).map(\.id).prefix(mostPicked))
    }

    // MARK: - Choosing

    var businesses: [DispatchCandidateDTO.Business] {
        draft?.businesses ?? []
    }

    /// Businesses to pick from beside the rebook: the rebook business is its own card.
    var otherBusinesses: [DispatchCandidateDTO.Business] {
        businesses.filter { $0.id != draft?.rebook?.id }
    }

    /// The list the picker shows: everyone, or everyone but the rebook business once "Ask others" was tapped.
    var pickable: [DispatchCandidateDTO.Business] {
        draft?.rebook == nil ? businesses : otherBusinesses
    }

    func isPicked(_ id: String) -> Bool {
        picked.contains(id)
    }

    func canPick(_ id: String) -> Bool {
        picked.contains(id) || picked.count < Self.mostPicked
    }

    func toggle(_ id: String) {
        if picked.contains(id) {
            picked.remove(id)
        } else if picked.count < Self.mostPicked {
            picked.insert(id)
        }
    }

    func showOthers() {
        showsOthers = true
        picked = Set(otherBusinesses.prefix(Self.mostPicked).map(\.id))
    }

    /// The draft says the job's time already ("this week"): the app doesn't ask again.
    var draftWindowLabel: String? {
        draft?.dispatch?.scope?.preferredWindow?.shown
    }

    // MARK: - Sending

    /// Sends the draft privately to `ids` (the rebook alone, or the ticked businesses).
    func send(to ids: [String]) async {
        guard let dispatch = draft?.dispatch, !ids.isEmpty, !isSending else { return }
        problem = nil
        isSending = true
        defer { isSending = false }
        let body = DispatchRouteBody(selectedBusinessIds: ids, preferredWindow: when?.window())
        do {
            let answer: DispatchEnvelope = try await api.request(DispatchEndpoints.route(id: dispatch.id, body: body))
            step = .sent(answer.dispatch ?? dispatch)
        } catch {
            if DispatchFailure.isOff(error) {
                DispatchFlags.shared.noteOff()
                isOff = true
                return
            }
            // It may have gone through before the answer was lost: what the server says now decides.
            if let now = try? await api.request(DispatchEndpoints.dispatch(id: dispatch.id), as: DispatchEnvelope.self).dispatch,
               now.status != "drafting" {
                step = .sent(now)
                return
            }
            problem = DispatchFailure.message(error, fallback: "Couldn't send it. Try again.")
        }
    }

    func sendPicked() async {
        await send(to: pickable.map(\.id).filter { picked.contains($0) })
    }

    func sendRebook() async {
        guard let rebook = draft?.rebook else { return }
        await send(to: [rebook.id])
    }
}
