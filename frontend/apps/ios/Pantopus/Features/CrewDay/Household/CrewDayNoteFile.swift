//
//  CrewDayNoteFile.swift
//  Pantopus
//
//  The small file that holds the notes of taps that take money. It stays on this device: no backup holds it, and it is closed
//  until the device was unlocked once.
//

import Foundation

struct CrewDayNoteFile {
    private var folder: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("CrewDayPayments", isDirectory: true)
    }

    private var path: URL {
        folder.appendingPathComponent("notes.json")
    }

    func read() -> Data? {
        try? Data(contentsOf: path)
    }

    var isThere: Bool {
        FileManager.default.fileExists(atPath: path.path)
    }

    /// True once it is gone.
    func remove() -> Bool {
        try? FileManager.default.removeItem(at: path)
        return !isThere
    }

    /// True only once it is on the device's storage: then it is there also after the power failed right away.
    func write(_ data: Data) -> Bool {
        do {
            let protection = FileProtectionType.completeUntilFirstUserAuthentication
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.protectionKey: protection])
            var kept = folder
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try kept.setResourceValues(values)
            try data.write(to: path, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            return false
        }
        // The file, then its name in the folder: the write put a new file in place of the old one.
        return Self.isStored(path) && Self.isStored(folder)
    }

    /// The system keeps a write to itself for a while. This waits until the storage has it.
    private static func isStored(_ url: URL) -> Bool {
        let file = Darwin.open(url.path, O_RDONLY)
        guard file >= 0 else { return false }
        defer { close(file) }
        return fcntl(file, F_FULLFSYNC) == 0 || fsync(file) == 0
    }
}
