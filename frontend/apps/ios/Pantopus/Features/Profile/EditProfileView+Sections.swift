//
//  EditProfileView+Sections.swift
//  Pantopus
//
//  The editor's two parts (the 11-01 redesign, `Edit.dc.html`): the live
//  preview card, "Neighbors see this" (the photo and name neighbors see,
//  moved here from Privacy's card, then username, tagline and about you) and
//  "Only you see this" (account photo, where you live, who sees your city).
//

import PhotosUI
import SwiftUI

extension EditProfileView {
    // MARK: - Preview

    /// "How neighbors see you · updates as you type": the header neighbors get,
    /// drawn from the form as it stands.
    var previewSection: some View {
        let neighbors = viewModel.neighbors
        let typedName = neighbors.trimmedName
        let name = typedName.isEmpty ? (neighbors.loaded?.profile.displayName ?? "") : typedName
        let username = viewModel.fields[.username]?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let tagline = viewModel.fields[.tagline]?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let bio = viewModel.fields[.bio]?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("How others see you · updates as you type")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextMuted)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                HStack(spacing: Spacing.s3) {
                    ProfileAvatarDisc(
                        name: name,
                        showsInitials: !name.isEmpty,
                        imageURL: neighbors.loaded?.profile.avatarUrl.flatMap(URL.init(string:)),
                        color: ProfileAvatarColor(userId: viewModel.accountId ?? ""),
                        size: 56
                    )
                    VStack(alignment: .leading, spacing: 0) {
                        Text(name.isEmpty ? "Your name" : name)
                            .scaledFont(20, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        if !username.isEmpty {
                            Text(verbatim: "@\(UsernameAvailabilityChecker.normalize(username))")
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextMuted)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                if !viewModel.previewFacts.isEmpty {
                    Text(viewModel.previewFacts.spoken.replacingOccurrences(of: ", ", with: " · "))
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 10)
                }
                if !tagline.isEmpty {
                    Text(tagline)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, Spacing.s2)
                }
                if !bio.isEmpty {
                    Text(bio)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .lineLimit(3)
                        .padding(.top, Spacing.s1)
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .background(PreviewTypingAnchor())
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Preview: how others see you")
            .accessibilityIdentifier("editProfilePreview")
        }
        .padding(.horizontal, Spacing.s4)
    }

    // MARK: - Section headers

    var neighborsHeader: some View {
        sectionHeader(
            icon: .shieldCheck,
            tint: Theme.Color.home,
            background: Theme.Color.homeBg,
            title: "Others see this",
            subtitle: "Shown on your profile and next to your posts, comments and messages."
        )
        .accessibilityIdentifier("editProfileNeighborsHeader")
    }

    var onlyYouHeader: some View {
        sectionHeader(
            icon: .lock,
            tint: Theme.Color.appTextStrong,
            background: Theme.Color.appBorder,
            title: "Only you see this",
            subtitle: "Never shown on your profile."
        )
        .padding(.top, Spacing.s4)
        .accessibilityIdentifier("editProfileOnlyYouHeader")
    }

    private func sectionHeader(
        icon: PantopusIcon,
        tint: Color,
        background: Color,
        title: String,
        subtitle: String
    ) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(icon, size: 16, color: tint)
                .frame(width: 32, height: 32)
                .background(background)
                .clipShape(Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(20, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(subtitle)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
    }

    // MARK: - Neighbors see this

    /// The photo and name neighbors see, then username, tagline and about you.
    var neighborsSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            neighborPhotoRow
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            neighborNameField
            usernameField
            taglineField
            Text("One line about you. It shows in bold under your name.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.top, -Spacing.s2)
            bioField
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s4)
    }

    /// The photo neighbors see: Add or Change, use your account photo, or
    /// remove it (initials). Each saves at once.
    private var neighborPhotoRow: some View {
        let neighbors = viewModel.neighbors
        let profile = neighbors.loaded?.profile
        let hasPhoto = profile?.avatarUrl != nil
        // The initials follow the name as you type it, as the preview card's do.
        let typed = neighbors.nameText.trimmingCharacters(in: .whitespacesAndNewlines)
        return HStack(spacing: Spacing.s3) {
            ProfileAvatarDisc(
                name: typed.isEmpty ? profile?.displayName ?? "" : typed,
                showsInitials: true,
                imageURL: profile?.avatarUrl.flatMap(URL.init(string:)),
                color: ProfileAvatarColor(userId: viewModel.accountId ?? ""),
                size: 56
            )
            .opacity(neighbors.busy == .photo ? 0.6 : 1)
            VStack(alignment: .leading, spacing: 1) {
                Text("Profile photo")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(hasPhoto ? neighbors.photoNote : "Others see your initials until you add one.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            Menu {
                Button(hasPhoto ? "Choose another photo" : "Choose a photo") { showsNeighborPhotoPicker = true }
                if let loaded = neighbors.loaded, loaded.account.avatarUrl != nil, !loaded.followsAccount.avatarUrl {
                    Button("Use my account photo") { Task { await neighbors.useAccountPhoto() } }
                }
                if hasPhoto {
                    Button("Remove photo", role: .destructive) { Task { await neighbors.removePhoto() } }
                }
            } label: {
                Text(neighbors.busy == .photo ? "Saving…" : (hasPhoto ? "Change" : "Add"))
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(Theme.Color.primary100)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .disabled(neighbors.busy != nil || neighbors.loaded == nil)
            .accessibilityLabel(hasPhoto ? "Change the photo others see" : "Add the photo others see")
            .accessibilityIdentifier("editProfileNeighborPhoto")
        }
        .addsDroppedPhotos(limit: 1, enabled: neighbors.busy == nil && neighbors.loaded != nil) { photos, _ in
            let isPNG = photos.first?.mimeType == "image/png"
            uploadNeighborPhoto(isPNG: isPNG) { photos.first?.data }
        }
    }

    /// "Name neighbors see": saved with the form (`PATCH /api/local-profiles/me`).
    private var neighborNameField: some View {
        let neighbors = viewModel.neighbors
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            PantopusTextField(
                "Name others see",
                text: Binding(get: { neighbors.nameText }, set: { neighbors.editName($0) }),
                state: neighbors.nameError.map { .error($0) } ?? .default,
                isDirty: neighbors.isNameChanged,
                contentType: .nickname,
                identifier: "editProfileNeighborName"
            )
            .disabled(neighbors.loaded == nil)
            Text("A first name or nickname is fine. Your account name stays private.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    func uploadNeighborPhoto(_ item: PhotosPickerItem) {
        uploadNeighborPhoto(isPNG: item.supportedContentTypes.contains { $0.conforms(to: .png) }) {
            try? await item.loadTransferable(type: Data.self)
        }
    }

    private func uploadNeighborPhoto(isPNG: Bool, data: @escaping @MainActor () async -> Data?) {
        let mimeType = isPNG ? "image/png" : "image/jpeg"
        let filename = "profile-\(Int(Date().timeIntervalSince1970)).\(isPNG ? "png" : "jpg")"
        let neighbors = viewModel.neighbors
        Task {
            await neighbors.uploadPhoto(data(), filename: filename, mimeType: mimeType)
        }
    }

    // MARK: - Only you see this

    /// Your account photo: what your account uses, and what neighbors see
    /// while you haven't picked a photo just for them.
    var accountPhotoSection: some View {
        FormFieldGroup("Account photo") {
            avatarSection
            // On a big screen the profile photo may stand in the column beside it.
            Text(
                WideLayout.isBigScreen
                    ? "Your account uses it. Others see your profile photo."
                    : "Your account uses it. Others see the profile photo above."
            )
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .center)
            .multilineTextAlignment(.center)
        }
    }

    /// Home address (never shown) and who sees your city.
    var placeSection: some View {
        FormFieldGroup("Where you live") {
            placeRow(
                PlaceRow(
                    icon: .home,
                    title: "Home address",
                    detail: "Never shown. Others see “Verified home” and your city.",
                    value: nil,
                    identifier: "editProfileHomeAddress"
                ),
                action: onOpenMyHomes.map { open in
                    { @MainActor in
                        if viewModel.isDirty { showsLeaveWithChanges = true } else { open() }
                    }
                }
            )
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            placeRow(
                PlaceRow(
                    icon: .mapPin,
                    title: "Who sees your city",
                    detail: nil,
                    value: viewModel.cityAudience.map(EditProfileViewModel.cityAudienceLabel),
                    identifier: "editProfileCityAudience"
                )
            ) { showsCityChoices = true }
                .dialogsOpenHere { cityChoices($0, at: .itsButton) }
        }
    }

    /// Who sees your city: from the screen on a phone, at its row on a big screen.
    func cityChoices(_ view: some View, at place: DialogPlace) -> some View {
        view.confirmationDialog(
            "Who sees your city",
            isPresented: place.isPresented($showsCityChoices),
            titleVisibility: .visible
        ) {
            ForEach(EditProfileViewModel.cityAudienceChoices, id: \.self) { value in
                Button(EditProfileViewModel.cityAudienceLabel(value)) {
                    Task { await viewModel.setCityAudience(value) }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Your street address is never shown. This is who sees your city on your profile.")
        }
    }

    private func placeRow(_ row: PlaceRow, action: (@MainActor () -> Void)?) -> some View {
        Button {
            action?()
        } label: {
            EditProfilePlaceRowLabel(row: row, opens: action != nil)
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        .disabled(action == nil)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(row.identifier)
    }
}

/// A "Where you live" row's label. At accessibility sizes the value moves
/// under the title, so a squeezed column never breaks it inside a word.
@MainActor
private struct EditProfilePlaceRowLabel: View {
    let row: PlaceRow
    let opens: Bool

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Icon(row.icon, size: 20, color: Theme.Color.appTextStrong)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let detail = row.detail {
                    Text(detail)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                if typeSize.isAccessibilitySize, let value = row.value {
                    Text(value)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            if !typeSize.isAccessibilitySize, let value = row.value {
                Text(value)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .multilineTextAlignment(.trailing)
            }
            if opens {
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

/// One "Where you live" row.
struct PlaceRow {
    let icon: PantopusIcon
    let title: String
    let detail: String?
    let value: String?
    let identifier: String
}

/// Keeps the field being typed in where it is while the live preview above it
/// changes size (a tagline line, more of the bio): the form scrolls by the same
/// amount in the same layout pass, so the field doesn't slide under the Save bar.
private struct PreviewTypingAnchor: UIViewRepresentable {
    func makeUIView(context _: Context) -> AnchorView {
        AnchorView()
    }

    func updateUIView(_: AnchorView, context _: Context) {}

    final class AnchorView: UIView {
        private var height: CGFloat?

        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
            accessibilityElementsHidden = true
        }

        @available(*, unavailable)
        required init?(coder _: NSCoder) {
            nil
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            let previous = height
            height = bounds.height
            guard let previous, bounds.height != previous, let scrollView = enclosingScrollView,
                  Self.isTyping(in: scrollView) else { return }
            let top = -scrollView.adjustedContentInset.top
            scrollView.contentOffset.y = max(scrollView.contentOffset.y + bounds.height - previous, top)
        }

        private var enclosingScrollView: UIScrollView? {
            var view = superview
            while let current = view {
                if let scrollView = current as? UIScrollView { return scrollView }
                view = current.superview
            }
            return nil
        }

        /// A text box in the form has the keyboard. Asked at once rather than through
        /// `TextEditingState`, which hears of it a moment later: what the form loads
        /// just after a field takes focus can change the preview in between.
        private static func isTyping(in view: UIView) -> Bool {
            if view.isFirstResponder, view is UITextInput { return true }
            return view.subviews.contains { isTyping(in: $0) }
        }
    }
}
