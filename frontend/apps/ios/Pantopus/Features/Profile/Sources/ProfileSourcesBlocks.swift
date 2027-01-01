//
//  ProfileSourcesBlocks.swift
//  Pantopus
//
//  The blocks of the profile with sources (CONTRACT.md §3.2), one view each,
//  drawn as the boards draw them. A block the app doesn't know never reaches
//  here (the DTO skips it); a block with nothing in it isn't sent. Nothing on
//  this page says a part is off: what isn't sent simply isn't drawn.
//

import SwiftUI

/// What the blocks need from the screen around them.
struct ProfileBlockContext {
    let firstName: String
    let profileUserId: String
    let viewerId: String?
    let isOwner: Bool
    /// The pinned posts today's read found (`pinned_posts` draws them with the app's own card).
    let pinnedPosts: [FeedPostDTO]
    let openLink: (ProfilePageLinkDTO) -> Void
    let openPost: (String) -> Void
    let openTogether: (ProfileTogetherLine.Target) -> Void
    /// "Ask to connect" on `more_closer`; nil when there is nothing to ask.
    let askToConnect: (() -> Void)?
    /// Edit on your own Pinned and Get to know.
    let edit: (() -> Void)?
    /// A piece's ink, for the dots on the work rings.
    let pieceInk: (String) -> ProfileInk?
    /// The month open over Record, marked on the chart (board 13).
    var openedMonth: ProfileRingMonth?
    /// Your own page with the server's ties on: add and change roles and schools ("Worked and learned").
    var editRole: ((ProfileRoleEditorStart) -> Void)?
    /// The person's rings, for the print of them on the wall.
    var rings: ProfileRings?
    /// How many times the page has been read.
    var reads = 0
    /// Your own page: the empty place on your wall opens the piece editor.
    var addPiece: (() -> Void)?
    /// Your own page: open your shelf (P3.1) and your doors (P3.3), pushed.
    var editShelf: (() -> Void)?
    var editDoors: (() -> Void)?
    /// Someone else's page, signed in: "Leave your card" (board 20).
    var leaveCard: (() -> Void)?
    /// Your own page: a visitor's conversation, from "Write back" on their card.
    var openConversation: ((_ userId: String, _ name: String?) -> Void)?
}

/// A run of blocks, with Says and Known for sharing one card when they come together (board 1), and the work line
/// with the list of pieces under it in one card (board 7), where its year chips and kinds narrow the list.
struct ProfileBlockList: View {
    let blocks: [ProfilePageBlockDTO]
    let context: ProfileBlockContext
    /// The page whose opened month goes beside the Record chart (two columns); nil opens it in a card.
    var monthBeside: ProfilePageModel?

    private enum Group: Identifiable {
        case single(ProfilePageBlockDTO)
        case saysAndKnownFor(ProfilePageBlockDTO, ProfilePageBlockDTO)
        case work(rings: ProfilePageBlockDTO, ProfileWorkRingsDTO, list: ProfilePageBlockDTO, ProfilePiecesDTO)

        var id: String {
            switch self {
            case let .single(block): block.id
            case let .saysAndKnownFor(block, _): block.id
            case let .work(rings, _, _, _): rings.id
            }
        }
    }

    var body: some View {
        ForEach(groups) { group in
            switch group {
            case let .single(block):
                ProfileBlockView(block: block, context: context, inSharedCard: false)
                if case .recordChart = block.content, let monthBeside, monthBeside.openedMonth != nil {
                    ProfileMonthPanel(model: monthBeside, onOpenLink: context.openLink)
                        .besideBlockBefore()
                }
            case let .saysAndKnownFor(says, knownFor):
                ProfileBlockCard {
                    ProfileBlockView(block: says, context: context, inSharedCard: true)
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.vertical, 14)
                    ProfileBlockView(block: knownFor, context: context, inSharedCard: true)
                }
            case let .work(ringsBlock, rings, listBlock, list):
                ProfileWorkRingsBlock(
                    title: ringsBlock.title,
                    rings: rings,
                    context: context,
                    list: list,
                    listTitle: listBlock.title,
                    pinned: pinnedPieces
                )
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("profileBlock_\(ringsBlock.id)")
            }
        }
    }

    private var pinnedPieces: [ProfilePieceDTO] {
        blocks.flatMap { block -> [ProfilePieceDTO] in
            if case let .pieces(pieces) = block.content, pieces.style == "pinned" { return pieces.pieces }
            return []
        }
    }

    private var groups: [Group] {
        var out: [Group] = []
        var index = 0
        while index < blocks.count {
            let block = blocks[index]
            let next = index + 1 < blocks.count ? blocks[index + 1] : nil
            if case .says = block.content, let next, next.isKnownFor {
                out.append(.saysAndKnownFor(block, next))
                index += 2
            } else if case let .workRings(rings) = block.content, let next, case let .pieces(list) = next.content,
                      list.style != "pinned" {
                out.append(.work(rings: block, rings, list: next, list))
                index += 2
            } else {
                out.append(.single(block))
                index += 1
            }
        }
        return out
    }
}

struct ProfileBlockView: View {
    let block: ProfilePageBlockDTO
    let context: ProfileBlockContext
    var inSharedCard = false

    var body: some View {
        content
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("profileBlock_\(block.id)")
    }

    @ViewBuilder private var content: some View {
        switch block.content {
        case let .lines(lines, more):
            if block.id == "worked_learned", let editRole = context.editRole {
                ProfileOwnerRolesBlock(title: block.title, lines: lines, onEdit: editRole)
            } else {
                ProfileLinesBlock(title: block.title, titleColor: laneColor, lines: lines, more: more, context: context)
            }
        case let .says(line):
            card { ProfileSaysBlock(title: block.title ?? "Says", line: line) }
        case let .knownFor(lines, more, write):
            card { ProfileKnownForBlock(title: block.title ?? "Known for", lines: lines, more: more, write: write, context: context) }
        case let .knownForWrite(write):
            if !inSharedCard {
                ProfileKnownForWriteBlock(title: block.title ?? "Known for", write: write, context: context)
            } else {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ProfileBlockTitle(title: block.title ?? "Known for")
                    ProfileWriteLineButton(write: write, context: context)
                }
            }
        case let .knownForHidden(text, more):
            if context.isOwner, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                card { ProfileKnownForHiddenBlock(title: block.title ?? "Known for", text: text, more: more, context: context) }
            }
        case let .linesForYou(lines):
            if context.isOwner, !lines.isEmpty {
                ProfileLinesForYouBlock(title: block.title ?? "Lines for you", lines: lines, context: context)
            }
        case let .cards(cards):
            if context.isOwner, !cards.isEmpty {
                ProfileCardsForYouBlock(title: block.title ?? "Cards left for you", cards: cards, context: context)
            }
        case let .inCommon(inCommon):
            let lines = ProfileTogetherLine.lines(
                from: inCommon,
                firstName: context.firstName,
                viewerId: context.viewerId,
                profileId: context.profileUserId
            )
            if !lines.isEmpty {
                ProfileTogetherSection(
                    firstName: context.firstName,
                    lines: lines,
                    onOpen: context.openTogether,
                    titleInCard: block.title ?? "You and \(context.firstName)"
                )
            }
        case let .doors(doors, leaveCard, signInNote):
            ProfileDoorsBlock(title: block.title, doors: doors, leaveCard: leaveCard, signInNote: signInNote, context: context)
        case let .shelf(objects):
            ProfileShelfBlock(title: block.title, objects: objects, onEdit: context.editShelf)
        case let .wall(wall):
            ProfileWallBlock(
                title: block.title ?? "On \(context.firstName)\u{2019}s wall",
                wall: wall,
                rings: context.rings,
                reads: context.reads,
                onOpen: context.openLink,
                onAdd: context.addPiece
            )
            // What hangs there is on the page's own lists too, at any size: past this one the paper outgrows its frames.
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            // Edge to edge, over the page's side inset.
            .padding(.horizontal, -Spacing.s4)
        case let .prompts(prompts):
            ProfilePromptsBlock(title: block.title ?? "Get to know \(context.firstName)", prompts: prompts)
        case .pinnedPosts:
            if !context.pinnedPosts.isEmpty {
                ProfilePinnedRow(posts: context.pinnedPosts, onEdit: context.edit.map { edit in { @MainActor in edit() } }) { id in
                    context.openPost(id)
                }
                .padding(.horizontal, -Spacing.s4)
            }
        case let .rows(rows):
            ProfileRowsBlock(rows: rows, context: context)
        case let .moreCloser(text, connects):
            ProfileMoreCloserBlock(
                title: block.title ?? "\(context.firstName) shows more to people closer",
                text: text,
                onConnect: connects ? context.askToConnect : nil
            )
        case let .canDo(subtitle, skills):
            ProfileCanDoBlock(title: block.title ?? "Can do", subtitle: subtitle, skills: skills)
        case let .pieces(pieces):
            ProfilePiecesBlock(title: block.title, block: pieces, context: context)
        case let .workRings(rings):
            ProfileWorkRingsBlock(title: block.title, rings: rings, context: context)
        case let .owns(lines):
            ProfileOwnsBlock(title: block.title ?? "Owns", lines: lines, context: context)
        case let .circle(circle):
            ProfileCircleCard(title: block.title, circle: circle) { context.openLink(.circle) }
        case let .recordChart(chart):
            ProfileRecordChartBlock(title: block.title, chart: chart, context: context)
        case let .notice(text, link):
            ProfileNoticeRow(text: text, onOpen: link.map { link in { context.openLink(link) } })
        }
    }

    /// Says and Known for draw their own card unless they share one.
    @ViewBuilder
    private func card(@ViewBuilder _ inner: () -> some View) -> some View {
        let content = inner()
        if inSharedCard {
            content
        } else {
            ProfileBlockCard { content }
        }
    }

    /// The Record tab's groups are titled in their lane's colour (board 12).
    private var laneColor: Color? {
        switch block.id {
        case "record_home": Theme.Color.home
        case "record_work": Theme.Color.business
        case "record_others": Theme.Color.personal
        default: nil
        }
    }
}

// MARK: - lines

struct ProfileLinesBlock: View {
    let title: String?
    var titleColor: Color?
    let lines: [ProfilePageLineDTO]
    let more: ProfilePageMoreDTO?
    let context: ProfileBlockContext

    var body: some View {
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let title {
                    HStack(alignment: .firstTextBaseline) {
                        ProfileBlockTitle(title: title, color: titleColor ?? Theme.Color.appTextSecondary)
                        Spacer(minLength: Spacing.s2)
                        ProfileMoreLink(more: more, context: context)
                    }
                }
                ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                    if line.who != nil {
                        ProfileWrittenLineView(line: line, position: index, context: context)
                    } else {
                        ProfileInkLineView(line: line.sourceLine(at: index), onOpen: opener(line))
                    }
                }
                if title == nil {
                    ProfileMoreLink(more: more, context: context)
                }
            }
        }
    }

    private func opener(_ line: ProfilePageLineDTO) -> ((String) -> Void)? {
        guard let link = line.link else { return nil }
        return { _ in context.openLink(link) }
    }
}

/// "All 6 lines" and the like: what it counts is only what this viewer can open.
struct ProfileMoreLink: View {
    let more: ProfilePageMoreDTO?
    let context: ProfileBlockContext

    var body: some View {
        if let more {
            if let link = more.link {
                Button { context.openLink(link) } label: {
                    Text(more.text)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
            } else {
                Text(more.text)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }
}

// MARK: - says

struct ProfileSaysBlock: View {
    let title: String
    let line: ProfilePageLineDTO

    var body: some View {
        let source = line.sourceLine(at: 0)
        VStack(alignment: .leading, spacing: 6) {
            ProfileBlockTitle(title: title)
            Text(line.text)
                .profileSaidFont(20)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Text(source.source)
                .scaledFont(ProfileSourceType.how)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(title). \(source.spoken)")
    }
}

// MARK: - known_for

/// A line someone else wrote (Known for, a review): the words, then who and how we know it. The words open what
/// they're tied to (a gig); the writer's row opens their page where the server names them.
struct ProfileWrittenLineView: View {
    let line: ProfilePageLineDTO
    let position: Int
    let context: ProfileBlockContext
    /// Known for on the first tab: the writer as the web's WhoRow draws them (face, "Signed · name · did · when").
    var knownFor: ProfileKnownForLineDTO?

    var body: some View {
        let source = line.sourceLine(at: position)
        VStack(alignment: .leading, spacing: 6) {
            words(source)
            if let knownFor {
                ProfileKnownForWho(line: knownFor, size: 22)
            } else {
                writer(source)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private func words(_ source: ProfileSourceLine) -> some View {
        let text = Text(line.text)
            .scaledFont(ProfileSourceType.body)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        if let link = line.link {
            Button { context.openLink(link) } label: { text.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.md)
                .accessibilityLabel(ProfileSourceLine.spokenJoin(line.text, source.ink.word))
                .accessibilityHint(link.isGig ? "Opens the job" : "")
        } else {
            text.accessibilityLabel(ProfileSourceLine.spokenJoin(line.text, source.ink.word))
        }
    }

    @ViewBuilder
    private func writer(_ source: ProfileSourceLine) -> some View {
        let row = HStack(spacing: Spacing.s2) {
            if let url = line.who?.portraitURL.flatMap(URL.init(string:)) {
                CachedAsyncImage(url: url) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFill()
                    } else {
                        Circle().fill(Theme.Color.appSurfaceSunken)
                    }
                }
                .frame(width: 22, height: 22)
                .clipShape(Circle())
                .accessibilityHidden(true)
            } else {
                ProfileInkGlyph(ink: source.ink)
            }
            Text(source.source)
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let who = line.who, let target = who.userId ?? who.username {
            Button { context.openLink(.profile(userId: who.userId, username: who.username)) } label: {
                row.frame(minHeight: 32).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityLabel(source.source)
            .accessibilityHint("Opens \(who.name ?? "their") profile")
            .accessibilityIdentifier("profileWriter_\(target)")
        } else {
            row.accessibilityElement(children: .ignore).accessibilityLabel(source.source)
        }
    }
}

extension ProfilePageLinkDTO {
    var isGig: Bool {
        if case .gig = self { return true }
        return false
    }
}

// MARK: - prompts

struct ProfilePromptsBlock: View {
    let title: String
    let prompts: [ProfilePromptLineDTO]

    /// Answers to questions this app knows; a key from a newer catalog is skipped.
    private var shown: [(question: String, prompt: ProfilePromptLineDTO)] {
        prompts.compactMap { prompt in
            ProfilePromptCatalog.text(for: prompt.key).map { ($0, prompt) }
        }
    }

    var body: some View {
        let shown = shown
        if !shown.isEmpty {
            let sameSource = Set(shown.map(\.prompt.line.how)).count == 1
            ProfileBlockCard {
                VStack(alignment: .leading, spacing: 14) {
                    ProfileBlockTitle(title: title)
                    ForEach(Array(shown.enumerated()), id: \.offset) { index, item in
                        let source = item.prompt.line.sourceLine(at: index)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.question)
                                .scaledFont(12)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                            Text(item.prompt.answer)
                                .profileSaidFont()
                                .foregroundStyle(Theme.Color.appText)
                                .fixedSize(horizontal: false, vertical: true)
                            if !sameSource {
                                Text(source.source)
                                    .scaledFont(ProfileSourceType.how)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                        }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("\(item.question): " + ProfileSourceLine.spokenJoin(item.prompt.answer, source.ink.word))
                    }
                    if sameSource, let first = shown.first {
                        Text(first.prompt.line.sourceLine(at: 0).source)
                            .scaledFont(ProfileSourceType.how)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
        }
    }
}
