//
//  CustomerPapers.swift
//  Pantopus
//
//  The receipt or invoice PDF "Orders, bookings & rewards" opens, in a file for the system's own Share and Save.
//

import Foundation

/// Where a receipt on screen is kept: one at a time, and none after signing out.
enum CustomerPapers {
    static var folder: URL {
        FileManager.default.temporaryDirectory.appending(path: "receipts", directoryHint: .isDirectory)
    }

    /// The PDF at a path the server named, in a file called `name` for the system's own Share and Save.
    @MainActor
    static func read(path: String, name: String, api: APIClient) async throws -> URL {
        let data = try await api.requestData(CustomerTransactionsEndpoints.paper(path: path))
        let words = name.components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>\n")).joined(separator: " ")
        let safe = words.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        clear()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: "\(safe.isEmpty ? "Receipt" : String(safe.prefix(80))).pdf")
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        return file
    }

    static func clear() {
        try? FileManager.default.removeItem(at: folder)
    }
}
