import Foundation
import Observation
import UIKit

/// How much of each waiting message's files has left, 0 to 1, by message id, while they are going out. On its own, so
/// only the line that shows it is drawn again.
@MainActor
@Observable
final class ChatUploadProgress {
    fileprivate(set) var fractions: [String: Double] = [:]
}

/// A conversation may disappear while its request is still running. The signed-in
/// session owns sends, and screens observe them without owning their lifetime.
@MainActor
final class ChatOutbox {
    static let shared = ChatOutbox()

    enum Event { case changed, accepted(ChatMessageDTO) }

    private(set) var messages: [ChatOutboxMessage] = []
    private(set) var restoreFailure: String?
    let uploadProgress = ChatUploadProgress()
    /// The saved drafts a composer took up, as they were then. The composer they came from, in another window or tab on
    /// the same chat, may still show them.
    private var takenUpDrafts: [String: [ChatComposerDraft]] = [:]
    /// Those of them that have been sent: as they were taken up, and as they went out.
    private(set) var sentDrafts: [String: [ChatComposerDraft]] = [:]
    private var account: String?
    private var scope = ""
    private var version = 0
    private var lifetime = 0
    private var requestGeneration = 0
    private var loadTask: Task<Void, Never>?
    private var socketTask: Task<Void, Never>?
    private var connectionTask: Task<Void, Never>?
    private var wakeTask: Task<Void, Never>?
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid
    private var backgroundExpired = false
    private var backgroundGeneration = 0
    private struct Worker {
        let id: UUID
        let messageId: String
        let uploads: Bool
        let task: Task<Void, Never>
    }

    /// Conversations that may send at once, and how many of those may be uploading (the server takes two per person):
    /// a text to someone never waits for videos going to others.
    private static let sendersAtOnce = 6
    private static let uploadsAtOnce = 2

    private var workers: [String: Worker] = [:]
    private var listeners: [UUID: AsyncStream<Event>.Continuation] = [:]
    private let storage = ChatLocalStore.shared
    private let api = APIClient.shared

    func start(account: String) {
        guard case let .signedIn(user) = AuthManager.shared.state, user.id == account else { return }
        guard self.account != account else { return }
        stop()
        self.account = account
        scope = ChatLocalStore.scope(server: api.apiBaseURL.absoluteString, account: account)
        version = storage.sessionVersion
        requestGeneration = AuthManager.shared.requestSessionGeneration
        let started = lifetime
        restore(lifetime: started)
        socketTask = Task { [weak self] in
            let stream = SocketClient.shared.events(
                named: "message:new", as: ChatRealtimeMessageEnvelope.self, keyDecodingStrategy: .useDefaultKeys
            )
            for await event in stream {
                guard let self, lifetime == started else { return }
                confirm(event.message)
            }
        }
        connectionTask = Task { [weak self] in
            for await state in SocketClient.shared.connectionStates() {
                guard let self, lifetime == started else { return }
                guard state == .connected else { continue }
                for index in messages.indices where messages[index].status == .retrying && messages[index].rateLimited != true {
                    messages[index].retryAt = nil
                }
                pump()
            }
        }
    }

    /// Reads the saved queue. It can't be read while the phone is locked: a push or a Lock Screen button may start the app
    /// then, and the next return to the foreground reads it again.
    private func restore(lifetime started: Int) {
        loadTask = Task { [weak self] in
            guard let self else { return }
            do {
                let saved = try await storage.loadOutbox(scope: scope, version: version)
                guard lifetime == started else { return }
                messages = saved
                restoreFailure = nil
                publish(.changed)
                pump()
            } catch {
                guard lifetime == started, !Task.isCancelled else { return }
                restoreFailure = "Couldn't restore unsent messages. Reopen the app to try again."
                publish(.changed)
            }
        }
    }

    func stop() {
        lifetime += 1
        uploadProgress.fractions.removeAll()
        endBackgroundTime()
        backgroundExpired = false
        loadTask?.cancel()
        socketTask?.cancel()
        connectionTask?.cancel()
        wakeTask?.cancel()
        for worker in workers.values {
            worker.task.cancel()
        }
        workers.removeAll()
        messages.removeAll()
        takenUpDrafts.removeAll()
        sentDrafts.removeAll()
        account = nil
        restoreFailure = nil
        ChatDirectRooms.shared.clear()
        publish(.changed)
    }

    func events() -> AsyncStream<Event> {
        let id = UUID()
        return AsyncStream { continuation in
            listeners[id] = continuation
            continuation.yield(.changed)
            continuation.onTermination = { [weak self] _ in
                Task { @MainActor in self?.listeners[id] = nil }
            }
        }
    }

    func enqueue(
        _ message: ChatOutboxMessage, attachments: [ChatQueuedAttachment], expectedAccount: String, draft: ChatComposerDraft? = nil
    ) async throws {
        let started = lifetime
        await loadTask?.value
        guard lifetime == started, account == expectedAccount else { throw CancellationError() }
        guard restoreFailure == nil else { throw ChatLocalStorageError.unavailable }
        try await storage.enqueue(message, attachments: attachments, scope: scope, version: version, draft: draft)
        guard lifetime == started else { throw CancellationError() }
        messages.append(message)
        messages.sort { $0.queuedAt < $1.queuedAt }
        if let draft, let takenUp = takenUpDrafts.removeValue(forKey: draft.id) { sentDrafts[draft.id] = takenUp + [draft] }
        publish(.changed)
        pump()
    }

    func restoreComposer(thread: String, expectedAccount: String) async throws -> (ChatComposerDraft, [ChatQueuedAttachment])? {
        let started = lifetime
        await loadTask?.value
        guard lifetime == started, account == expectedAccount else { throw CancellationError() }
        guard restoreFailure == nil else { throw ChatLocalStorageError.unavailable }
        let restored = try await storage.loadDraft(scope: scope, thread: thread, version: version)
        guard lifetime == started else { throw CancellationError() }
        if let draft = restored?.0 { takenUpDrafts[draft.id, default: []].append(draft) }
        return restored
    }

    func retry(_ id: String) async {
        guard let index = messages.firstIndex(where: { $0.id == id }), messages[index].status != .refused else { return }
        if messages[index].rateLimited == true, let retryAt = messages[index].retryAt, retryAt > Date() { return }
        messages[index].status = .queued
        messages[index].retryAt = nil
        messages[index].rateLimited = false
        messages[index].failure = nil
        try? await storage.updateOutbox(messages[index], scope: scope, version: version)
        publish(.changed)
        pump()
    }

    func confirm(_ message: ChatMessageDTO) {
        guard let id = message.clientMessageId, let accepted = messages.first(where: { $0.id == id }) else { return }
        messages.removeAll { $0.id == id }
        publish(.accepted(message))
        publish(.changed)
        let version = version
        Task { await storage.removeOutbox(id, version: version) }
        releaseWorker(for: accepted)
        pump()
    }

    func discard(_ id: String) async {
        guard let message = messages.first(where: { $0.id == id }) else { return }
        messages.removeAll { $0.id == id }
        releaseWorker(for: message)
        publish(.changed)
        await storage.removeOutbox(id, version: version)
        pump()
    }

    /// A socket/history acknowledgement is enough to release the next send,
    /// even while the accepted POST response is delayed or lost. Match the
    /// message as well as the thread so discarding a later item leaves the
    /// current send alone; the worker token guards its eventual completion.
    private func releaseWorker(for message: ChatOutboxMessage) {
        guard let worker = workers[message.threadKey], worker.messageId == message.id else { return }
        workers[message.threadKey] = nil
        uploadProgress.fractions[message.id] = nil
        worker.task.cancel()
    }

    private func publish(_ event: Event) {
        for listener in listeners.values {
            listener.yield(event)
        }
    }

    private func pump() {
        wakeTask?.cancel()
        guard !backgroundExpired else { return }
        if UIApplication.shared.applicationState == .background { enteredBackground() }
        var visited = Set<String>()
        var nextWake: Date?
        for message in messages where message.status == .queued || message.status == .retrying {
            let thread = message.threadKey
            guard visited.insert(thread).inserted, workers[thread] == nil else { continue }
            if let retryAt = message.retryAt, retryAt > Date() {
                nextWake = min(nextWake ?? retryAt, retryAt)
                continue
            }
            let uploads = message.fileIds == nil && !message.attachments.isEmpty
            guard workers.count < Self.sendersAtOnce,
                  !uploads || workers.values.count(where: \.uploads) < Self.uploadsAtOnce else { continue }
            let started = lifetime
            let workerId = UUID()
            let task = Task { [weak self] in
                guard let self else { return }
                await transmit(message, lifetime: started)
                guard lifetime == started, workers[thread]?.id == workerId else { return }
                workers[thread] = nil
                uploadProgress.fractions[message.id] = nil
                pump()
            }
            workers[thread] = Worker(id: workerId, messageId: message.id, uploads: uploads, task: task)
        }
        if let nextWake {
            wakeTask = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(max(0.1, nextWake.timeIntervalSinceNow))) } catch { return }
                self?.pump()
            }
        }
        if workers.isEmpty, nextWake == nil { endBackgroundTime() }
    }

    private func transmit(_ original: ChatOutboxMessage, lifetime started: Int) async {
        guard lifetime == started, messages.contains(where: { $0.id == original.id }), !Task.isCancelled else { return }
        var message = original
        do {
            message = try await prepareReplyRoom(message, lifetime: started)
            if message.roomId == nil {
                if message.destination == .room {
                    message.roomId = message.targetId
                } else {
                    let response: CreateDirectChatResponse = try await api.request(
                        ChatEndpoints.createDirectChat(otherUserId: message.targetId), expectedSessionGeneration: requestGeneration
                    )
                    message.roomId = response.roomId
                }
                try await saveProgress(message, lifetime: started)
            }
            guard let roomId = message.roomId else { throw APIError.invalidResponse }
            if message.fileIds == nil {
                if message.attachments.isEmpty {
                    // Nothing was uploaded, so the request goes out without
                    // another durable write first: a retry derives the same
                    // empty list and reuses the same idempotency key.
                    message.fileIds = []
                } else {
                    let upload = try await storage.uploadBody(message, scope: scope, version: version)
                    guard lifetime == started, !Task.isCancelled else {
                        try? FileManager.default.removeItem(at: upload.url)
                        throw CancellationError()
                    }
                    let id = message.id
                    let response = try await MultipartUploader.shared.uploadChatMedia(
                        roomId: roomId, prepared: upload, expectedSessionGeneration: requestGeneration
                    ) { [weak self] fraction in
                        Task { @MainActor in self?.noteProgress(fraction, of: id, lifetime: started) }
                    }
                    message.fileIds = response.media.map(\.id)
                    // Persist successful upload ids before the message request. A
                    // relaunch after a lost POST response reuses both idempotency keys.
                    try await saveProgress(message, lifetime: started)
                }
            }
            let files = message.fileIds ?? []
            ChatPerformance.signposter.emitEvent("SendPost")
            let response: SendChatMessageResponse = try await api.request(ChatEndpoints.sendMessage(body: SendChatMessageBody(
                roomId: roomId,
                messageText: message.text.isEmpty ? nil : message.text,
                messageType: message.messageType ?? (files.isEmpty ? "text" : "file"),
                fileIds: files.isEmpty ? nil : files,
                clientMessageId: message.id,
                replyToId: message.replyToId,
                topicId: message.topicId,
                metadata: message.metadata,
                asBusinessUserId: message.businessUserId
            )), expectedSessionGeneration: requestGeneration)
            ChatPerformance.signposter.emitEvent("SendResponse")
            guard lifetime == started else { return }
            confirm(response.message)
        } catch {
            await recordFailure(error, message: message, lifetime: started)
        }
    }

    private func recordFailure(_ error: any Error, message original: ChatOutboxMessage, lifetime started: Int) async {
        var message = original
        guard lifetime == started, messages.contains(where: { $0.id == message.id }), !Task.isCancelled else { return }
        message.attempts += 1
        message.failure = error.localizedDescription
        message.rateLimited = false
        if ChatSendFailure.isTransient(error) {
            message.status = .retrying
            let backoff = min(60, pow(2, Double(min(message.attempts, 6))))
            if case let APIError.clientError(status, _) = error { message.rateLimited = status == 429 }
            message.retryAt = Date().addingTimeInterval(max(backoff, ChatSendFailure.serverRetryDelay(error)))
        } else {
            message.status = ChatSendFailure.isRefused(error) ? .refused : .failed
            message.retryAt = nil
        }
        do {
            try await saveProgress(message, lifetime: started)
        } catch {
            guard lifetime == started, let index = messages.firstIndex(where: { $0.id == message.id }) else { return }
            // Its progress couldn't be saved (a full disk). The message itself is saved, and asking the server again is
            // safe under the same id: it tries again, here and after a relaunch, instead of giving up.
            if message.status == .retrying { message.retryAt = max(message.retryAt ?? .distantPast, Date().addingTimeInterval(5)) }
            messages[index] = message
            publish(.changed)
        }
    }

    private func saveProgress(_ message: ChatOutboxMessage, lifetime started: Int) async throws {
        guard lifetime == started, messages.contains(where: { $0.id == message.id }) else { throw CancellationError() }
        try await storage.updateOutbox(message, scope: scope, version: version)
        guard lifetime == started, let index = messages.firstIndex(where: { $0.id == message.id }) else { throw CancellationError() }
        messages[index] = message
        publish(.changed)
    }
}

private extension ChatOutbox {
    func noteProgress(_ fraction: Double, of id: String, lifetime started: Int) {
        guard lifetime == started, workers.values.contains(where: { $0.messageId == id }) else { return }
        // In whole percents: more often than that only redraws the same number.
        let percent = (fraction * 100).rounded(.down) / 100
        if uploadProgress.fractions[id] != percent { uploadProgress.fractions[id] = percent }
    }

    /// Asked once a room; afterwards it is known.
    func verifyDirectRoom(_ room: String, sender: String, message: ChatOutboxMessage) async throws {
        guard !ChatDirectRooms.shared.isKnown(room: room, sender: sender, peer: message.targetId) else { return }
        let detail: ChatRoomDetailResponse = try await api.request(
            ChatEndpoints.room(roomId: room, asBusinessUserId: message.businessUserId),
            expectedSessionGeneration: requestGeneration
        )
        guard detail.hasCompleteReplyAudience else { throw ChatReplyScopeError.unverifiedAudience }
        guard detail.isDirectConversation(senderId: sender, peerId: message.targetId) else { throw ChatReplyScopeError.differentAudience }
        ChatDirectRooms.shared.remember(room: room, sender: sender, peer: message.targetId)
    }

    func prepareReplyRoom(_ original: ChatOutboxMessage, lifetime started: Int) async throws -> ChatOutboxMessage {
        guard original.replyToId != nil else { return original }
        var message = original
        guard let replyRoom = message.replyRoomId else { throw ChatReplyScopeError.differentAudience }
        if message.destination == .person {
            guard let account else { throw CancellationError() }
            let sender = message.businessUserId ?? account
            try await verifyDirectRoom(replyRoom, sender: sender, message: message)
        } else if replyRoom != message.targetId {
            throw ChatReplyScopeError.differentAudience
        }
        guard lifetime == started, !Task.isCancelled else { throw CancellationError() }
        if message.roomId != replyRoom {
            // Uploaded references belong to their original room. Keep a legacy
            // send recoverable instead of moving those files to another room.
            guard message.fileIds?.isEmpty != false else { throw ChatReplyScopeError.differentAudience }
            message.roomId = replyRoom
            try await saveProgress(message, lifetime: started)
        }
        return message
    }
}

extension ChatOutbox {
    /// Finish pending work within the OS's finite background allowance. The
    /// encrypted queue remains authoritative when time expires or iOS kills us.
    func enteredBackground() {
        guard account != nil, !backgroundExpired, backgroundTask == .invalid,
              !workers.isEmpty || messages.contains(where: { $0.status == .queued || $0.status == .retrying }) else { return }
        backgroundGeneration += 1
        let generation = backgroundGeneration
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Chat send") { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, backgroundGeneration == generation else { return }
                backgroundExpired = true
                wakeTask?.cancel()
                for worker in workers.values {
                    worker.task.cancel()
                }
                workers.removeAll()
                endBackgroundTime()
            }
        }
    }

    func enteredForeground() {
        backgroundExpired = false
        endBackgroundTime()
        if account != nil, restoreFailure != nil { restore(lifetime: lifetime) }
        pump()
    }

    private func endBackgroundTime() {
        backgroundGeneration += 1
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }
}
