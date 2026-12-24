//
//  CatalogImportSheet.swift
//  Pantopus
//
//  "Import your catalog in 60 seconds" (Wave D): four ways in, what each needs right under them, the reading, the one
//  review, and what is live once it is published. `CatalogImportModel` does the work.
//

import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

@MainActor
struct CatalogImportSheet: View {
    @State private var model: CatalogImportModel
    @State private var tills: PosConnectionsModel
    @State private var lane: CatalogImportLane = .website
    @State private var website = ""
    @State private var photos: [ReviewPhoto] = []
    @State private var picked: [PhotosPickerItem] = []
    @State private var isPicking = false
    @State private var isAddingPhotos = false
    /// Photos dropped in are on their way here, or being made ready: reading waits for them.
    @State private var isLoadingDrop = false
    @State private var isAddingDrop = false
    @State private var showsCamera = false
    @State private var picksFile: FileKind?
    @State private var asksToLeave = false
    /// The sheet's width, for the ways in beside what the chosen one needs.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.dismiss) private var dismiss
    @Environment(\.appSceneID) private var sceneID
    /// Closes the sheet; true when the catalog changed.
    private let onClose: @MainActor (Bool) -> Void
    private let onOpenLocations: (@MainActor () -> Void)?
    private let onOpenPayments: (@MainActor () -> Void)?
    /// Connecting or disconnecting a register is the person's to do.
    private let canManageTills: Bool

    private enum FileKind {
        case pdf, csv

        var types: [UTType] {
            self == .pdf ? [.pdf] : [.commaSeparatedText, .tabSeparatedText, .plainText]
        }
    }

    init(
        businessId: String,
        templates: CatalogTemplatesResponse?,
        startsAt lane: CatalogImportLane = .website,
        canManageTills: Bool = true,
        onOpenLocations: (@MainActor () -> Void)?,
        onOpenPayments: (@MainActor () -> Void)?,
        onClose: @escaping @MainActor (Bool) -> Void
    ) {
        _model = State(initialValue: CatalogImportModel(businessId: businessId, templates: templates))
        _tills = State(initialValue: PosConnectionsModel(businessId: businessId))
        _lane = State(initialValue: lane)
        self.canManageTills = canManageTills
        self.onOpenLocations = onOpenLocations
        self.onOpenPayments = onOpenPayments
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { toolbar }
        }
        .task { await model.loadTemplates() }
        .interactiveDismissDisabled(model.phase != .choosing)
        .dismissesKeyboardOnTapOutside()
        .photosPicker(
            isPresented: $isPicking,
            selection: $picked,
            maxSelectionCount: max(1, 6 - photos.count),
            selectionBehavior: .ordered,
            matching: .images
        )
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            Task { await add(items) }
        }
        .fullScreenCover(isPresented: $showsCamera) {
            SystemCameraPicker(isPresented: $showsCamera) { image in
                Task {
                    if let data = image.jpegData(compressionQuality: 0.95), let photo = await ReviewPhoto(picked: data) {
                        photos.append(photo)
                    }
                }
            }
            .ignoresSafeArea()
        }
        .fileImporter(
            isPresented: Binding(get: { picksFile != nil }, set: { if !$0 { picksFile = nil } }),
            allowedContentTypes: picksFile?.types ?? [.pdf]
        ) { result in
            if case let .success(url) = result { open(url) }
        }
        .accessibilityIdentifier("catalogImport")
        .closesOnEscape(leaveTitle, enabled: leavesByKey, perform: leave)
        // One key for every step, so held down it can't go on from one to the next.
        .sendsOnCommandReturn(goOnTitle, enabled: goesOnByKey, isSending: isWorking) { Task { await goOn() } }
        .acceptsDroppedPhotos(limit: 6 - photos.count, enabled: takesPhotos, isLoading: $isLoadingDrop) { dropped in
            lane = .photos
            isAddingDrop = true
            Task {
                await add(dropped.count) { dropped[$0].data }
                isAddingDrop = false
            }
        }
    }

    private var title: String {
        switch model.phase {
        case .choosing, .reading: "Import your catalog"
        case .reviewing, .publishing: "Review and publish"
        case .published: "You're live"
        }
    }

    private func close() {
        var changed = tills.changedCatalog
        if case .published = model.phase { changed = true }
        onClose(changed)
        dismiss()
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            switch model.phase {
            case .choosing:
                Button("Close", action: leave)
                    .accessibilityIdentifier("catalogImport.close")
            case .reading:
                Button("Stop", action: leave)
                    .accessibilityIdentifier("catalogImport.stop")
            case .reviewing:
                Button("Close", action: leave)
                    .accessibilityIdentifier("catalogImport.close")
                    .confirmationDialog("Leave without publishing?", isPresented: $asksToLeave, titleVisibility: .visible) {
                        Button("Leave", role: .destructive) { close() }
                        Button("Stay", role: .cancel) {}
                    } message: {
                        Text("What you changed here isn't kept.")
                    }
            case .publishing:
                EmptyView()
            case .published:
                Button("Done", action: leave)
                    .accessibilityIdentifier("catalogImport.done")
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .choosing: choosing
        case let .reading(message): CatalogImportReading(message: message)
        case .reviewing, .publishing: CatalogImportReview(model: model)
        case let .published(result):
            CatalogImportDone(result: result, onDone: close, onFix: fix)
        }
    }

    /// Hours and the address are on the Locations screen, payouts on Payments.
    private func fix(_ what: CatalogImportDone.Fix) {
        close()
        switch what {
        case .place: onOpenLocations?()
        case .payouts: onOpenPayments?()
        }
    }
}

// MARK: - Its keys

private extension CatalogImportSheet {
    /// What the bar's own button does.
    func leave() {
        switch model.phase {
        case .choosing, .published: close()
        case .reading: model.stopReading()
        case .reviewing: asksToLeave = true
        case .publishing: break
        }
    }

    var leaveTitle: String {
        switch model.phase {
        case .choosing, .reviewing, .publishing: "Close"
        case .reading: "Stop"
        case .published: "Done"
        }
    }

    /// Close drops a typed address and the photos without asking, so Esc is Close only while there are none.
    var leavesByKey: Bool {
        switch model.phase {
        case .choosing: website.isEmpty && tills.shop.isEmpty && photos.isEmpty && !isAddingPhotos && !isLoadingDrop
        case .publishing: false
        case .reading, .reviewing, .published: true
        }
    }

    var isWorking: Bool {
        switch model.phase {
        case .reading, .publishing: true
        case .choosing, .reviewing, .published: false
        }
    }

    var goOnTitle: String {
        model.phase == .choosing ? "Read" : "Publish"
    }

    /// The button of the way in that is open, then the review's Publish. Not while an item of the review is being typed in:
    /// there the key would read as "done with this one" and put the whole catalog on the page.
    var goesOnByKey: Bool {
        switch model.phase {
        case .choosing: lane == .website ? hasWebsite : lane == .photos && canReadPhotos
        case .reviewing: model.canPublish && !TextEditingState.shared.isEditing(in: sceneID)
        case .reading, .publishing, .published: false
        }
    }

    func goOn() async {
        Keyboard.close()
        if model.phase == .reviewing {
            await model.publish()
        } else if lane == .photos {
            model.read(.photos(photos.map(\.jpeg)))
        } else {
            model.read(website: website)
        }
    }

    var hasWebsite: Bool {
        !website.trimmingCharacters(in: .whitespaces).isEmpty
    }

    var canReadPhotos: Bool {
        !photos.isEmpty && !isLoadingDrop && !isAddingDrop
    }

    var takesPhotos: Bool {
        model.phase == .choosing && photos.count < 6 && !isAddingPhotos
    }
}

// MARK: - Choosing

private extension CatalogImportSheet {
    var choosing: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text("Pick what you already have. We read the items, prices and photos, you check them once, and they go live.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if let failure = model.failure {
                    StorefrontNotice(icon: .alertCircle, text: failure.text, tone: .error)
                        .accessibilityIdentifier("catalogImport.failure")
                    if !suggested(failure).isEmpty { suggestions(failure) }
                }
                // On a wide sheet the ways in stay on the left and what the chosen one needs is beside them; elsewhere it
                // is under them. It keeps its place either way, so a turn keeps what was typed or picked in it.
                WideColumns {
                    CatalogImportWays(lane: $lane)
                        .placeColumn(.leading, order: 0)
                    laneBody
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: isWide ? .infinity : 640)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .accessibilityIdentifier("catalogImport.lanes")
    }

    /// A sheet wide enough for two columns (the shared rule).
    private var isWide: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    private func suggested(_ failure: CatalogImportModel.Failure) -> [CatalogImportLane] {
        failure.lanes.filter { $0 != lane }
    }

    private func suggestions(_ failure: CatalogImportModel.Failure) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Try this instead")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            ForEach(suggested(failure).prefix(2), id: \.self) { other in
                GhostButton(title: Self.suggestion(other)) { withAnimation { lane = other } }
                    .accessibilityIdentifier("catalogImport.try.\(other.rawValue)")
            }
        }
    }

    private static func suggestion(_ lane: CatalogImportLane) -> String {
        switch lane {
        case .website: "Use your website"
        case .photos: "Snap a photo of your menu"
        case .till: "Connect Square or Shopify"
        case .spreadsheet: "Upload a spreadsheet"
        case .starter: "Start from a ready-made list"
        }
    }

    private var openPayments: (@MainActor () -> Void)? {
        guard let onOpenPayments else { return nil }
        return {
            close()
            onOpenPayments()
        }
    }

    @ViewBuilder private var laneBody: some View {
        switch lane {
        case .website: websiteLane
        case .photos: photosLane
        case .till: PosConnectionsPanel(model: tills, canManage: canManageTills, onOpenPayments: openPayments)
        case .spreadsheet, .starter: listsLane
        }
    }

    private var websiteLane: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            PantopusTextField(
                "Your website",
                text: $website,
                placeholder: "sunrisebakery.com",
                keyboardType: .URL,
                contentType: .URL,
                identifier: "catalogImport.website"
            )
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .onSubmit { model.read(website: website) }
            PantopusButton(title: "Read my website", kind: .business, isEnabled: hasWebsite) { await goOn() }
                .accessibilityIdentifier("catalogImport.website.read")
            Text("Only for a website that's yours. A page with your menu or prices works best.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var photosLane: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !photos.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s3) {
                        ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in thumbnail(photo, number: index + 1) }
                    }
                    .padding(.top, Spacing.s2)
                    .padding(.trailing, Spacing.s2)
                }
            }
            if photos.count < 6 {
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    GhostButton(title: photos.isEmpty ? "Take a photo" : "Take another photo") { showsCamera = true }
                        .accessibilityIdentifier("catalogImport.photos.camera")
                }
                GhostButton(title: "Choose photos", isLoading: isAddingPhotos) { isPicking = true }
                    .accessibilityIdentifier("catalogImport.photos.pick")
            }
            if photos.isEmpty {
                GhostButton(title: "Choose a PDF") { picksFile = .pdf }
                    .accessibilityIdentifier("catalogImport.photos.pdf")
            } else {
                PantopusButton(
                    title: photos.count == 1 ? "Read this photo" : "Read these \(photos.count) photos",
                    kind: .business,
                    isEnabled: canReadPhotos
                ) { await goOn() }
                    .accessibilityIdentifier("catalogImport.photos.read")
            }
            Text("Your photos are read once and never kept.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private func thumbnail(_ photo: ReviewPhoto, number: Int) -> some View {
        Image(uiImage: photo.image)
            .resizable()
            .scaledToFill()
            .frame(width: 84, height: 84)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityLabel("Photo \(number) of \(photos.count)")
            .overlay(alignment: .topTrailing) {
                Button { photos.removeAll { $0.id == photo.id } } label: {
                    Icon(.x, size: 13, strokeWidth: 2.6, color: Theme.Color.appSurface)
                        .frame(width: 24, height: 24)
                        .background(Theme.Color.appText, in: Circle())
                        .pointerLift(cornerRadius: Radii.pill)
                        .hitArea(horizontal: 10, vertical: 10)
                }
                .buttonStyle(.plain)
                .offset(x: 8, y: -8)
                .accessibilityLabel("Remove photo \(number)")
            }
    }

    private var listsLane: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            GhostButton(title: "Choose a spreadsheet (CSV)") { picksFile = .csv }
                .accessibilityIdentifier("catalogImport.csv")
            Text("Exports from Square, Shopify, Toast and Clover work as they are, and so does any sheet with a name and a price.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let templates = model.templates {
                if !templates.recommended.isEmpty {
                    CatalogImportStarters(title: "For your business", templates: templates.recommended) { model.read(template: $0) }
                }
                let rest = templates.all.filter { one in !templates.recommended.contains { $0.key == one.key } }
                if !rest.isEmpty {
                    let title = templates.recommended.isEmpty ? "Starter lists" : "Other trades"
                    CatalogImportStarters(title: title, templates: rest) { model.read(template: $0) }
                }
            }
        }
    }

    // MARK: - Files

    private func add(_ items: [PhotosPickerItem]) async {
        await add(items.count) { try? await items[$0].loadTransferable(type: Data.self) }
    }

    /// Picked or dropped, each photo is made ready the same way.
    private func add(_ count: Int, _ read: (Int) async -> Data?) async {
        isAddingPhotos = true
        defer { isAddingPhotos = false }
        var missing = 0
        for index in 0..<count where photos.count < 6 {
            if let data = await read(index), let photo = await ReviewPhoto(picked: data) {
                photos.append(photo)
            } else {
                missing += 1
            }
        }
        if missing >
            0 { model.fail(missing == 1 ? "One photo couldn't be added. Try another." : "\(missing) photos couldn't be added. Try others.")
        }
    }

    private func open(_ url: URL) {
        let isPDF = url.pathExtension.lowercased() == "pdf"
        let most = isPDF ? 10 : 5
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url), !data.isEmpty else {
            model.fail("That file couldn't be opened. Try another.")
            return
        }
        guard data.count <= most * 1024 * 1024 else {
            model.fail("That file is too big. It can be up to \(most) MB.")
            return
        }
        model.read(isPDF ? .pdf(data, name: url.lastPathComponent) : .csv(data, name: url.lastPathComponent))
    }
}
