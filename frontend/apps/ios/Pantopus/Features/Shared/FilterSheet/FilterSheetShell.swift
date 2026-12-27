//
//  FilterSheetShell.swift
//  Pantopus
//
//  Shared bottom-sheet scaffold for filter / sort surfaces. The host
//  wraps this view in `.sheet(isPresented:)` and supplies
//  `.presentationDetents([.medium, .large])` (or accepts the default applied
//  here). The shell owns the working copy of the selection so Reset
//  doesn't leak back to the host until Apply is tapped, and tap-outside
//  dismisses without firing the apply callback.
//

import SwiftUI

/// Scaffold for every filter / sort bottom sheet.
///
/// - The shell maintains an internal working copy of `sections`. Each
///   control mutates that copy without touching the host's bindings.
/// - **Reset** swaps the working copy for `sections.cleared()` — no
///   dismissal.
/// - **Apply** fires `onApply(workingSections)` then `onClose()` so
///   the host can dismiss the sheet.
/// - **Tap-outside** is handled by SwiftUI's `.sheet` binding; the
///   shell never sees it, so `onApply` is never invoked.
@MainActor
public struct FilterSheetShell: View {
    private let title: String
    private let sections: [FilterSection]
    private let applyLabel: String
    private let resetLabel: String
    private let footerAccessory: (@MainActor ([FilterSection]) -> AnyView)?
    private let lastSection: AnyView?
    private let onApply: @MainActor ([FilterSection]) -> Void
    private let onClose: @MainActor () -> Void

    @State private var working: [FilterSection]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// - Parameters:
    ///   - title: Sheet header label — typically `"Filters"` or `"Sort"`.
    ///   - sections: Initial sections + selection state. The shell
    ///     copies these into its working state on init.
    ///   - applyLabel: Bottom primary button label. Defaults to `"Apply"`.
    ///   - resetLabel: Bottom ghost button label. Defaults to `"Reset"`.
    ///   - footerAccessory: Optional extra footer row rendered under the
    ///     Reset/Apply buttons. Receives the **live working sections**
    ///     so the accessory can react to unapplied edits (e.g. the Gigs
    ///     "Save this search" enablement). `nil` hides the row.
    ///   - lastSection: Optional part under the last filter, flowing into
    ///     the columns as a filter does (the Gigs' saved searches on a big
    ///     screen). Not a filter: Reset and Apply leave it alone.
    ///   - onApply: Called with the working sections when the user
    ///     taps the primary button. The shell calls `onClose()` after.
    ///   - onClose: Called whenever the shell wants to dismiss. The
    ///     host toggles its `@State var isPresented = false` here.
    public init(
        title: String = "Filters",
        sections: [FilterSection],
        applyLabel: String = "Apply",
        resetLabel: String = "Reset",
        footerAccessory: (@MainActor ([FilterSection]) -> AnyView)? = nil,
        lastSection: AnyView? = nil,
        onApply: @escaping @MainActor ([FilterSection]) -> Void,
        onClose: @escaping @MainActor () -> Void
    ) {
        self.title = title
        self.sections = sections
        self.applyLabel = applyLabel
        self.resetLabel = resetLabel
        self.footerAccessory = footerAccessory
        self.lastSection = lastSection
        self.onApply = onApply
        self.onClose = onClose
        _working = State(initialValue: sections)
    }

    public var body: some View {
        sized
            .pantopusAnimation(.componentState, value: working)
            // An iPad's keyboard: Escape is the ✕, Command-Return is Apply.
            .closesOnEscape { onClose() }
            .sendsOnCommandReturn(applyLabel) { Task { await apply() } }
            .accessibilityIdentifier("filterSheet")
    }

    /// A long set of filters goes in two columns on a big screen, so most or all of it is seen at once. The set a
    /// host gives doesn't change while its sheet is up.
    private var isLongSet: Bool {
        sections.count >= 5 && WideLayout.mayBeBigScreen
    }

    /// In an iPad window a card sized to its filters, not a half-empty half sheet; phones keep their detents.
    @ViewBuilder private var sized: some View {
        let detents: Set<PresentationDetent> = dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large]
        if isLongSet {
            sheet.presentationSizingPageFittedOnIPad(detents, dragIndicator: .visible)
        } else {
            sheet.presentationDetentsFittingContentOnIPad(detents, dragIndicator: .visible)
        }
    }

    private var sheet: some View {
        VStack(spacing: Spacing.s0) {
            header
            ScrollView {
                filters
                    .padding(.top, Spacing.s4)
                    .padding(.bottom, Spacing.s5)
            }
            footer
        }
        .background(Theme.Color.appSurface)
    }

    @ViewBuilder private var filters: some View {
        if isLongSet {
            // Each filter carries its side padding, as a form's groups do.
            FormColumnsStack(spacing: Spacing.s6, minimumColumn: 320) {
                ForEach(working.indices, id: \.self) { idx in
                    row(idx)
                        .padding(.horizontal, Spacing.s4)
                        .formColumnGroup()
                }
                if let lastSection {
                    lastSection
                        .padding(.horizontal, Spacing.s4)
                        .formColumnGroup()
                }
            }
        } else {
            VStack(alignment: .leading, spacing: Spacing.s6) {
                ForEach(working.indices, id: \.self) { row($0) }
                if let lastSection { lastSection }
            }
            .padding(.horizontal, Spacing.s4)
        }
    }

    private func row(_ index: Int) -> some View {
        FilterSectionRow(section: working[index]) { updated in
            update(at: index, with: updated)
        }
    }

    // MARK: - Chrome

    private var header: some View {
        HStack {
            Text(title)
                .scaledFont(18, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("filterSheetTitle")
            Spacer()
            Button(
                action: { onClose() },
                label: {
                    Icon(.x, size: 20, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        // A plain button only takes taps on what it draws; the whole square is the target.
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
            )
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("filterSheetCloseButton")
        }
        .padding(.leading, Spacing.s4)
        .padding(.trailing, Spacing.s2)
        .frame(minHeight: 56)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    private var footer: some View {
        VStack(spacing: Spacing.s2) {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: Spacing.s3))
                : AnyLayout(HStackLayout(spacing: Spacing.s3))
            layout {
                GhostButton(title: resetLabel) {
                    await reset()
                }
                .accessibilityIdentifier("filterSheetResetButton")
                PrimaryButton(title: applyLabel) {
                    await apply()
                }
                .accessibilityIdentifier("filterSheetApplyButton")
            }
            if let footerAccessory {
                footerAccessory(working)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    // MARK: - Mutations

    private func update(at index: Int, with section: FilterSection) {
        guard working.indices.contains(index) else { return }
        working[index] = section
    }

    private func reset() async {
        working = working.cleared()
    }

    private func apply() async {
        onApply(working)
        onClose()
    }
}

// MARK: - Section row

@MainActor
struct FilterSectionRow: View {
    @ScaledMetric(relativeTo: .caption2) private var titleSize = PantopusTextStyle.overline.size
    let section: FilterSection
    let onUpdate: @MainActor (FilterSection) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(
                section.title,
                style: .overline,
                font: .system(size: titleSize, weight: PantopusTextStyle.overline.weight)
            )
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("filterSection_\(section.id)_title")
            control
        }
        .accessibilityIdentifier("filterSection_\(section.id)")
    }

    @ViewBuilder private var control: some View {
        switch section.control {
        case let .chipGroup(options, selectedIds):
            FilterChipGroupControl(
                sectionId: section.id,
                options: options,
                selectedIds: selectedIds
            ) { ids in
                onUpdate(FilterSection(
                    id: section.id,
                    title: section.title,
                    control: .chipGroup(options: options, selectedIds: ids)
                ))
            }
        case let .singleChip(options, selectedId):
            FilterSingleChipControl(
                sectionId: section.id,
                options: options,
                selectedId: selectedId
            ) { id in
                onUpdate(FilterSection(
                    id: section.id,
                    title: section.title,
                    control: .singleChip(options: options, selectedId: id)
                ))
            }
        case let .radio(options, selectedId):
            FilterRadioControl(
                sectionId: section.id,
                options: options,
                selectedId: selectedId
            ) { id in
                onUpdate(FilterSection(
                    id: section.id,
                    title: section.title,
                    control: .radio(options: options, selectedId: id)
                ))
            }
        case let .multiSelect(options, selectedIds):
            FilterMultiSelectControl(
                sectionId: section.id,
                options: options,
                selectedIds: selectedIds
            ) { ids in
                onUpdate(FilterSection(
                    id: section.id,
                    title: section.title,
                    control: .multiSelect(options: options, selectedIds: ids)
                ))
            }
        case let .toggle(options, selectedIds):
            FilterToggleControl(
                sectionId: section.id,
                options: options,
                selectedIds: selectedIds
            ) { ids in
                onUpdate(FilterSection(
                    id: section.id,
                    title: section.title,
                    control: .toggle(options: options, selectedIds: ids)
                ))
            }
        case let .stepSlider(stops, selectedIndex, defaultIndex):
            FilterStepSliderControl(
                sectionId: section.id,
                stops: stops,
                selectedIndex: selectedIndex
            ) { newIndex in
                onUpdate(FilterSection(
                    id: section.id,
                    title: section.title,
                    control: .stepSlider(
                        stops: stops,
                        selectedIndex: newIndex,
                        defaultIndex: defaultIndex
                    )
                ))
            }
        case let .rangeSlider(range):
            FilterRangeSliderControl(sectionId: section.id, range: range) { newRange in
                onUpdate(FilterSection(
                    id: section.id,
                    title: section.title,
                    control: .rangeSlider(newRange)
                ))
            }
        }
    }
}
