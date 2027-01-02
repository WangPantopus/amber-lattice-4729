//
//  BusinessCatalogItemEditorView.swift
//  Pantopus
//
//  Add / edit a catalog item. Reuses the A13 Form archetype (`FormShell`
//  + `FormFieldGroup` + `PantopusTextField` + `ChipPicker`) rather than a
//  bespoke sheet, and carries the same field vocabulary as the React
//  Native editor (`src/components/business/tabs/CatalogTab.tsx:296-369`):
//  name · type · price · max price · price unit · duration · description ·
//  category · featured · active-vs-draft.
//
//  Donation items hide the price inputs: the backend rejects a fixed
//  price on `kind = donation` (`DONATION_NO_FIXED_PRICE`,
//  `backend/routes/businesses.js:2350`).
//

import SwiftUI

/// Item create / edit form: in a sheet, or beside the catalog on a big screen.
@MainActor
struct BusinessCatalogItemEditorView: View {
    let target: BusinessCatalogEditorTarget
    /// The item as the list beside this has it now. Nil for a new one, while the list is read, and in a sheet.
    var listed: BusinessCatalogItemRow?
    let categories: [BusinessCatalogCategoryRow]
    /// Where the business sells; with more than one, the item says which have it.
    let places: [Storefront.Place]
    let isSaving: Bool
    let errorMessage: String?
    /// The count as the server has it now, after it refused a save over an older one.
    var countNow: CatalogCountNow?
    /// Whose item it is: "Online booking" shows on a saved service (business Wave C, behind `public_scheduling`).
    var businessId: String?
    /// Where what one of the service's ways lacks is mended.
    let wayFixes: ServiceWayFixes
    let isUploadingPhoto: Bool
    let onUploadPhoto: @MainActor (Data?) async -> CatalogItemPhotoDTO?
    let onCancel: @MainActor () -> Void
    /// True once it is saved.
    let onSave: @MainActor (BusinessCatalogItemDraft) async -> Bool

    @State private var draft: BusinessCatalogItemDraft
    /// The item as it was when this opened, or as it was last saved here.
    @State private var original: BusinessCatalogItemDraft
    /// What is being saved.
    @State private var sent: BusinessCatalogItemDraft?
    @State private var showsBooking = false

    init(
        target: BusinessCatalogEditorTarget,
        listed: BusinessCatalogItemRow? = nil,
        categories: [BusinessCatalogCategoryRow],
        places: [Storefront.Place] = [],
        isSaving: Bool,
        errorMessage: String? = nil,
        countNow: CatalogCountNow? = nil,
        businessId: String? = nil,
        wayFixes: ServiceWayFixes = ServiceWayFixes(),
        offersOrdering: Bool = false,
        takesOrders: Bool = false,
        isUploadingPhoto: Bool = false,
        onUploadPhoto: @escaping @MainActor (Data?) async -> CatalogItemPhotoDTO? = { _ in nil },
        onCancel: @escaping @MainActor () -> Void,
        onSave: @escaping @MainActor (BusinessCatalogItemDraft) async -> Bool
    ) {
        self.target = target
        self.listed = listed
        self.categories = categories
        self.places = places
        self.isSaving = isSaving
        self.errorMessage = errorMessage
        self.countNow = countNow
        self.businessId = businessId
        self.wayFixes = wayFixes
        self.isUploadingPhoto = isUploadingPhoto
        self.onUploadPhoto = onUploadPhoto
        self.onCancel = onCancel
        self.onSave = onSave
        var seed: BusinessCatalogItemDraft = switch target {
        case .create: BusinessCatalogItemDraft()
        case let .copy(row): BusinessCatalogItemDraft(copyOf: row)
        case let .edit(row): BusinessCatalogItemDraft(row: row)
        }
        seed.offersOrdering = offersOrdering
        // Where people order, a new thing to buy can be ordered unless the owner says no.
        if case .create = target, takesOrders {
            seed.isOrderable = true
            seed.orderableByDefault = true
        }
        let opened = Self.opened(seed, among: places)
        _draft = State(initialValue: opened.draft)
        _original = State(initialValue: opened.original)
    }

    /// A copy can be saved as it is.
    private var isCopy: Bool {
        if case .copy = target { return true }
        return false
    }

    private var isEditing: Bool {
        if case .edit = target { return true }
        return false
    }

    var body: some View {
        FormShell(
            title: isEditing ? "Edit item" : "New item",
            rightActionLabel: nil,
            bottomActionLabel: isEditing ? "Save item" : "Add item",
            isValid: draft.isValid && !isUploadingPhoto,
            isDirty: isCopy || draft != original,
            isSaving: isSaving,
            onClose: onCancel,
            onCommit: save,
            scrollsToTopOnChange: errorMessage
        ) {
            if let message = errorMessage ?? (draft != original ? draft.validationError : nil) {
                Text(message)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.error)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.s4)
                    .accessibilityIdentifier("businessCatalog.editor.error")
            }
            itemGroup
            if draft.kind != .donation { pricingGroup }
            if draft.canBeOrdered { orderingGroup }
            if !places.isEmpty, places.count > 1 || draft.soldAt != nil {
                CatalogItemPlacesField(places: places, isBought: [.product, .menuItem].contains(draft.kind), soldAt: $draft.soldAt)
            }
            placementGroup
            if bookableId != nil { bookingGroup }
        }
        .accessibilityIdentifier("businessCatalog.editor")
        .hasUnsavedChanges(draft != original)
        .onChange(of: listed) { _, listed in if let listed { show(listed) } }
        .onChange(of: countNow) { _, now in
            guard let now, case let .edit(row) = target, row.id == now.itemId else { return }
            draft.saw(now)
            original.saw(now)
        }
        .sheet(isPresented: $showsBooking) {
            if let businessId, let bookableId {
                ServiceBookingSheet(
                    businessId: businessId,
                    itemId: bookableId,
                    serviceName: original.name,
                    fixes: wayFixes,
                    hasUnsavedService: draft != original
                ) { showsBooking = false }
            }
        }
    }

    private func save() {
        let typed = draft
        sent = typed
        Task {
            // Beside the list it stays open: nothing is left to save.
            if await onSave(typed), draft == typed { original = typed }
            sent = nil
        }
    }

    /// The item changed in the list this is open beside (saved here, sold out there): it shows as it is now, unless
    /// something else was typed.
    private func show(_ row: BusinessCatalogItemRow) {
        guard draft == original || draft == sent else { return }
        var now = BusinessCatalogItemDraft(row: row)
        now.offersOrdering = draft.offersOrdering
        (draft, original) = Self.opened(now, among: places)
    }

    /// An item as it opens: without the locations that were removed since. When that leaves none, it is a change to make.
    private static func opened(
        _ item: BusinessCatalogItemDraft,
        among places: [Storefront.Place]
    ) -> (draft: BusinessCatalogItemDraft, original: BusinessCatalogItemDraft) {
        var draft = item
        draft.keepSoldAt(among: places)
        return (draft, draft.soldAt?.isEmpty == true ? item : draft)
    }

    // MARK: - Groups

    private var itemGroup: some View {
        FormFieldGroup("Item") {
            PantopusTextField(
                "Name",
                text: $draft.name,
                placeholder: "e.g. Deep clean, Large pizza",
                isRequired: true,
                identifier: "businessCatalog.editor.name"
            )
            fieldLabel("Photo")
            CatalogItemPhotoField(
                imageUrl: $draft.imageUrl,
                imageFileId: $draft.imageFileId,
                isUploading: isUploadingPhoto,
                upload: onUploadPhoto
            )
            fieldLabel("What it is")
            ChipPicker(
                options: BusinessCatalogKind.allCases.map {
                    ChipPicker.Option(id: $0.rawValue, label: $0.label, icon: $0.icon)
                },
                selection: Binding<String?>(
                    get: { draft.kind.rawValue },
                    set: { draft.kind = BusinessCatalogKind.from($0) }
                ),
                style: .tinted,
                identifier: "businessCatalog.editor.kind"
            )
            PantopusTextField(
                "Description",
                text: $draft.description,
                placeholder: "What's included?",
                identifier: "businessCatalog.editor.description"
            )
        }
    }

    private var pricingGroup: some View {
        FormFieldGroup("Pricing") {
            PantopusTextField(
                "Price",
                text: $draft.price,
                placeholder: "15.00",
                state: draft.priceError.map { .error($0) } ?? .default,
                keyboardType: .decimalPad,
                identifier: "businessCatalog.editor.price",
                leadingText: "$"
            )
            PantopusTextField(
                "Max price",
                text: $draft.priceMax,
                placeholder: "For a price range",
                state: draft.priceMaxError.map { .error($0) } ?? .default,
                keyboardType: .decimalPad,
                identifier: "businessCatalog.editor.priceMax",
                leadingText: "$"
            )
            PantopusTextField(
                "Price is per",
                text: $draft.priceUnit,
                placeholder: "e.g. hour, person, lb",
                identifier: "businessCatalog.editor.priceUnit"
            )
            if asksDuration {
                PantopusTextField(
                    "Minutes it takes",
                    text: $draft.durationMinutes,
                    placeholder: "e.g. 60",
                    state: draft.durationError.map { .error($0) } ?? .default,
                    keyboardType: .numberPad,
                    identifier: "businessCatalog.editor.duration"
                )
            }
        }
    }

    /// Nobody times a loaf of bread: asked of what is done for people, or kept where it was filled in.
    private var asksDuration: Bool {
        ![.product, .menuItem].contains(draft.kind) || !original.durationMinutes.isEmpty
    }

    /// The till an item is kept in step with, if any: its count is the till's.
    private var till: String? {
        guard case let .edit(row) = target else { return nil }
        return CatalogSource.words(row.externalProvider)
    }

    /// Ordering it for pickup (Wave D).
    private var orderingGroup: some View {
        FormFieldGroup("Ordering") {
            toggleRow(
                title: "Order for pickup",
                subtitle: draft.waitsForPrice
                    ? "Give it one price of at least $0.50 and people can order it."
                    : "People can add it to their bag on your page while you take orders.",
                isOn: Binding(
                    get: { draft.isOrderable },
                    set: { on in
                        draft.isOrderable = on
                        draft.orderableByDefault = false
                    }
                ),
                identifier: "businessCatalog.editor.orderable"
            )
            if draft.isOrderable {
                if let till {
                    fieldLabel("\(till): what's left is counted there.")
                } else {
                    if draft.countedGroup == nil {
                        PantopusTextField(
                            "How many are left (optional)",
                            text: $draft.stock,
                            placeholder: "Leave empty if you don't count",
                            state: draft.stockError.map { .error($0) } ?? .default,
                            keyboardType: .numberPad,
                            identifier: "businessCatalog.editor.stock"
                        )
                    }
                    CatalogSizeCountsSection(draft: $draft)
                    PantopusTextField(
                        "Minutes to make it (optional)",
                        text: $draft.prepMinutes,
                        placeholder: "Your usual time",
                        state: draft.prepError.map { .error($0) } ?? .default,
                        keyboardType: .numberPad,
                        identifier: "businessCatalog.editor.prep"
                    )
                    CatalogOptionsEditor(groups: $draft.options, counted: draft.countedGroup?.id)
                }
            }
        }
    }

    private var placementGroup: some View {
        FormFieldGroup("Placement") {
            if !categories.isEmpty {
                fieldLabel("Category")
                ChipPicker(
                    options: [ChipPicker.Option(id: Self.noCategoryId, label: "None")]
                        + categories.map { ChipPicker.Option(id: $0.id, label: $0.name) },
                    selection: Binding<String?>(
                        get: { draft.categoryId ?? Self.noCategoryId },
                        set: { draft.categoryId = $0 == Self.noCategoryId ? nil : $0 }
                    ),
                    style: .tinted,
                    identifier: "businessCatalog.editor.category"
                )
            }
            toggleRow(
                title: "Featured",
                subtitle: "Pin this to the top of your public page.",
                isOn: $draft.isFeatured,
                identifier: "businessCatalog.editor.featured"
            )
            toggleRow(
                title: "Save as draft",
                subtitle: "Drafts stay hidden from others until you switch them to active.",
                isOn: $draft.isDraft,
                identifier: "businessCatalog.editor.draft"
            )
        }
    }
}

extension BusinessCatalogItemEditorView {
    // MARK: - Online booking

    /// A saved service, class or rental, with online booking in this build.
    private var bookableId: String? {
        guard LaunchFeatures.publicScheduling, businessId != nil, case let .edit(row) = target,
              [.service, .classSession, .rental].contains(original.kind) else { return nil }
        return row.id
    }

    private var bookingGroup: some View {
        FormFieldGroup("Online booking") {
            Button { showsBooking = true } label: {
                HStack {
                    Text("Let customers pick a time")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                    Spacer(minLength: Spacing.s2)
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessCatalog.editor.booking")
        }
    }
}

// MARK: - Pieces

private extension BusinessCatalogItemEditorView {
    func fieldLabel(_ text: String) -> some View {
        Text(text)
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    func toggleRow(
        title: String,
        subtitle: String,
        isOn: Binding<Bool>,
        identifier: String
    ) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            Toggle("", isOn: isOn)
                .labelsHidden()
                .tint(Theme.Color.business)
                .accessibilityLabel(title)
                .accessibilityIdentifier(identifier)
        }
    }

    /// Sentinel id for the "None" category chip — `nil` can't be a chip id.
    static let noCategoryId = "__none__"
}
