//
//  GigsFeedViewModel+Drafts.swift
//  Pantopus
//
//  A draft posted from the list, and what the list says about it.
//

import Foundation

/// The button of a message about a draft.
struct DraftToast: Equatable {
    enum Act: Equatable {
        /// It was posted before: its task.
        case open(gigId: String, canEdit: Bool)
        case tryAgain(draftId: String)
    }

    let toastId: UUID
    let act: Act
}

extension GigsFeedViewModel {
    /// "Post now": sends a waiting draft, the oldest unless one is named, as the composer does. It leaves the list once its
    /// task is there, and stays otherwise. One that got no answer before is asked about first; `evenIfThere` is the
    /// person's own yes where nobody can know.
    public func postPendingDraft(id: String? = nil, evenIfThere: Bool = false) async {
        guard !isPostingDraft, let draft = draftQueue.drafts.first(where: { id == nil || $0.id == id }) else { return }
        guard let body = GigMagicPostBuilder.body(from: draft.form) else {
            // A "Save draft" stash can be mid-wizard incomplete — it
            // can't ride magic-post until the composer finishes it.
            toast = ToastMessage(text: "That draft is missing details — finish it in Post a task.", kind: .error)
            return
        }
        isPostingDraft = true
        defer { isPostingDraft = false }
        if !evenIfThere, await holdsBack(draft) { return }
        // Kept before it goes out: the app may be closed before the answer is here.
        keep(draft.form.reply ?? .waiting, for: draft)
        do {
            let answer = try await GigAdultAsk.send(GigsEndpoints.magicPost(body: body), api: api, as: MagicPostResponse.self)
            await draftIsThere(draft, gig: answer.gig, before: answer.alreadyPosted)
        } catch let refusal as APIError where refusal.isPlainNo {
            // It says what to fix (a card that expired since); the draft stays.
            keep(draft.form.reply, for: draft)
            toast = ToastMessage(text: refusal.errorDescription ?? "Couldn't post your draft — it's still saved.", kind: .error)
        } catch {
            await gotNoAnswer(draft)
        }
    }

    /// True when it mustn't simply be sent: its task is there, or the person is asked first.
    private func holdsBack(_ draft: GigPendingDraft) async -> Bool {
        guard let reply = draft.form.reply, reply != .notThere else { return false }
        if reply == .waiting {
            let (found, known) = await GigPostedCheck.ask(about: draft.form, api: api)
            keep(known, for: draft)
            switch found {
            case let .posted(gig, before):
                await draftIsThere(draft, gig: gig, before: before)
                return true
            case .safeToSend: return false
            case .unknown: break
            }
        }
        draftMaybeThere = draft.id
        return true
    }

    private func gotNoAnswer(_ draft: GigPendingDraft) async {
        var form = draft.form
        form.reply = form.reply ?? .waiting
        let (found, known) = await GigPostedCheck.ask(about: form, api: api)
        keep(known, for: draft)
        switch found {
        case let .posted(gig, before):
            await draftIsThere(draft, gig: gig, before: before)
        case .safeToSend:
            say("We couldn't confirm your post. Your draft is saved.", kind: .error, act: .tryAgain(draftId: draft.id))
        case .unknown:
            toast = ToastMessage(text: "We couldn't confirm your post. Check My Tasks before posting again.", kind: .error)
        }
    }

    private func draftIsThere(_ draft: GigPendingDraft, gig: MagicPostGigDTO, before: AlreadyPostedDTO?) async {
        draftQueue.remove(id: draft.id)
        if let before {
            say(before.notice, kind: .neutral, act: .open(gigId: gig.id, canEdit: before.canEdit))
        } else {
            toast = ToastMessage(text: "Draft posted", kind: .success)
        }
        await fetch()
    }

    private func say(_ text: String, kind: ToastKind, act: DraftToast.Act) {
        let message = ToastMessage(text: text, kind: kind)
        draftToast = DraftToast(toastId: message.id, act: act)
        toast = message
    }

    private func keep(_ reply: GigFormReply?, for draft: GigPendingDraft) {
        var form = draft.form
        form.reply = reply
        draftQueue.update(form, id: draft.id)
    }
}
