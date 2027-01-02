//
//  BusinessResourcesView.swift
//  Pantopus
//
//  "Rooms & equipment": what the business has only so many of, by place, from
//  its booking settings. A service says what it needs of it in its own settings.
//

import SwiftUI

struct BusinessResourcesView: View {
    private struct Opened: Identifiable {
        let one: BusinessResourceDTO?
        var id: String {
            one?.id ?? "new"
        }
    }

    @State private var model: BusinessResourcesViewModel
    @State private var opened: Opened?
    @Environment(\.dismiss) private var dismiss

    init(businessId: String) {
        _model = State(initialValue: BusinessResourcesViewModel(businessId: businessId))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            BizTopBar(title: "Rooms & equipment") { dismiss() }
            content
        }
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .overlay(alignment: .bottom) {
            if let toast = model.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s6)
                    .besideFold()
                    .dismissToast(after: toast) { model.toast = nil }
            }
        }
        .task { await model.load() }
        .sheet(item: $opened) { opened in
            BusinessResourceSheet(model: model, one: opened.one) { self.opened = nil }
        }
        .onChange(of: model.list == nil) { _, isGone in
            if isGone { opened = nil }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("businessResources")
    }

    @ViewBuilder private var content: some View {
        if let list = model.list {
            loaded(list)
        } else if let error = model.error {
            ErrorState(message: error) { await model.load() }
                .centeredClearOfFold()
        } else {
            VStack(spacing: Spacing.s0) {
                Shimmer(height: 176, cornerRadius: Radii.xl)
                Spacer(minLength: Spacing.s0)
            }
            .wideColumnsMargins(Spacing.s3)
            .padding(.top, Spacing.s3)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading rooms and equipment")
        }
    }

    private func loaded(_ list: BusinessResourceListDTO) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(
                    "List what you have only so many of. Then choose it under “What it needs” in a service, and people see only "
                        + "the times it is free. Customers never see this list."
                )
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Spacing.s1)
                .overColumnsReadingWidth()
                // The places side by side where the screen holds two phone-wide columns; elsewhere one under the other.
                WideColumns {
                    if list.resources.isEmpty {
                        empty.schedulingSection(.leading, order: 0)
                    }
                    ForEach(Array(list.groups.enumerated()), id: \.element.id) { at, group in
                        section(group, canOpen: list.canChange)
                            .schedulingSection(at.isMultiple(of: 2) ? .leading : .trailing, order: at, spacing: Spacing.s3)
                    }
                }
                if list.canChange {
                    PrimaryButton(title: "Add a room or equipment") { opened = Opened(one: nil) }
                        .padBottomActionWidth()
                        .accessibilityIdentifier("businessResources.add")
                } else {
                    BizNote(tone: .neutral, icon: .lock, text: "Your role can see this but not change it.")
                        .overColumnsReadingWidth()
                }
            }
            .wideColumnsMargins(Spacing.s3)
            .padding(.vertical, Spacing.s3)
        }
        .refreshable { await Task { await model.load() }.value }
    }

    private var empty: some View {
        BizCard(padding: EdgeInsets(top: Spacing.s8, leading: Spacing.s4, bottom: Spacing.s8, trailing: Spacing.s4)) {
            VStack(spacing: Spacing.s2) {
                Icon(.doorOpen, size: 24, color: Theme.Color.business)
                    .frame(width: 56, height: 56)
                    .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                    .accessibilityHidden(true)
                Text("Nothing listed yet")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text("A treatment room, three chairs, one carpet cleaner: whatever two visits can’t use at once.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity)
        }
    }

    private func section(_ group: BusinessResourceListDTO.Group, canOpen: Bool) -> some View {
        BizGroup(title: group.title) {
            ForEach(Array(group.things.enumerated()), id: \.element.id) { at, one in
                if at > 0 { BizRowDivider() }
                BizSettingsRow(
                    icon: Self.icon(of: one.kind),
                    iconTint: Theme.Color.business,
                    label: one.count > 1 ? "\(one.name) × \(one.count)" : one.name,
                    sub: one.neededBy.isEmpty
                        ? "No service needs it yet"
                        : "For " + one.neededBy.map(\.name).joined(separator: ", "),
                    trailing: {
                        if canOpen { Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted) }
                    },
                    onTap: canOpen ? { opened = Opened(one: one) } : nil
                )
                .accessibilityIdentifier("businessResources.\(one.id)")
            }
        }
    }

    private static func icon(of kind: String) -> PantopusIcon {
        switch kind {
        case "room": .doorOpen
        case "chair": .armchair
        case "bay": .warehouse
        case "vehicle": .car
        default: .wrench
        }
    }
}

/// The way to the list from the business's booking settings.
struct BusinessResourcesGroup: View {
    let list: BusinessResourceListDTO
    let onOpen: @MainActor () -> Void

    var body: some View {
        BizGroup(title: "What services need") {
            BizSettingsRow(
                icon: .doorOpen,
                label: "Rooms & equipment",
                sub: list.resources.isEmpty
                    ? "Rooms, chairs or tools you have only so many of"
                    : list.resources.map(\.name).joined(separator: ", "),
                trailing: { Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted) },
                onTap: { onOpen() }
            )
            .accessibilityIdentifier("bookingSettings.resources")
        }
    }
}
