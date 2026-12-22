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
    @State private var showsCamera = false
    @State private var picksFile: FileKind?
    @State private var asksToLeave = false
    /// The sheet's width, for the ways in beside what the chosen one needs.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.dismiss) private var dismiss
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
                Button("Close") { close() }
                    .accessibilityIdentifier("catalogImport.close")
            case .reading:
                Button("Stop") { model.stopReading() }
                    .accessibilityIdentifier("catalogImport.stop")
            case .reviewing:
                Button("Close") { asksToLeave = true }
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
                Button("Done") { close() }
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
                    tiles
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

    private struct Tile {
        let lane: CatalogImportLane
        let icon: PantopusIcon
        let title: String
        let sub: String
    }

    private var tiles: some View {
        // The spreadsheet and the starter lists share a tile, as they share a need: no website, no till.
        let ways = [
            Tile(lane: .website, icon: .globe, title: "From your website", sub: "Shopify, WooCommerce, menus and PDFs"),
            Tile(lane: .photos, icon: .camera, title: "Snap your menu", sub: "1 to 6 photos, or a PDF"),
            Tile(lane: .till, icon: .zap, title: "Connect your POS", sub: "Square, Shopify or Stripe, kept in step"),
            Tile(lane: .starter, icon: .listChecks, title: "Spreadsheet or starter list", sub: "A CSV file, or a list for your trade")
        ]
        return LazyVGrid(
            columns: [GridItem(.adaptive(minimum: 150), spacing: Spacing.s2, alignment: .top)],
            spacing: Spacing.s2
        ) {
            ForEach(ways, id: \.lane) { way in
                let on = way.lane == lane || (way.lane == .starter && lane == .spreadsheet)
                Button { withAnimation(.easeInOut(duration: 0.15)) { lane = way.lane } } label: {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Icon(way.icon, size: 20, color: Theme.Color.business)
                        Text(way.title)
                            .scaledFont(14, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(way.sub)
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
                    .padding(Spacing.s3)
                    .background(
                        on ? Theme.Color.businessBg : Theme.Color.appSurface,
                        in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(on ? Theme.Color.business : Theme.Color.appBorder, lineWidth: on ? 1.5 : 1)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("catalogImport.lane.\(way.lane.rawValue)")
            }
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
            PantopusButton(title: "Read my website", kind: .business, isEnabled: !website.trimmingCharacters(in: .whitespaces).isEmpty) {
                Keyboard.close()
                model.read(website: website)
            }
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
                PantopusButton(title: photos.count == 1 ? "Read this photo" : "Read these \(photos.count) photos", kind: .business) {
                    model.read(.photos(photos.map(\.jpeg)))
                }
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
                if !templates.recommended.isEmpty { starters("For your business", templates.recommended) }
                let rest = templates.all.filter { one in !templates.recommended.contains { $0.key == one.key } }
                if !rest.isEmpty { starters(templates.recommended.isEmpty ? "Starter lists" : "Other trades", rest) }
            }
        }
    }

    private func starters(_ title: String, _ templates: [CatalogTemplateDTO]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title)
                .scaledFont(13, weight: .bold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, Spacing.s1)
            ForEach(templates) { template in
                Button { model.read(template: template.key) } label: {
                    HStack(spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(template.label) \u{00B7} \(template.itemCount) items")
                                .scaledFont(14.5, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text(template.sampleItems.joined(separator: ", "))
                                .scaledFont(12.5)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(2)
                        }
                        .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s0)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("catalogImport.template.\(template.key)")
            }
        }
    }

    // MARK: - Files

    private func add(_ items: [PhotosPickerItem]) async {
        isAddingPhotos = true
        defer { isAddingPhotos = false }
        var missing = 0
        for item in items where photos.count < 6 {
            if let data = try? await item.loadTransferable(type: Data.self), let photo = await ReviewPhoto(picked: data) {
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
