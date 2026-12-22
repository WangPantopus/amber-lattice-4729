//
//  ProfileDoors.swift
//  Pantopus
//
//  Doors (CONTRACT P3.3, board 1). "Doors Maria keeps open": up to five ways in, each opening what exists today (a
//  message to the person that starts with the door's sentence, unsent; Send a card opens today's card flow), with
//  "Leave your card" under them for a signed-in visitor. The person chooses their doors in a pushed editor.
//

import SwiftUI

/// "November 24" (or "November 24, 2025" in another year) from a `YYYY-MM-DD` day.
enum ProfileDayText {
    static func text(_ day: String?) -> String? {
        guard let day, day.count >= 10 else { return nil }
        let parts = day.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles") ?? .current
        guard let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) else { return nil }
        let thisYear = calendar.component(.year, from: Date()) == parts[0]
        let format = DateFormatter()
        format.calendar = calendar
        format.timeZone = calendar.timeZone
        format.locale = Locale(identifier: "en_US")
        format.dateFormat = thisYear ? "MMMM d" : "MMMM d, yyyy"
        return format.string(from: date)
    }
}

// MARK: - Doors on the page

struct ProfileDoorsBlock: View {
    let title: String?
    let doors: [ProfileDoorDTO]
    let leaveCard: ProfileLeaveCardDTO?
    let signInNote: String?
    let context: ProfileBlockContext

    private var isOwner: Bool {
        context.editDoors != nil
    }

    var body: some View {
        if !doors.isEmpty || leaveCard != nil || signInNote != nil || isOwner {
            ProfileBlockCard(padded: false) {
                header
                if doors.isEmpty, isOwner {
                    Text("Up to five ways people can reach you: hire you, ask you, borrow, invite you, or send you a card.")
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.bottom, Spacing.s3)
                    if let edit = context.editDoors {
                        GhostButton(title: "Choose your doors") { edit() }
                            .padding(.horizontal, Spacing.s4)
                            .padding(.bottom, Spacing.s4)
                            .accessibilityIdentifier("profileDoorsChoose")
                    }
                }
                ForEach(Array(doors.enumerated()), id: \.offset) { index, door in
                    if index > 0 { ProfileRowDivider() }
                    ProfileTileRow(
                        tile: Self.tile(door.key),
                        title: door.text,
                        detail: door.note,
                        // The owner's own rows only show what their doors say; "Change" is in the title row.
                        action: isOwner ? nil : door.link.map { link in { context.openLink(link) } }
                    )
                    .accessibilityIdentifier("profileDoor_\(door.key)")
                }
                foot
            }
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            ProfileBlockTitle(title: title ?? "Doors \(context.firstName) keeps open")
            Spacer(minLength: Spacing.s2)
            if isOwner, !doors.isEmpty, let edit = context.editDoors {
                Button(action: edit) {
                    Text("Change")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
                .accessibilityLabel("Change your doors")
                .accessibilityIdentifier("profileDoorsChange")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, isOwner && !doors.isEmpty ? 2 : 14)
        .padding(.bottom, isOwner && !doors.isEmpty ? 0 : 2)
    }

    /// "Leave your card" (or the day the visitor left one), and the note for a visitor who isn't signed in.
    @ViewBuilder private var foot: some View {
        if leaveCard != nil || signInNote != nil {
            if !doors.isEmpty { ProfileRowDivider(inset: 0) }
            VStack(spacing: Spacing.s2) {
                if let leaveCard {
                    if let day = ProfileDayText.text(leaveCard.leftAt) {
                        Text("You left a card on \(day)")
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .accessibilityIdentifier("profileCardLeft")
                    } else {
                        GhostButton(title: leaveCard.text, isEnabled: context.leaveCard != nil) { context.leaveCard?() }
                            .accessibilityIdentifier("profileLeaveCard")
                        if let note = leaveCard.note {
                            Text(note)
                                .scaledFont(12)
                                .foregroundStyle(Theme.Color.appTextMuted)
                                .multilineTextAlignment(.center)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                if let signInNote {
                    Text(signInNote)
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
        }
    }

    static func tile(_ key: String) -> ProfileTile {
        switch key {
        case "hire", "see_work": ProfileTile(icon: .hammer, tint: .work)
        case "ask": ProfileTile(icon: .messageCircle, tint: .me)
        case "borrow": ProfileTile(icon: .arrowRightLeft, tint: .home)
        case "invite": ProfileTile(icon: .calendar, tint: .me)
        case "send_card": ProfileTile(icon: .mail, tint: .plain)
        default: ProfileTile(icon: .doorOpen, tint: .plain)
        }
    }
}

// MARK: - The person's own doors (pushed)

@Observable
@MainActor
final class ProfileDoorsEditorModel {
    struct Kind: Identifiable {
        let key: String
        let placeholder: String
        let hasEnd: Bool

        var id: String {
            key
        }

        func start(_ firstName: String) -> String {
            switch key {
            case "hire": "Hire \(firstName) for"
            case "ask": "Ask about"
            case "borrow": "Borrow"
            case "invite": "Invite to"
            default: "Send a card"
            }
        }
    }

    struct Row: Equatable {
        let key: String
        var end: String
        var openTo: String
    }

    /// The fixed set (P3.3), in the order the boards list them.
    static let kinds: [Kind] = [
        Kind(key: "hire", placeholder: "carpentry and repairs", hasEnd: true),
        Kind(key: "ask", placeholder: "old windows and porches", hasEnd: true),
        Kind(key: "borrow", placeholder: "the 24-foot ladder", hasEnd: true),
        Kind(key: "invite", placeholder: "potlucks and work parties", hasEnd: true),
        Kind(key: "send_card", placeholder: "", hasEnd: false)
    ]
    static let endMax = 60
    static let doorsMax = 5

    let firstName: String
    private(set) var loading = true
    private(set) var loadFailed = false
    private(set) var saving = false
    var rows: [Row] = []
    var problem: String?
    private var initial: [Row] = []

    init(firstName: String) {
        self.firstName = firstName
    }

    var isDirty: Bool {
        rows != initial
    }

    func load() async {
        loading = true
        loadFailed = false
        defer { loading = false }
        do {
            let mine: ProfileMyDoorsDTO = try await APIClient.shared.request(ProfilePageEndpoints.myDoors())
            let known = Set(Self.kinds.map(\.key))
            rows = mine.doors.filter { known.contains($0.key) }.map { Row(key: $0.key, end: $0.end ?? "", openTo: $0.openTo) }
            initial = rows
        } catch {
            loadFailed = true
        }
    }

    func kind(_ key: String) -> Kind? {
        Self.kinds.first { $0.key == key }
    }

    /// The chosen doors first, in the order they stand; the rest after, to add.
    var ordered: [Kind] {
        rows.compactMap { kind($0.key) } + Self.kinds.filter { kind in !rows.contains { $0.key == kind.key } }
    }

    func index(_ key: String) -> Int? {
        rows.firstIndex { $0.key == key }
    }

    func set(_ key: String, on: Bool) {
        if on {
            guard rows.count < Self.doorsMax, index(key) == nil else { return }
            rows.append(Row(key: key, end: "", openTo: "anyone"))
        } else {
            rows.removeAll { $0.key == key }
        }
    }

    func move(_ key: String, by delta: Int) {
        guard let from = index(key) else { return }
        let to = from + delta
        guard rows.indices.contains(to) else { return }
        rows.swapAt(from, to)
    }

    /// The sentence as visitors will read it.
    func sentence(_ kind: Kind) -> String {
        let end = index(kind.key).map { rows[$0].end.trimmingCharacters(in: .whitespaces) } ?? ""
        if kind.hasEnd, !end.isEmpty { return "\(kind.start(firstName)) \(end)" }
        return kind.hasEnd ? "\(kind.start(firstName)) …" : kind.start(firstName)
    }

    /// Saves the whole list; the key of the first door left unfinished when there is one.
    func save() async -> (saved: Bool, unfinished: String?) {
        if let missing = rows.first(where: { (kind($0.key)?.hasEnd ?? false) && $0.end.trimmingCharacters(in: .whitespaces).isEmpty }) {
            problem = "Finish each sentence you chose."
            return (false, missing.key)
        }
        saving = true
        problem = nil
        defer { saving = false }
        let body = rows.map { row in
            ProfileDoorSettingDTO(
                key: row.key,
                end: (kind(row.key)?.hasEnd ?? false) ? row.end.trimmingCharacters(in: .whitespaces) : nil,
                openTo: row.openTo
            )
        }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.saveDoors(body), as: EmptyResponse.self)
            initial = rows
            ProfilePageChange.post()
            return (true, nil)
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't save your doors. Try again.")
            return (false, nil)
        }
    }
}

/// "Your doors": up to five from the fixed set, each finished in the person's words and open to everyone on
/// Pantopus or to connections only, in the order they stand. Pushed, never presented from a cover.
struct ProfileDoorsEditor: View {
    let onFinished: () -> Void

    @State private var model: ProfileDoorsEditorModel
    @State private var confirmingDiscard = false
    @FocusState private var focusedEnd: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    init(firstName: String, onFinished: @escaping () -> Void) {
        _model = State(initialValue: ProfileDoorsEditorModel(firstName: firstName))
        self.onFinished = onFinished
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if model.loading {
                    ProfileCardColumns(items: [0, 1, 2], id: \.self) { _ in Shimmer(height: 64, cornerRadius: 20) }
                } else if model.loadFailed {
                    VStack(spacing: Spacing.s3) {
                        Text("Couldn't open your doors.").scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
                        GhostButton(title: "Try again") { await model.load() }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Spacing.s6)
                } else {
                    doors
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) { bottomBar }
        // Half folded like a book, the doors stand on both pages of the iPhone Duo; one column keeps to one page.
        .keepsToOnePage(while: typeSize.isAccessibilitySize || model.loadFailed)
        .profileColumn()
        .navigationTitle("Your doors")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(action: close) {
                    Icon(.x, size: 20, strokeWidth: 2.25, color: Theme.Color.appText).frame(width: 44, height: 44)
                }
                .accessibilityLabel("Close")
            }
        }
        .closesOnEscape(perform: close)
        .alert("Leave without saving your doors?", isPresented: $confirmingDiscard) {
            Button("Leave without saving", role: .destructive) { onFinished() }
            Button("Keep changing", role: .cancel) {}
        }
        .task { if model.loading { await model.load() } }
        .accessibilityIdentifier("profileDoorsEditor")
    }

    /// What doors are and each door's card: two across on a big screen, row by row in their order, the words first.
    @ViewBuilder private var doors: some View {
        if WideLayout.mayBeBigScreen {
            WideColumns {
                intro
                    .placeColumn(.leading, order: 0)
                ForEach(Array(model.ordered.enumerated()), id: \.element.id) { index, kind in
                    doorCard(kind)
                        .padding(.top, Spacing.s3)
                        .placeColumn(
                            index.isMultiple(of: 2) ? .trailing : .leading,
                            order: index + 1,
                            trimsTop: index == 0 ? Spacing.s3 : Spacing.s0
                        )
                }
            }
            .accessibilityElement(children: .contain)
            .wideColumnsScreen()
        } else {
            intro
            ForEach(model.ordered) { doorCard($0) }
        }
    }

    private var intro: some View {
        Text(
            "Up to five ways people can reach you, each finished in your words. A door opens a message to you "
                + "that starts with its sentence; Send a card opens the card flow. Who sees your doors is set in "
                + "Share your profile."
        )
        .scaledFont(15)
        .foregroundStyle(Theme.Color.appTextSecondary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var bottomBar: some View {
        VStack(spacing: Spacing.s2) {
            if let problem = model.problem {
                Text(problem).scaledFont(14).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
            }
            PrimaryButton(
                title: model.saving ? "Saving…" : "Save doors",
                isLoading: model.saving,
                isEnabled: !model.loading && !model.loadFailed
            ) {
                await save()
            }
            .sendsOnCommandReturn("Save doors", enabled: !model.loading && !model.loadFailed && !model.saving) { Task { await save() } }
            .accessibilityIdentifier("profileDoorsSave")
        }
        .padBottomActionWidth()
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appBg)
    }

    private func save() async {
        focusedEnd = nil
        let result = await model.save()
        if result.saved {
            onFinished()
        } else if let key = result.unfinished {
            focusedEnd = key
        }
    }

    private func close() {
        if model.isDirty { confirmingDiscard = true } else { onFinished() }
    }

    private func doorCard(_ kind: ProfileDoorsEditorModel.Kind) -> some View {
        let at = model.index(kind.key)
        let on = at != nil
        let full = model.rows.count >= ProfileDoorsEditorModel.doorsMax
        return ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Toggle(isOn: Binding(get: { on }, set: { model.set(kind.key, on: $0) })) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(model.sentence(kind))
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if let at {
                            Text("\(at + 1) of \(model.rows.count)").scaledFont(12).foregroundStyle(Theme.Color.appTextMuted)
                        }
                    }
                }
                .tint(Theme.Color.primarySolid)
                .disabled(!on && full)
                .frame(minHeight: 44)
                .accessibilityIdentifier("profileDoorsToggle_\(kind.key)")
                if let at {
                    if kind.hasEnd { endField(kind, at: at) }
                    openTo(kind, at: at)
                    if model.rows.count > 1 {
                        ProfileMoveButtons(
                            name: "\u{201C}\(model.sentence(kind))\u{201D}",
                            canMoveBack: at > 0,
                            canMoveOn: at < model.rows.count - 1,
                            oneColumnWords: (back: "up", on: "down")
                        ) { model.move(kind.key, by: $0) }
                            .padding(.leading, -Spacing.s2)
                    }
                }
            }
        }
    }

    private func endField(_ kind: ProfileDoorsEditorModel.Kind, at: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(kind.start(model.firstName)) …").scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                Spacer(minLength: Spacing.s2)
                Text("\(model.rows[at].end.count) of \(ProfileDoorsEditorModel.endMax)")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityLabel("\(model.rows[at].end.count) of \(ProfileDoorsEditorModel.endMax) characters")
            }
            TextField(kind.placeholder, text: Binding(
                get: { model.index(kind.key).map { model.rows[$0].end } ?? "" },
                set: { value in
                    if let index = model.index(kind.key) {
                        model.rows[index].end = String(value.prefix(ProfileDoorsEditorModel.endMax))
                    }
                }
            ))
            .scaledFont(17)
            .focused($focusedEnd, equals: kind.key)
            .textInputAutocapitalization(.never)
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
            .accessibilityLabel("\(kind.start(model.firstName)) …")
            .accessibilityIdentifier("profileDoorsEnd_\(kind.key)")
        }
    }

    private func openTo(_ kind: ProfileDoorsEditorModel.Kind, at _: Int) -> some View {
        Picker("Who can use \u{201C}\(model.sentence(kind))\u{201D}", selection: Binding(
            get: { model.index(kind.key).map { model.rows[$0].openTo } ?? "anyone" },
            set: { value in if let index = model.index(kind.key) { model.rows[index].openTo = value } }
        )) {
            Text("Everyone on Pantopus").tag("anyone")
            Text("Connections only").tag("connections")
        }
        .pickerStyle(.segmented)
        .frame(minHeight: 44)
        .accessibilityIdentifier("profileDoorsOpenTo_\(kind.key)")
    }
}
