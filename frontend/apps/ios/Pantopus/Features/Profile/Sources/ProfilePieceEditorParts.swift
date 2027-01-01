//
//  ProfilePieceEditorParts.swift
//  Pantopus
//
//  The parts of the piece editor (boards 10 and 11): the job or plan it starts from, When and Where, the attachments
//  as they upload, a link's card with "Prove it's yours", and "How this piece will show".
//

import SwiftUI

// MARK: - The box around a field

extension View {
    /// The editor's field box: a tap anywhere in it types in the field (KeyboardDismissal.swift).
    func profileEditorBox() -> some View {
        padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 48)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

// MARK: - Started from a job or plan

/// Board 10's top: Pantopus has seen this job (or plan), so a piece started from it shows as Seen.
struct ProfileOfferBanner: View {
    let offer: ProfilePieceOfferDTO

    private var isPlan: Bool {
        offer.kind == "plan"
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            ProfileInkGlyph(ink: .seen)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                (Text(isPlan ? "Pantopus has seen this plan. " : "Pantopus has seen this job. ").bold()
                    + Text(offer.text + " A piece started from it shows as Seen."))
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                // A job's title is its poster's words: shown here to the owner, never put on the piece.
                if !isPlan, !offer.title.isEmpty {
                    Text("The job: \(offer.title)")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 6) {
                    Icon(.check, size: 14, strokeWidth: 2.5, color: Theme.Color.appSurface)
                    Text(isPlan ? "Started from this plan" : "Started from this job")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appSurface)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(Theme.Color.primary600, in: Capsule())
                .environment(\.colorScheme, .light)
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.infoBg, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.Color.info.opacity(0.25), lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}

// MARK: - When and Where

struct ProfileWhenWhere: View {
    @Bindable var model: ProfilePieceEditorModel

    /// The phone's own calendar and language: a calendar made without a locale names months "M01".
    private static let monthNames = Calendar.current.standaloneMonthSymbols

    private var years: [Int] {
        let now = Calendar.current.component(.year, from: Date())
        return Array((now - 60)...now).reversed()
    }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: Spacing.s3) { when
                where_
            }
            VStack(alignment: .leading, spacing: Spacing.s4) { when
                where_
            }
        }
    }

    /// "August 2026": one field, as board 10 draws it; a menu picks the month and the year.
    private var whenText: String {
        guard let month = model.month, let year = model.year else { return "Month and year" }
        return "\(Self.monthNames[month - 1]) \(String(year))"
    }

    private var when: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("When").scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
            Menu {
                Picker("Month", selection: $model.month) {
                    ForEach(1...12, id: \.self) { month in
                        Text(Self.monthNames[month - 1]).tag(Int?.some(month))
                    }
                }
                .pickerStyle(.menu)
                Picker("Year", selection: $model.year) {
                    ForEach(years, id: \.self) { year in
                        Text(verbatim: String(year)).tag(Int?.some(year))
                    }
                }
                .pickerStyle(.menu)
                if model.month != nil || model.year != nil {
                    Button("No month", role: .destructive) {
                        model.month = nil
                        model.year = nil
                    }
                }
            } label: {
                HStack {
                    Text(whenText)
                        .scaledFont(16)
                        .foregroundStyle(model.month == nil ? Theme.Color.appTextMuted : Theme.Color.appText)
                    Spacer(minLength: Spacing.s2)
                    Icon(.chevronDown, size: 16, color: Theme.Color.appTextSecondary)
                }
                .profileEditorBox()
                .pointerCardHover(cornerRadius: 12)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("When, \(whenText)")
            .onChange(of: model.month) { _, month in
                // Picking a month first fills this year, so the field always reads as a month and a year.
                if month != nil, model.year == nil { model.year = Calendar.current.component(.year, from: Date()) }
                model.refreshPreview()
            }
            .onChange(of: model.year) { _, year in
                if year != nil, model.month == nil { model.month = 1 }
                model.refreshPreview()
            }
        }
    }

    private var where_: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Where").scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
            TextField("Camas, WA", text: $model.place)
                .textContentType(.addressCityAndState)
                .submitLabel(.done)
                .profileEditorBox()
            if model.placeHasNumber {
                Text("City and state only: no numbers, never the address")
                    .scaledFont(12, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
            } else {
                Text("City only, never the address")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }
}

// MARK: - Attachments

/// What the piece holds, as it uploads: each with a way to take it off.
struct ProfileEditorAttachments: View {
    let model: ProfilePieceEditorModel

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(model.attachments) { item in
                    tile(item)
                }
            }
        }
        ForEach(model.attachments.filter { if case .failed = $0.state { true } else { false } }) { item in
            if case let .failed(message) = item.state {
                Text(message).scaledFont(13).foregroundStyle(Theme.Color.error)
            }
        }
    }

    private func tile(_ item: ProfilePieceEditorModel.Attachment) -> some View {
        ZStack(alignment: .topTrailing) {
            ZStack {
                switch item.kind {
                case "photo":
                    if let picked = item.picked {
                        Image(uiImage: picked).resizable().scaledToFill()
                    } else {
                        ProfilePiecePicture(url: item.thumbnailURL ?? item.url)
                    }
                case "video":
                    ProfileVideoBackdrop(url: item.thumbnailURL)
                    ProfilePlayMark(size: 24)
                default:
                    Theme.Color.appSurfaceSunken
                    Icon(.fileText, size: 22, color: Theme.Color.appTextSecondary)
                }
                if item.state == .uploading {
                    Theme.Color.appSurface.opacity(0.6)
                    ProgressView()
                }
            }
            .frame(width: 64, height: 64)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            Button { model.remove(item) } label: {
                Icon(.x, size: 12, strokeWidth: 2.5, color: Theme.Color.appSurface)
                    .frame(width: 22, height: 22)
                    .background(Theme.Color.appText, in: Circle())
                    .pointerLift(cornerRadius: Radii.pill)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .offset(x: 12, y: -12)
            .accessibilityLabel("Take off this \(item.kind)")
        }
        .padding(.top, 10)
        .padding(.trailing, 10)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(item.state == .uploading ? "\(item.kind.capitalized), uploading" : item.kind.capitalized)
    }
}

// MARK: - A link's card in the editor (board 10, board 11)

struct ProfileEditorLinkCard: View {
    let link: ProfilePieceEditorModel.Link
    let onProve: () -> Void
    let onRemove: () -> Void

    /// The server's card, or one made from the preview's words until the piece is saved.
    private var card: ProfilePieceReadDTO.LinkCard? {
        link.card
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let card {
                ProfileLinkCardView(card: card)
            } else {
                pending
            }
            HStack(spacing: Spacing.s2) {
                if (card?.ink ?? "said") != "seen", card?.provable ?? true {
                    Button("Prove it's yours", action: onProve)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .background(Theme.Color.appSurfaceSunken, in: Capsule())
                        .pointerLift(cornerRadius: Radii.pill)
                }
                Spacer(minLength: 0)
                Button("Take off", role: .destructive, action: onRemove)
                    .scaledFont(14)
                    .frame(minHeight: 44)
                    .pointerHighlightsWords()
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    /// Before the save: the page's words as the preview read them, Said until proven.
    private var pending: some View {
        let host = URL(string: link.url)?.host?.replacingOccurrences(of: "www.", with: "") ?? link.url
        return VStack(alignment: .leading, spacing: 3) {
            Text("LINK · \(host.uppercased())")
                .scaledFont(11, weight: .semibold)
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(1)
            Text(link.preview?.title ?? host)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let words = link.preview?.description {
                Text(words).scaledFont(13).foregroundStyle(Theme.Color.appTextStrong).lineLimit(3)
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                ProfileInkGlyph(ink: .said, size: 9)
                Text("Said, until you prove the page is yours")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

// MARK: - How this piece will show

struct ProfileHowItWillShow: View {
    let lines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ProfileBlockTitle(title: "How this piece will show")
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    // An ink line repeats its word with the mark; any other line ("Shows to anyone…") gets none.
                    if let ink = Self.ink(of: line) {
                        ProfileInkGlyph(ink: ink)
                    } else {
                        Icon(.eye, size: 12, color: Theme.Color.appTextSecondary).frame(minWidth: 10)
                    }
                    Text(line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    /// The server's lines start with their ink ("Seen: …", "Signed by …", "Said: …"); the mark repeats the word.
    static func ink(of line: String) -> ProfileInk? {
        if line.hasPrefix("Seen") { return .seen }
        if line.hasPrefix("Signed") { return .signed }
        if line.hasPrefix("Said") { return .said }
        return nil
    }
}

// MARK: - The owner's top of Work

/// Your own Work: the jobs and plans Pantopus saw that aren't a piece yet, one tap to start one, and "Add a piece"
/// (SPEC 2A). The only thing on Work while it is empty.
struct ProfileOwnerWorkCard: View {
    let mine: ProfileMyPiecesDTO
    let onStart: (ProfilePieceEditorStart) -> Void

    var body: some View {
        ProfileBlockCard(padded: false) {
            ProfileBlockTitle(title: "Your work")
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 14)
                .padding(.bottom, Spacing.s1)
            ForEach(mine.offered) { offer in
                ProfileTileRow(
                    tile: ProfileTile(icon: offer.kind == "plan" ? .calendar : .briefcase, tint: .work),
                    title: offer.text,
                    detail: "Make it a piece: it shows as Seen"
                ) { onStart(.offer(offer)) }
                    .accessibilityIdentifier("profileOffer_\(offer.id)")
                ProfileRowDivider()
            }
            ProfileTileRow(
                tile: ProfileTile(icon: .plus, tint: .work),
                title: "Add a piece",
                detail: "Something you did, built or own, with photos, video, documents and links"
            ) { onStart(.new) }
                .accessibilityIdentifier("profileAddPiece")
        }
    }
}

extension ProfilePieceEditor {
    /// Asked at "Remove piece".
    func removeDialog(_ view: some View, at place: DialogPlace) -> some View {
        view.confirmationDialog("Remove this piece?", isPresented: place.isPresented($confirmingRemove), titleVisibility: .visible) {
            Button("Remove piece", role: .destructive) {
                Task { if await model.remove() { onFinished(.removed) } }
            }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("It goes from your Work, and the files only it holds go with it.")
        }
    }
}

extension View {
    /// Asked before a piece's changes are dropped: from the screen on a phone. On a big screen, where a dialog is a
    /// bubble at the page's middle without its "Keep changing", an alert.
    func leaveQuestion(isPresented: Binding<Bool>, leave: @escaping @MainActor () -> Void) -> some View {
        confirmationDialog(
            "Leave without saving?",
            isPresented: asked(isPresented, onBigScreen: false),
            titleVisibility: .visible
        ) { leaveAnswers(leave) }
            .alert("Leave without saving?", isPresented: asked(isPresented, onBigScreen: true)) {
                leaveAnswers(leave)
            }
    }
}

/// `isAsked`, answered only on a big screen, or only elsewhere: a Duo that folds moves the question over.
@MainActor
private func asked(_ isAsked: Binding<Bool>, onBigScreen: Bool) -> Binding<Bool> {
    Binding(
        get: { isAsked.wrappedValue && WideLayout.isBigScreen == onBigScreen },
        set: { shown in if !shown, WideLayout.isBigScreen == onBigScreen { isAsked.wrappedValue = false } }
    )
}

@MainActor @ViewBuilder
private func leaveAnswers(_ leave: @escaping @MainActor () -> Void) -> some View {
    Button("Leave without saving", role: .destructive, action: leave)
    Button("Keep changing", role: .cancel) {}
}
