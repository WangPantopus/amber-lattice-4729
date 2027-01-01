import Foundation

/// A send keeps its original id and payload until the server confirms it.
/// Attachments name encrypted files; their bytes are never put in the JSON envelope.
struct ChatOutboxMessage: Codable, Identifiable {
    enum Destination: String, Codable { case person, room }
    enum Status: String, Codable { case queued, retrying, failed, refused }

    let id: String
    let destination: Destination
    let targetId: String
    let businessUserId: String?
    var roomId: String?
    let text: String
    let messageType: String?
    let metadata: [String: JSONValue]?
    let replyToId: String?
    let replyRoomId: String?
    let topicId: String?
    let createdAt: String
    let queuedAt: Date
    let attachments: [ChatOutboxAttachment]
    var fileIds: [String]?
    var status: Status = .queued
    var attempts = 0
    var retryAt: Date?
    // Optional so queues saved before cooldown tracking still decode.
    var rateLimited: Bool?
    var failure: String?

    var threadKey: String {
        "\(destination)|\(targetId)|\(businessUserId ?? "")"
    }

    /// What the list of chats says while this message still waits on the phone: "Not sent yet: See you at five".
    /// Nil for one on its way right now.
    func unsentLine(isOnline: Bool) -> String? {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let what = !words.isEmpty ? words : attachments.count == 1 && attachments[0].isImage ? "a photo" : "your message"
        switch status {
        case .failed, .refused: return "Not sent: \(what)"
        case .retrying: return "Not sent yet: \(what)"
        case .queued: return isOnline ? nil : "Not sent yet: \(what)"
        }
    }
}

struct ChatOutboxAttachment: Codable, Identifiable, Equatable {
    let id: String
    let filename: String
    let mimeType: String
    let isImage: Bool
    let size: Int
    let liveVideoSize: Int?
    /// A video's still, when one could be made. Optional, so queues saved before it still decode.
    let posterSize: Int?

    var file: String {
        ScreenStoreDisk.hashed(id) + ".sealed"
    }

    var liveVideoFile: String {
        ScreenStoreDisk.hashed(id) + "-live.sealed"
    }

    var posterFile: String {
        ScreenStoreDisk.hashed(id) + "-poster.sealed"
    }

    /// Each file kept for it: the attachment, a Live Photo's clip, a video's still.
    func parts(of attachment: ChatQueuedAttachment) -> [(bytes: Data, file: String)] {
        guard let data = attachment.data else { return [] }
        return [(data, file)] + (attachment.liveVideo.map { [($0, liveVideoFile)] } ?? [])
            + (attachment.poster.map { [($0, posterFile)] } ?? [])
    }

    init(_ attachment: ChatQueuedAttachment) {
        id = attachment.id
        filename = attachment.filename
        mimeType = attachment.mimeType
        isImage = attachment.kind == .image
        size = attachment.data?.count ?? 0
        liveVideoSize = attachment.liveVideo?.count
        posterSize = attachment.poster?.count
    }
}

enum ChatLocalStorageError: LocalizedError {
    case quota
    case attachmentLimit(megabytes: Int)
    case unsupportedAttachment
    case damagedAttachment
    case unavailable

    var errorDescription: String? {
        switch self {
        case .quota: "What waits to be sent can be up to 250 MB. Let uploads finish or send fewer files, then try again."
        case let .attachmentLimit(megabytes): "This attachment exceeds the \(megabytes) MB file limit. Choose a smaller file."
        case .unsupportedAttachment: "Choose a photo, video, PDF, Word, Excel, or text file. Other file types aren't supported in chat."
        case .damagedAttachment: "That queued file could not be restored. Attach it again to send it."
        case .unavailable: "Couldn't save this message on your device. Reopen the app and try again."
        }
    }
}

enum ChatReplyScopeError: LocalizedError {
    case differentAudience
    case unverifiedAudience

    var errorDescription: String? {
        switch self {
        case .differentAudience: "Open the original conversation to reply to this message, or cancel the reply to send here."
        case .unverifiedAudience:
            "Couldn't verify this reply's conversation. Your message is saved. Try again later or open the original conversation."
        }
    }
}

/// Never-sent composer state uses the same account key and chunk format as the
/// outbox, but is not eligible for delivery until its directory is promoted.
struct ChatComposerDraft: Codable {
    let id: String
    let threadKey: String
    let text: String
    let reply: ChatReplyPreview?
    let editingMessageId: String?
    let topicId: String?
    let updatedAt: Date
    let attachments: [ChatOutboxAttachment]

    var isEmpty: Bool {
        text.isEmpty && attachments.isEmpty && reply == nil && editingMessageId == nil
    }

    /// The same words, files and reply, whenever they were saved.
    func holdsTheSame(as other: ChatComposerDraft) -> Bool {
        text == other.text && attachments == other.attachments && reply == other.reply && editingMessageId == other.editingMessageId
    }
}
