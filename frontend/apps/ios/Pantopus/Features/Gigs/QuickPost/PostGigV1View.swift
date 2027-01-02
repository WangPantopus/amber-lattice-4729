//
//  PostGigV1View.swift
//  Pantopus
//
//  A13.8 — legacy V1 single-screen gig composer. Phase 4: real photo
//  uploads (PhotosPicker → `POST /api/files/upload` per tile) and an
//  edit mode (`editGigId` → prefill + PATCH, title "Edit gig", CTA
//  "Save").
//

import PhotosUI
import SwiftUI

// swiftlint:disable file_length

public struct PostGigV1View: View {
    @State private var viewModel: PostGigV1ViewModel
    @State private var pickerItems: [PhotosPickerItem] = []
    @State private var showsPhotosPicker = false
    /// Dropped photos are still being read.
    @State private var isAddingDropped = false
    /// How many times photos were chosen from the library that are still coming in.
    @State private var picksLoading = 0
    private let onClose: @MainActor () -> Void
    private let onPosted: @MainActor (String) -> Void

    public init(
        viewModel: PostGigV1ViewModel = PostGigV1ViewModel(),
        onClose: @escaping @MainActor () -> Void = {},
        onPosted: @escaping @MainActor (String) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onClose = onClose
        self.onPosted = onPosted
    }

    public var body: some View {
        FormShell(
            title: viewModel.screenTitle,
            leading: .back,
            rightActionLabel: viewModel.commitLabel,
            isValid: viewModel.canAttemptSubmit && !isAddingPhotos,
            isDirty: viewModel.hasUnsavedInput || isAddingPhotos,
            isSaving: viewModel.state.isSubmitting,
            onClose: onClose,
            onCommit: commit
        ) {
            content
        }
        // On a big screen the task as helpers will see it stands beside the form.
        .livePreview { PostGigV1Preview(viewModel: viewModel) }
        // Photos dragged in from another app beside it go where the photo button's do.
        .acceptsDroppedPhotos(limit: photoRoom, enabled: photoRoom > 0, isLoading: $isAddingDropped) { photos in
            photos.forEach { viewModel.addPhotoData($0.data) }
        }
        .task { await viewModel.load() }
        .task(id: "\(viewModel.includesCategory ?? "")|\(viewModel.state.loadState == .ready)") { await viewModel.readIncludes() }
        .hidesTabBar()
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("postGigV1")
    }

    /// Photos that aren't in the form yet: posting waits for them, or they would miss the task, and closing asks.
    private var isAddingPhotos: Bool {
        isAddingDropped || picksLoading > 0
    }

    /// How many more photos the form takes; none before it has loaded or while it is being posted.
    private var photoRoom: Int {
        guard viewModel.state.loadState == .ready, !viewModel.state.isSubmitting else { return 0 }
        return max(0, PostGigV1SampleData.maxPhotos - viewModel.state.form.photos.count)
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state.loadState {
        case .loading:
            PostGigV1LoadingView()
        case .empty:
            PostGigV1EmptyView { viewModel.startFromEmpty() }
        case let .error(message):
            PostGigV1FatalErrorView(isEditMode: viewModel.isEditMode, message: message) { viewModel.retry() }
        case .ready:
            formContent
        }
    }

    @ViewBuilder private var formContent: some View {
        if !viewModel.state.validationErrors.isEmpty {
            PostGigV1ErrorBanner(errors: viewModel.state.validationErrors, isEditMode: viewModel.isEditMode)
                .padding(.horizontal, Spacing.s4)
        }

        FormFieldGroup("Category") {
            PostGigV1CategoryField(
                selected: viewModel.state.form.category,
                storedLabel: viewModel.state.form.storedCategory,
                error: viewModel.error(for: .category),
                onSelect: viewModel.updateCategory
            )
        }

        FormFieldGroup("Details") {
            PantopusTextField(
                "Title",
                text: Binding(
                    get: { viewModel.state.form.title },
                    set: { viewModel.updateTitle($0) }
                ),
                placeholder: "Help moving a sofa up 3 flights",
                state: fieldState(.title),
                isRequired: true,
                identifier: "postGigV1_title"
            )

            PostGigV1DescriptionField(
                text: Binding(
                    get: { viewModel.state.form.description },
                    set: { viewModel.updateDescription($0) }
                ),
                error: viewModel.error(for: .description)
            )
        }

        includesGroup

        payGroup

        FormFieldGroup("When") {
            PostGigV1DateField(
                date: Binding(
                    get: { viewModel.state.form.scheduledAt },
                    set: { viewModel.updateScheduledAt($0) }
                ),
                label: viewModel.dateLabel(for: viewModel.state.form.scheduledAt),
                error: viewModel.error(for: .dateTime)
            )
        }

        FormFieldGroup("Photos") {
            PostGigV1PhotosGrid(
                photos: viewModel.state.form.photos,
                canAdd: viewModel.state.form.photos.count < PostGigV1SampleData.maxPhotos,
                onAdd: { showsPhotosPicker = true },
                onRetry: { viewModel.retryUpload(id: $0) },
                onRemove: { viewModel.removePhoto(id: $0) }
            )
            .photosPicker(
                isPresented: $showsPhotosPicker,
                selection: $pickerItems,
                maxSelectionCount: max(1, PostGigV1SampleData.maxPhotos - viewModel.state.form.photos.count),
                matching: .images
            )
            .onChange(of: pickerItems) { lastItems, newItems in
                // Opened again while photos come in, the library still has them chosen: they aren't taken twice.
                handlePicked(newItems.filter { !lastItems.contains($0) })
            }
        }

        FormFieldGroup("Location") {
            PantopusTextField(
                "Location",
                text: Binding(
                    get: { viewModel.state.form.location },
                    set: { viewModel.updateLocation($0) }
                ),
                placeholder: "Pearl District · NW 11th & Johnson",
                state: fieldState(.location),
                isRequired: true,
                identifier: "postGigV1_location"
            )
            PostGigV1AddressSuggestions(viewModel: viewModel)
        }

        // A13.8 P5 — the rest of RN's editable field set, so an edit can
        // touch every column the PATCH schema accepts (`gigs.js:642`).
        FormFieldGroup("More details") {
            PostGigV1DeadlineField(
                deadline: viewModel.state.form.deadline
            ) { viewModel.updateDeadline($0) }

            // A new task says how long with its price.
            if viewModel.isEditMode {
                PantopusTextField(
                    "Estimated duration (hours)",
                    text: Binding(
                        get: { viewModel.state.form.estimatedDuration },
                        set: { viewModel.updateEstimatedDuration($0) }
                    ),
                    placeholder: "1.5",
                    state: fieldState(.estimatedDuration),
                    keyboardType: .decimalPad,
                    identifier: "postGigV1_estimatedDuration"
                )
            }

            PantopusTextField(
                "Tags",
                text: Binding(
                    get: { viewModel.state.form.tags },
                    set: { viewModel.updateTags($0) }
                ),
                placeholder: "heavy lifting, weekend, two-person",
                identifier: "postGigV1_tags"
            )

            Text("Comma-separated · up to \(PostGigV1SampleData.maxTags)")
                .font(.system(size: 11, weight: .regular))
                .italic()
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("postGigV1_tagsHint")

            PostGigV1UrgentToggle(
                isOn: Binding(
                    get: { viewModel.state.form.isUrgent },
                    set: { viewModel.updateIsUrgent($0) }
                )
            )
        }

        FormFieldGroup("Items") {
            PostGigV1ItemsField(
                items: viewModel.state.form.items,
                canAdd: viewModel.state.form.items.count < PostGigV1SampleData.maxItems,
                onAdd: { viewModel.addItem() },
                onUpdate: { viewModel.updateItem($0) },
                onRemove: { viewModel.removeItem(id: $0) }
            )
        }

        FormFieldGroup("Cancellation") {
            PostGigV1CancellationPolicyField(
                selected: viewModel.state.form.cancellationPolicy,
                onSelect: viewModel.updateCancellationPolicy
            )
        }

        if !viewModel.isEditMode { BusinessesMayAnswer(margins: EdgeInsets(top: 0, leading: Spacing.s4, bottom: 0, trailing: Spacing.s4)) }
        PostGigV1LegacyStamp()
    }

    /// "What must the job include?", where this kind of work has a list.
    @ViewBuilder private var includesGroup: some View {
        if GigScopeFlags.shared.isOn, let category = viewModel.includesCategory, !viewModel.includes.isEmpty(for: category) {
            FormFieldGroup("What must the job include?") {
                GigIncludesPicker(
                    list: viewModel.includes,
                    chosen: Binding(get: { viewModel.state.form.requirements ?? [] }, set: { viewModel.updateRequirements($0) })
                ) { await viewModel.readIncludes() }
            }
        }
    }

    /// A new task gets the price step both composers share. An edit keeps the way the task was posted: its price where
    /// the poster named one, nothing where helpers quote, and the older price types on an older-bidding task.
    @ViewBuilder private var payGroup: some View {
        let form = viewModel.state.form
        if !viewModel.isEditMode {
            FormFieldGroup("Pay") {
                GigPriceFields(
                    model: viewModel.priceStep,
                    choice: Binding(get: { viewModel.state.form.pricing }, set: { viewModel.updatePricing($0) }),
                    style: form.newStyle,
                    job: GigPriceFields.Job(
                        category: form.category == .all ? nil : form.category.rawValue,
                        latitude: form.place?.latitude,
                        longitude: form.place?.longitude
                    ),
                    priceError: viewModel.error(for: .price),
                    cardError: viewModel.error(for: .card)
                )
            }
        } else if form.storedStyle != .quotes {
            FormFieldGroup("Pay") {
                PostGigV1PriceField(
                    value: Binding(
                        get: { viewModel.state.form.price },
                        set: { viewModel.updatePrice($0) }
                    ),
                    unit: form.priceType.unitLabel,
                    isDisabled: form.priceType == .free,
                    error: viewModel.error(for: .price)
                )
                if form.storedStyle?.hasPostersPrice != true {
                    PostGigV1RadioRow(
                        selected: form.priceType,
                        onSelect: viewModel.updatePriceType
                    )
                }
            }
        }
    }

    private func handlePicked(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        picksLoading += 1
        Task {
            for item in items {
                if let data = try? await item.loadTransferable(type: Data.self), !data.isEmpty {
                    viewModel.addPhotoData(data)
                }
            }
            picksLoading -= 1
            pickerItems = []
        }
    }

    private func fieldState(_ field: PostGigV1Field) -> PantopusFieldState {
        if let error = viewModel.error(for: field) {
            return .error(error)
        }
        return .default
    }

    private func commit() {
        Task {
            if let id = await viewModel.submit() {
                onPosted(id)
            }
        }
    }
}

private struct PostGigV1CategoryField: View {
    let selected: GigsCategory
    /// Editing a task in a category these chips don't list shows its name.
    let storedLabel: String?
    let error: String?
    let onSelect: (GigsCategory) -> Void

    /// `nil` → the "Choose a category" placeholder.
    private var valueLabel: String? {
        guard selected != .all else { return storedLabel }
        return selected == .moving ? "Moving & hauling" : selected.label
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PostGigV1FieldLabel("Category", required: true)
            Menu {
                ForEach(GigsCategory.allCases.filter { $0 != .all }, id: \.self) { category in
                    Button(category == .moving ? "Moving & hauling" : category.label) {
                        onSelect(category)
                    }
                }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Text(valueLabel ?? "Choose a category")
                        .pantopusTextStyle(.small)
                        .fontWeight(valueLabel == nil ? .regular : .medium)
                        .foregroundStyle(valueLabel == nil ? Theme.Color.appTextMuted : Theme.Color.appText)
                    Spacer()
                    Icon(.chevronDown, size: 16, color: Theme.Color.appTextSecondary)
                }
                .frame(minHeight: 44)
                .padding(.horizontal, Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(error == nil ? Theme.Color.appBorder : Theme.Color.error, lineWidth: error == nil ? 1 : 1.5)
                )
                .pointerHighlight(cornerRadius: Radii.md)
            }
            .accessibilityLabel("Category")
            .accessibilityIdentifier("postGigV1_category")
            if let error {
                PostGigV1InlineError(message: error)
            }
        }
    }
}

private struct PostGigV1DescriptionField: View {
    @Binding var text: String
    let error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PostGigV1FieldLabel("Description", required: true)
            ZStack(alignment: .topLeading) {
                if text.isEmpty {
                    Text("Tell helpers what to carry, where to meet, and any stairs or timing constraints.")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, Spacing.s3)
                        .allowsHitTesting(false)
                }
                TextEditor(text: $text)
                    .font(Theme.Font.small)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(minHeight: 108)
                    .padding(Spacing.s2)
                    .scrollContentBackground(.hidden)
                    .typesInFieldOnTap()
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(error == nil ? Theme.Color.appBorder : Theme.Color.error, lineWidth: error == nil ? 1 : 1.5)
                    )
                    .accessibilityLabel(error.map { "Description, error: \($0)" } ?? "Description")
                    .accessibilityIdentifier("postGigV1_description")
            }
            HStack {
                if let error {
                    PostGigV1InlineError(message: error)
                }
                Spacer()
                Text("\(text.count) / \(PostGigV1SampleData.descriptionMaxLength)")
                    .font(.system(size: 11, weight: .regular, design: .monospaced))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityIdentifier("postGigV1_descriptionCount")
            }
        }
    }
}

private struct PostGigV1PriceField: View {
    @Binding var value: String
    let unit: String?
    let isDisabled: Bool
    let error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PostGigV1FieldLabel("Price", required: true)
            HStack(spacing: Spacing.s2) {
                Text("$")
                    .pantopusTextStyle(.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(value.isEmpty ? Theme.Color.appTextMuted : Theme.Color.appTextStrong)
                    .allowsHitTesting(false)
                TextField(isDisabled ? "Helpers suggest a price" : "0", text: $value)
                    .keyboardType(.decimalPad)
                    .font(Theme.Font.body)
                    .fontWeight(value.isEmpty ? .regular : .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .disabled(isDisabled)
                    .accessibilityLabel(error.map { "Price, error: \($0)" } ?? (isDisabled ? "Price, helpers suggest a price" : "Price"))
                    .accessibilityIdentifier("postGigV1_price")
                if let unit {
                    Text(unit)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.leading, Spacing.s2)
                        .overlay(alignment: .leading) {
                            Rectangle()
                                .fill(Theme.Color.appBorderSubtle)
                                .frame(width: 1)
                        }
                        .allowsHitTesting(false)
                }
            }
            .frame(minHeight: 44)
            .padding(.horizontal, Spacing.s3)
            .typesInFieldOnTap()
            .background(isDisabled ? Theme.Color.appSurfaceMuted : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(error == nil ? Theme.Color.appBorder : Theme.Color.error, lineWidth: error == nil ? 1 : 1.5)
            )
            .opacity(isDisabled ? 0.6 : 1)
            if let error {
                PostGigV1InlineError(message: error)
            }
        }
    }
}

private struct PostGigV1RadioRow: View {
    let selected: PostGigV1PriceType
    let onSelect: (PostGigV1PriceType) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PostGigV1FieldLabel("Price type", required: false)
            HStack(spacing: Spacing.s5) {
                ForEach(PostGigV1PriceType.allCases) { type in
                    Button {
                        onSelect(type)
                    } label: {
                        HStack(spacing: Spacing.s2) {
                            ZStack {
                                Circle()
                                    .stroke(
                                        type == selected ? Theme.Color.primary600 : Theme.Color.appBorderStrong,
                                        lineWidth: type == selected ? 5 : 1.5
                                    )
                                    .frame(width: 18, height: 18)
                            }
                            Text(type.label)
                                .pantopusTextStyle(.caption)
                                .fontWeight(type == selected ? .semibold : .medium)
                                .foregroundStyle(Theme.Color.appText)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(type.label) price")
                    .accessibilityAddTraits(type == selected ? [.isSelected] : [])
                    .accessibilityIdentifier("postGigV1_priceType_\(type.rawValue)")
                }
            }
        }
    }
}

private struct PostGigV1DateField: View {
    @Binding var date: Date
    let label: String
    let error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PostGigV1FieldLabel("Date & time", required: true)
            HStack(spacing: Spacing.s3) {
                Icon(.calendar, size: 16, color: Theme.Color.appTextSecondary)
                DatePicker(
                    label,
                    selection: $date,
                    displayedComponents: [.date, .hourAndMinute]
                )
                .labelsHidden()
                .datePickerStyle(.compact)
                .tint(Theme.Color.primary600)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronDown, size: 14, color: Theme.Color.appTextMuted)
            }
            .frame(minHeight: 44)
            .padding(.horizontal, Spacing.s3)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(error == nil ? Theme.Color.appBorder : Theme.Color.error, lineWidth: error == nil ? 1 : 1.5)
            )
            .accessibilityLabel(error.map { "Date and time, error: \($0)" } ?? "Date and time")
            .accessibilityIdentifier("postGigV1_dateTime")
            if let error {
                PostGigV1InlineError(message: error)
            }
        }
    }
}

/// Address suggestions under the Location field, listed as Add Home lists them.
private struct PostGigV1AddressSuggestions: View {
    let viewModel: PostGigV1ViewModel

    var body: some View {
        if viewModel.isFindingAddress {
            ProgressView("Finding addresses…")
        }
        if let error = viewModel.addressSearchError {
            Text(error).pantopusTextStyle(.small)
            Button(action: viewModel.retryAddressSearch) {
                Text("Try search again").pointerHighlight(outset: Spacing.s2).mailTapReach(vertical: Spacing.s3)
            }
        }
        ForEach(viewModel.addressSuggestions) { suggestion in
            Button { viewModel.selectAddress(suggestion) } label: {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(suggestion.primaryText).font(Theme.Font.body)
                    Text(suggestion.secondaryText ?? suggestion.label).pantopusTextStyle(.small)
                }
                .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .pointerRowHover(cornerRadius: Radii.md)
            }
            .disabled(viewModel.isFindingAddress)
            .accessibilityIdentifier("postGigV1_addressSuggestion_\(suggestion.suggestionId)")
        }
    }
}

#Preview("Filled") {
    PostGigV1View(viewModel: PostGigV1SampleData.filledViewModel())
}

#Preview("Validation errors") {
    PostGigV1View(viewModel: PostGigV1SampleData.validationErrorViewModel())
}
