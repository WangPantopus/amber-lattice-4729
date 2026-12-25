//
//  ProfileSourcesContent.swift
//  Pantopus
//
//  The profile with sources as it was read (`ProfilePageModel`): the page, its rings and its tabs, ready to draw.
//

import Foundation

/// The page, ready to draw.
struct ProfileSourcesContent: Equatable {
    let page: ProfilePageDTO
    let rings: ProfileRings?
    /// Tabs with something the app knows how to draw, in the server's order.
    let tabs: [ProfileSourcesTab]

    var header: ProfilePageHeaderDTO {
        page.header
    }

    var isOwner: Bool {
        page.view == "owner"
    }

    init(page: ProfilePageDTO) {
        self.page = page
        let raw = page.header.rings
        rings = ProfileRings(from: raw.from, now: raw.now, lanes: [.home: raw.home, .work: raw.work, .others: raw.others])
        let owner = page.view == "owner"
        let firstName = page.header.firstName
        var shown: [ProfileSourcesTab] = page.tabs.compactMap { tab in
            // The owner's Work stays even when empty: it is where "Add a piece" and the offered jobs are (SPEC 2A).
            guard let key = ProfileSourcesTab.Key(rawValue: tab.key), !tab.blocks.isEmpty || (owner && key == .work) else {
                return nil
            }
            let blocks = owner && key == .person ? Self.withOwnShelfAndDoors(tab.blocks, firstName: firstName) : tab.blocks
            return ProfileSourcesTab(key: key, title: tab.title, blocks: blocks)
        }
        // The server leaves out an empty Work; your own page keeps the tab, or there'd be nowhere to add the first piece.
        if owner, !shown.isEmpty, !shown.contains(where: { $0.key == .work }) {
            shown.insert(ProfileSourcesTab(key: .work, title: "Work", blocks: []), at: 1)
        }
        // Their Record always has its tab too: what they saved is there (`SavedRecordCard`).
        if owner, !shown.isEmpty, !shown.contains(where: { $0.key == .record }) {
            shown.append(ProfileSourcesTab(key: .record, title: "Record", blocks: []))
        }
        tabs = shown
    }

    /// The tab a link names, when it was sent.
    func tab(_ key: ProfileSourcesTab.Key) -> ProfileSourcesTab? {
        tabs.first { $0.key == key }
    }

    /// Whose a piece is when it is another person's on this page ("With Maria Kovács").
    func with(pieceId id: String) -> ProfilePieceWithDTO? {
        for tab in tabs {
            for block in tab.blocks {
                if case let .pieces(group) = block.content, let piece = group.pieces.first(where: { $0.id == id }), piece.with != nil {
                    return piece.with
                }
            }
        }
        return nil
    }

    /// The piece's ink, wherever this page lists it (for the dots on the work rings).
    func pieceInk(_ id: String) -> ProfileInk? {
        for tab in tabs {
            for block in tab.blocks {
                if case let .pieces(group) = block.content, let piece = group.pieces.first(where: { $0.id == id }) {
                    return ProfileInk(serverValue: piece.line.ink)
                }
            }
        }
        return nil
    }
}

struct ProfileSourcesTab: Equatable, Identifiable {
    enum Key: String {
        case person, work, record
    }

    let key: Key
    let title: String
    let blocks: [ProfilePageBlockDTO]

    var id: Key {
        key
    }
}
