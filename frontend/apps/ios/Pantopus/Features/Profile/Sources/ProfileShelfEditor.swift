//
//  ProfileShelfEditor.swift
//  Pantopus
//
//  The owner's shelf (CONTRACT P3.1, board 1's "On Maria's shelf"): up to five things, each a picture and a few
//  words, in the order they stand. Pictures go through today's upload (`file_type=profile_shelf`, a kind the public
//  portfolio grid never lists); the whole shelf is saved at once, so reordering is the order sent and removing is
//  leaving one out. Moving and removing are buttons, so VoiceOver does everything a finger does. Pushed, never
//  presented from a cover.
//

import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

@Observable
@MainActor
final class ProfileShelfEditorModel {
    struct Item: Identifiable, Equatable {
        let id: String
        /// The picture's file id once uploaded (a shelf object's id is its picture's file id).
        var fileId: String?
        var pictureURL: URL?
        /// The picked picture, shown while it uploads.
        var local: UIImage?
        var caption: String
        var uploading: Bool
        /// Uploaded in this sitting and not saved: deleted again if the shelf is left unsaved.
        var fresh: Bool
    }

    static let max = 5
    static let captionMax = 40

    private(set) var loading = true
    private(set) var loadFailed = false
    private(set) var saving = false
    var items: [Item] = []
    var problem: String?
    private var initial: [String] = []
    /// The editor was left without saving: a picture still adding is deleted when its upload ends.
    private var closed = false
    /// A save got no answer either way: it may have been kept, so leaving checks before it deletes (`discard`).
    private var saveUnsure = false

    var isDirty: Bool {
        signature != initial
    }

    private var signature: [String] {
        items.map { "\($0.fileId ?? $0.id)|\($0.caption.trimmingCharacters(in: .whitespaces))" }
    }

    var room: Int {
        Swift.max(0, Self.max - items.count)
    }

    func load() async {
        loading = true
        loadFailed = false
        defer { loading = false }
        do {
            let mine: ProfileMyShelfDTO = try await APIClient.shared.request(ProfilePageEndpoints.myShelf())
            items = mine.objects.prefix(Self.max).compactMap { object in
                guard let url = object.pictureURL.flatMap(URL.init(string:)) else { return nil }
                return Item(
                    id: object.id,
                    fileId: object.id,
                    pictureURL: url,
                    local: nil,
                    caption: object.caption,
                    uploading: false,
                    fresh: false
                )
            }
            initial = signature
        } catch {
            loadFailed = true
        }
    }

    /// Adds a picked picture and uploads it at once; it stays on the shelf only once saved.
    func add(data: Data, isPNG: Bool) async {
        guard !closed else { return }
        guard room > 0, let image = UIImage(data: data) else {
            if room > 0 { problem = "Couldn't read that picture. Try another one." }
            return
        }
        // A cut-out object keeps its clear background; anything else goes as a JPEG.
        let png = isPNG ? data : nil
        guard let body = png ?? image.jpegData(compressionQuality: 0.85) else { return }
        let key = UUID().uuidString
        items.append(Item(id: key, fileId: nil, pictureURL: nil, local: image, caption: "", uploading: true, fresh: true))
        problem = nil
        do {
            let answer = try await MultipartUploader.shared.uploadFile(
                MultipartFile(
                    fieldName: "file",
                    filename: "shelf-\(key.prefix(8)).\(png == nil ? "jpg" : "png")",
                    mimeType: png == nil ? "image/jpeg" : "image/png",
                    data: body
                ),
                formFields: ["file_type": "profile_shelf", "visibility": "public"]
            )
            guard !closed, let index = items.firstIndex(where: { $0.id == key }) else {
                // Taken off, or the editor left, while it uploaded: nothing else would ever delete the file.
                Self.drop([answer.file.id])
                return
            }
            items[index].fileId = answer.file.id
            items[index].pictureURL = URL(string: answer.file.url)
            items[index].uploading = false
            if problem == Self.waiting, !items.contains(where: \.uploading) { problem = nil }
        } catch {
            items.removeAll { $0.id == key }
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't add that picture. Try another one.")
        }
    }

    func move(_ id: String, by delta: Int) {
        guard let from = items.firstIndex(where: { $0.id == id }) else { return }
        let to = from + delta
        guard items.indices.contains(to) else { return }
        items.swapAt(from, to)
    }

    func remove(_ id: String) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        let item = items.remove(at: index)
        if item.fresh, let fileId = item.fileId { Self.drop([fileId]) }
    }

    /// Leaving unsaved: pictures uploaded here are deleted again (quietly; the file is unlisted anyway).
    func discard() {
        closed = true
        let fresh = items.filter(\.fresh).compactMap(\.fileId)
        guard saveUnsure else {
            Self.drop(fresh)
            return
        }
        // A save whose answer never came may have been kept all the same: the pictures the shelf now holds stay, or
        // the page would show empty frames. If the shelf can't be read either, nothing is deleted.
        Task {
            guard let mine: ProfileMyShelfDTO = try? await APIClient.shared.request(ProfilePageEndpoints.myShelf()) else { return }
            let kept = Set(mine.objects.map { $0.id.lowercased() })
            Self.drop(fresh.filter { !kept.contains($0.lowercased()) })
        }
    }

    /// Said when Save comes before the pictures are in, and taken back once they are.
    private static let waiting = "Wait for the pictures to finish adding."

    /// Saves the whole shelf; the id of the first thing left without words when there is one.
    func save() async -> (saved: Bool, missing: String?) {
        if items.contains(where: \.uploading) {
            problem = Self.waiting
            return (false, nil)
        }
        if let empty = items.first(where: { $0.caption.trimmingCharacters(in: .whitespaces).isEmpty }) {
            problem = "Write a few words under each picture."
            return (false, empty.id)
        }
        saving = true
        problem = nil
        defer { saving = false }
        let objects = items.compactMap { item in
            item.fileId.map { ProfileShelfBody.Object(fileId: $0, caption: item.caption.trimmingCharacters(in: .whitespaces)) }
        }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.saveShelf(objects), as: EmptyResponse.self)
            for index in items.indices {
                items[index].fresh = false
            }
            saveUnsure = false
            initial = signature
            ProfilePageChange.post()
            return (true, nil)
        } catch {
            // Only a refusal says nothing was saved; a lost connection or a server error can come after the save
            // was kept, and that stays in doubt until a save is answered.
            switch error {
            case APIError.clientError: break
            default: saveUnsure = true
            }
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't save your shelf. Try again.")
            return (false, nil)
        }
    }

    private static func drop(_ fileIds: [String]) {
        for id in fileIds {
            Task { _ = try? await APIClient.shared.request(ProfileTabsEndpoints.deleteFile(id: id), as: EmptyResponse.self) }
        }
    }
}

/// "Your shelf": the pictures with their words, moved and taken off with buttons, "Add a picture", Save shelf.
struct ProfileShelfEditor: View {
    let onFinished: () -> Void

    @State private var model = ProfileShelfEditorModel()
    @State private var picked: [PhotosPickerItem] = []
    @State private var picking = false
    @State private var confirmingDiscard = false
    /// Photos dropped in are still loading: Save waits for them, as for one still uploading.
    @State private var isAddingDrops = false
    @FocusState private var focusedCaption: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if model.loading {
                    ProfileCardColumns(items: [0, 1], id: \.self) { _ in Shimmer(height: 104, cornerRadius: 20) }
                } else if model.loadFailed {
                    VStack(spacing: Spacing.s3) {
                        Text("Couldn't open your shelf.").scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
                        GhostButton(title: "Try again") { await model.load() }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Spacing.s6)
                } else {
                    shelf
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) { bottomBar }
        // Half folded like a book, the shelf stands on both pages of the iPhone Duo; one column keeps to one page.
        .keepsToOnePage(while: typeSize.isAccessibilitySize || model.loadFailed)
        .profileColumn()
        .navigationTitle("Your shelf")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(action: close) {
                    Icon(.x, size: 20, strokeWidth: 2.25, color: Theme.Color.appText).frame(width: 44, height: 44)
                }
                .disabled(model.saving)
                .accessibilityLabel("Close")
            }
        }
        .closesOnEscape(enabled: !model.saving, perform: close)
        .addsDroppedPhotos(
            limit: model.room,
            enabled: !model.loading && !model.loadFailed && !model.saving,
            isAdding: $isAddingDrops,
            add: add
        )
        .alert("Leave without saving your shelf?", isPresented: $confirmingDiscard) {
            Button("Leave without saving", role: .destructive) {
                model.discard()
                onFinished()
            }
            Button("Keep changing", role: .cancel) {}
        }
        .photosPicker(isPresented: $picking, selection: $picked, maxSelectionCount: max(1, model.room), matching: .images)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            // One at a time, in the order picked.
            Task {
                for item in items.prefix(model.room) {
                    guard let data = try? await item.loadTransferable(type: Data.self) else {
                        model.problem = "Couldn't read that picture. Check Photos access and try again."
                        continue
                    }
                    let isPNG = item.supportedContentTypes.contains { $0.conforms(to: .png) }
                    await model.add(data: data, isPNG: isPNG)
                }
            }
        }
        .task { if model.loading { await model.load() } }
        .accessibilityIdentifier("profileShelfEditor")
    }

    /// What a shelf is, its things and "Add a picture": two across on a big screen, row by row in their order, the
    /// words first.
    @ViewBuilder private var shelf: some View {
        if WideLayout.mayBeBigScreen {
            WideColumns {
                intro
                    .placeColumn(.leading, order: 0)
                ForEach(Array(model.items.enumerated()), id: \.element.id) { index, item in
                    row(item, index: index)
                        .shelfPlace(index)
                }
                addButton
                    .shelfPlace(model.items.count)
            }
            // Both columns are read before what follows them.
            .accessibilityElement(children: .contain)
            .wideColumnsScreen()
        } else {
            intro
            ForEach(Array(model.items.enumerated()), id: \.element.id) { index, item in
                row(item, index: index)
            }
            addButton
        }
    }

    private var intro: some View {
        Text(
            "Up to five things, each a picture and a few words, in the order they stand. "
                + "Who sees your shelf is set in Share your profile."
        )
        .scaledFont(15)
        .foregroundStyle(Theme.Color.appTextSecondary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ item: ProfileShelfEditorModel.Item, index: Int) -> some View {
        let name = item.caption.trimmingCharacters(in: .whitespaces).isEmpty ? "Picture \(index + 1)" : item.caption
        return HStack(alignment: .top, spacing: Spacing.s3) {
            picture(item)
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Words under it").scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
                    Spacer(minLength: Spacing.s2)
                    Text("\(item.caption.count) of \(ProfileShelfEditorModel.captionMax)")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .accessibilityLabel("\(item.caption.count) of \(ProfileShelfEditorModel.captionMax) characters")
                }
                TextField("A ladder to borrow", text: Binding(
                    get: { model.items.first { $0.id == item.id }?.caption ?? "" },
                    set: { value in
                        if let at = model.items.firstIndex(where: { $0.id == item.id }) {
                            model.items[at].caption = String(value.prefix(ProfileShelfEditorModel.captionMax))
                        }
                    }
                ))
                .scaledFont(17)
                .focused($focusedCaption, equals: item.id)
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                .accessibilityLabel("Words under \(name)")
                .accessibilityIdentifier("profileShelfCaption_\(index)")
                HStack(spacing: Spacing.s1) {
                    ProfileMoveButtons(
                        name: name,
                        canMoveBack: index > 0 && !model.saving,
                        canMoveOn: index < model.items.count - 1 && !model.saving
                    ) { model.move(item.id, by: $0) }
                    Spacer(minLength: 0)
                    iconButton(.x, label: "Take \(name) off your shelf", disabled: model.saving) {
                        model.remove(item.id)
                    }
                    .accessibilityIdentifier("profileShelfRemove_\(index)")
                }
                .padding(.leading, -Spacing.s2)
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
    }

    private func picture(_ item: ProfileShelfEditorModel.Item) -> some View {
        ZStack(alignment: .bottom) {
            RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.Color.appSurfaceSunken)
            if let local = item.local {
                Image(uiImage: local).resizable().scaledToFit().opacity(item.uploading ? 0.6 : 1)
            } else if let url = item.pictureURL {
                CachedAsyncImage(url: url) { phase in
                    if let image = phase.image { image.resizable().scaledToFit() } else { Color.clear }
                }
            }
            if item.uploading {
                Text("Adding…")
                    .scaledFont(11, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 2)
                    .background(Theme.Color.appText.opacity(0.6))
            }
        }
        .frame(width: 80, height: 80)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityHidden(true)
    }

    private func iconButton(_ icon: PantopusIcon, label: String, disabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 20, color: Theme.Color.appTextSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerHighlight(cornerRadius: Radii.pill)
        .disabled(disabled)
        .opacity(disabled ? 0.4 : 1)
        .accessibilityLabel(label)
    }

    @ViewBuilder private var addButton: some View {
        if model.room > 0 {
            Button { picking = true } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.imagePlus, size: 20, color: Theme.Color.appText)
                    Text("Add a picture").scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
                    Text("\(model.items.count) of \(ProfileShelfEditorModel.max)").scaledFont(15).foregroundStyle(Theme.Color.appTextMuted)
                }
                .frame(maxWidth: .infinity, minHeight: 52)
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                )
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: 16)
            .disabled(model.saving)
            .accessibilityIdentifier("profileShelfAdd")
        } else {
            Text("Your shelf holds five things. Take one off to add another.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var bottomBar: some View {
        VStack(spacing: Spacing.s2) {
            if let problem = model.problem {
                Text(problem).scaledFont(14).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
            }
            PrimaryButton(
                title: model.saving ? "Saving…" : "Save shelf",
                isLoading: model.saving,
                isEnabled: !model.loading && !model.loadFailed
            ) {
                await save()
            }
            .sendsOnCommandReturn("Save shelf", enabled: !model.loading && !model.loadFailed, isSending: model.saving) {
                Task { await save() }
            }
            .accessibilityIdentifier("profileShelfSave")
        }
        .padBottomActionWidth()
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appBg)
    }

    /// Photos dropped here from another app or window, one at a time in the order they were dragged.
    private func add(_ dropped: [PulseComposePhoto], someFailed: Bool) {
        Task {
            for photo in dropped {
                await model.add(data: photo.data, isPNG: photo.mimeType == "image/png")
            }
            if someFailed, model.problem == nil { model.problem = "Couldn't read some pictures. Try them again." }
        }
    }

    private func save() async {
        guard !isAddingDrops else {
            model.problem = "Wait for the pictures to finish adding."
            return
        }
        focusedCaption = nil
        let result = await model.save()
        if result.saved {
            onFinished()
        } else if let missing = result.missing {
            focusedCaption = missing
        }
    }

    private func close() {
        // Only this page says when it couldn't be saved.
        guard !model.saving else { return }
        if model.isDirty {
            confirmingDiscard = true
        } else {
            model.discard()
            onFinished()
        }
    }
}

private extension View {
    /// The thing's place beside or under the words on what a shelf is, which take the first one.
    func shelfPlace(_ index: Int) -> some View {
        padding(.top, Spacing.s3)
            .placeColumn(index.isMultiple(of: 2) ? .trailing : .leading, order: index + 1, trimsTop: index == 0 ? Spacing.s3 : Spacing.s0)
    }
}
