//
//  ProfileSourcesContent+Owner.swift
//  Pantopus
//
//  The owner's own first tab: a shelf and doors to fill where the server sent none (CONTRACT P3.1, P3.3 send each
//  only when it holds something), placed where the server would put them.
//

import Foundation

extension ProfileSourcesContent {
    /// The owner's first tab with a shelf and doors to fill where the server sent none (it sends each only when it
    /// holds something): where the server would put them, before Get to know, pinned posts, With others and the rows.
    static func withOwnShelfAndDoors(_ blocks: [ProfilePageBlockDTO], firstName: String) -> [ProfilePageBlockDTO] {
        var out = blocks
        func place(_ block: ProfilePageBlockDTO, before ids: Set<String>) {
            let at = out.firstIndex { block in
                ids.contains(block.id) || block.kindKey.map(ids.contains) == true
            } ?? out.endIndex
            out.insert(block, at: at)
        }
        if !out.contains(where: { if case .shelf = $0.content { true } else { false } }) {
            place(
                ProfilePageBlockDTO(id: "shelf", title: "On \(firstName)'s shelf", content: .shelf([])),
                before: ["prompts", "pinned_posts", "with_others", "rows"]
            )
        }
        if !out.contains(where: { if case .doors = $0.content { true } else { false } }) {
            place(
                ProfilePageBlockDTO(
                    id: "doors",
                    title: "Doors \(firstName) keeps open",
                    content: .doors([], leaveCard: nil, signInNote: nil)
                ),
                before: ["more_closer", "shelf", "prompts", "pinned_posts", "with_others", "rows"]
            )
        }
        return out
    }
}

extension ProfilePageBlockDTO {
    /// The block's kind, for the few the owner's own shelf and doors are placed before.
    var kindKey: String? {
        switch content {
        case .prompts: "prompts"
        case .pinnedPosts: "pinned_posts"
        case .rows: "rows"
        case .moreCloser: "more_closer"
        case .shelf: "shelf"
        default: nil
        }
    }
}
