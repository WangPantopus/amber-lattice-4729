//
//  MomentsDraftFiles.swift
//  Pantopus
//
//  The temporary files a draft's video lives in: a library video's copy
//  (`MomentsLibraryLoader.videoFile`) and a camera recording
//  (`MomentsCameraController`). Each is needed while it is the draft (the
//  Post sheet and the marks editor play it, its export and Text and Draw's
//  export read it) and never after: posting, the uploader and a retry from
//  the map read only the outbox. So each goes with its draft, and any left by
//  an earlier time the composer was open are swept when it opens again. A
//  recording the camera is still writing is never touched.
//

import Foundation
import os

enum MomentsDraftFiles {
    static let libraryPrefix = "moment-library-"
    static let cameraPrefix = "moment-camera-"
    /// Recordings the camera is writing now (their file names).
    private static let writing = OSAllocatedUnfairLock(initialState: Set<String>())

    /// A new file in the temporary folder for a library copy or a recording.
    static func newFile(_ prefix: String) -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("\(prefix)\(UUID().uuidString).mov")
    }

    /// The camera started writing `url` / finished with it.
    static func beginWriting(_ url: URL) {
        writing.withLock { _ = $0.insert(url.lastPathComponent) }
    }

    static func endWriting(_ url: URL) {
        writing.withLock { _ = $0.remove(url.lastPathComponent) }
    }

    /// One of these files: a library copy, a recording, or a recording named as earlier builds named them
    /// ("moment-<uuid>.mov"). Save to Photos' "moment-<uuid>.mp4" removes itself and isn't one.
    static func isDraftFile(_ name: String) -> Bool {
        if name.hasPrefix(libraryPrefix) || name.hasPrefix(cameraPrefix) { return true }
        guard name.hasPrefix("moment-"), name.hasSuffix(".mov") else { return false }
        return UUID(uuidString: String(name.dropFirst("moment-".count).dropLast(".mov".count))) != nil
    }

    /// Removes `url` when it is one of these files and the camera isn't writing it.
    static func drop(_ url: URL?) {
        guard let url, isDraftFile(url.lastPathComponent), !isWriting(url.lastPathComponent) else { return }
        Task.detached(priority: .utility) { try? FileManager.default.removeItem(at: url) }
    }

    /// Those left by an earlier time the composer was open (the app closed with a draft on the sheet, a pick that
    /// finished after the composer closed): all but `keeping`, any the camera is writing, and any written since this
    /// was called.
    static func sweep(keeping: URL?) {
        sweepStudioLeftovers()
        let kept = keeping?.lastPathComponent
        let since = Date()
        Task.detached(priority: .utility) {
            let manager = FileManager.default
            let folder = manager.temporaryDirectory
            for name in (try? manager.contentsOfDirectory(atPath: folder.path)) ?? [] where isDraftFile(name) && name != kept {
                let file = folder.appendingPathComponent(name)
                guard !isWriting(name), let written = (try? manager.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date,
                      written < since else { continue }
                try? manager.removeItem(at: file)
            }
        }
    }

    /// The Studio's own temporary files (I-H4): a voice, place sound, whisper or voice pin ("moment-sound-"), a Live
    /// Photo's clip ("motion-", "motion-raw-") and, from earlier builds, a Live Photo made a loop ("live-loop-").
    static func isStudioFile(_ name: String) -> Bool {
        (name.hasPrefix("moment-sound-") && name.hasSuffix(".m4a"))
            || ((name.hasPrefix("motion-") || name.hasPrefix("live-loop-")) && name.hasSuffix(".mov"))
    }

    /// A photo or video another screen wrote into the temporary folder to hand to the composer (`use(shared:isVideo:)`):
    /// share-in's and "Your day"'s ("shared-…") and the Post composer's switch to a Moment ("pulse-switch-…").
    static func isHandedOver(_ name: String) -> Bool {
        name.hasPrefix("shared-") || name.hasPrefix("pulse-switch-")
    }

    /// Handed-over files an open composer has yet to read (their names): the sweep leaves them. A copy keeps the date
    /// of the file it was made from, so one made a moment ago can look as if an earlier run left it.
    private static let awaited = OSAllocatedUnfairLock(initialState: Set<String>())

    /// A composer opened with `url` to read once its gate opens.
    static func awaitsComposer(_ url: URL?) {
        guard let url else { return }
        awaited.withLock { _ = $0.insert(url.lastPathComponent) }
    }

    /// Removes a handed-over file once the composer has read or copied it. Before this nothing ever removed one.
    static func dropHandedOver(_ url: URL) {
        let folder = url.deletingLastPathComponent().standardizedFileURL.path
        guard isHandedOver(url.lastPathComponent), folder == FileManager.default.temporaryDirectory.standardizedFileURL.path
        else { return }
        awaited.withLock { _ = $0.remove(url.lastPathComponent) }
        Task.detached(priority: .utility) { try? FileManager.default.removeItem(at: url) }
    }

    /// When this run of the app began. A Studio file written before it belongs to no draft: a draft, and a send that
    /// was still going up, live only in memory, so nothing of an earlier run can still want its file. Unknown (the
    /// system wouldn't say): nothing is swept.
    private static let began: Date = {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&name, UInt32(name.count), &info, &size, nil, 0) == 0 else { return .distantPast }
        let started = info.kp_proc.p_starttime
        guard started.tv_sec > 0 else { return .distantPast }
        return Date(timeIntervalSince1970: TimeInterval(started.tv_sec) + TimeInterval(started.tv_usec) / 1_000_000)
    }()

    private static let sweptStudio = OSAllocatedUnfairLock(initialState: false)

    /// Once each run, when the composer first opens: the Studio files an earlier run left (the app closed with a sound
    /// on a draft, or was ended while a sound or a clip was going up). Before this nothing ever removed them. And the
    /// files handed to a composer that never took them, but for the one the composer opening now is to read.
    static func sweepStudioLeftovers() {
        let first = sweptStudio.withLock { done in
            defer { done = true }
            return !done
        }
        guard first else { return }
        let before = began
        Task.detached(priority: .utility) {
            let manager = FileManager.default
            let folder = manager.temporaryDirectory
            for name in (try? manager.contentsOfDirectory(atPath: folder.path)) ?? [] where isStudioFile(name) || isHandedOver(name) {
                let file = folder.appendingPathComponent(name)
                guard let written = (try? manager.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date,
                      written < before, !awaited.withLock({ $0.contains(name) }) else { continue }
                try? manager.removeItem(at: file)
            }
        }
    }

    private static func isWriting(_ name: String) -> Bool {
        writing.withLock { $0.contains(name) }
    }
}
