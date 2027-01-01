//
//  NamePrompt.swift
//  Pantopus
//
//  "What should we call you?" — asked once of an account that has no first
//  or last name: accounts made while sign-up asked only for an email and a
//  password, and Google or Apple sign-ins that brought no name. Without a
//  name, the household, neighbors and helpers see a stand-in instead of the
//  person. Save or Not now; either way this device doesn't ask that account
//  again (Edit Profile still can). Web: `components/profile/NamePrompt.tsx`;
//  Android: `NamePrompt.kt`.
//

import SwiftUI

/// Remembers, per account, that the sheet was shown on this device.
enum NamePromptMemory {
    private static func key(_ userId: String) -> String {
        "namePrompt.\(userId).asked"
    }

    static func wasAsked(_ userId: String) -> Bool {
        UserDefaults.standard.bool(forKey: key(userId))
    }

    static func markAsked(_ userId: String) {
        UserDefaults.standard.set(true, forKey: key(userId))
    }
}

/// Raises the sheet over the signed-in shell. Attach once, at the root.
struct NamePromptModifier: ViewModifier {
    /// The signed-in account, or nil when nobody is signed in.
    let userId: String?

    @Environment(\.appSceneID) private var sceneID
    /// The same, for the question's wait: a task keeps the environment it started with, from before the window was up.
    @State private var ownSceneID: String?
    @State private var model: NamePromptViewModel?

    func body(content: Content) -> some View {
        content
            .onChange(of: sceneID, initial: true) { _, id in ownSceneID = id }
            .task(id: userId) { await evaluate() }
            .sheet(isPresented: Binding(get: { model != nil }, set: { if !$0 { model = nil } })) {
                if let model {
                    NamePromptSheet(model: model) { self.model = nil }
                }
            }
    }

    @MainActor
    private func evaluate() async {
        guard let userId, !NamePromptMemory.wasAsked(userId) else { return }
        guard let response: ProfileResponse = try? await APIClient.shared.request(UsersEndpoints.profile()),
              response.user.id == userId,
              response.user.accountType != "business",
              NamePromptViewModel.isMissingName(response.user)
        else { return }
        // Let a link opened before sign-in land first: showing this at the same
        // time made UIKit refuse the destination's sheet, so the link was lost.
        // And wait until nothing covers the shell, where UIKit would refuse this.
        while Self.isDeepLinkInFlight || isShellCovered {
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled, !NamePromptMemory.wasAsked(userId) else { return }
        }
        // Another window of the app may have asked while this one read the profile.
        guard !NamePromptMemory.wasAsked(userId) else { return }
        // Asked once: remembered as soon as it shows.
        NamePromptMemory.markAsked(userId)
        model = NamePromptViewModel(profile: response.user)
    }

    /// A link is stashed for replay, waiting for its tab, or still loading.
    @MainActor
    private static var isDeepLinkInFlight: Bool {
        DeepLinkRouter.shared.pending != nil
            || DeepLinkRouter.shared.activeContentArrival != nil
            || PendingDeepLinkStore.peek() != nil
    }

    /// Something is presented over the shell: a destination's sheet, the
    /// login cover on its way out, or a system prompt. Of several windows the
    /// one in use asks; the others wait as if covered.
    @MainActor
    private var isShellCovered: Bool {
        guard AppScenes.shared.takesLinks(in: ownSceneID) else { return true }
        return AppScenes.currentWindow?.rootViewController?.presentedViewController != nil
    }
}

extension View {
    /// The one-time "What should we call you?" sheet for an account with no name.
    func namePrompt(userId: String?) -> some View {
        modifier(NamePromptModifier(userId: userId))
    }
}

@Observable
@MainActor
final class NamePromptViewModel {
    var firstName: String
    var middleName: String
    var lastName: String
    private(set) var firstNameError: String?
    private(set) var lastNameError: String?
    private(set) var saveError: String?
    private(set) var isSaving = false

    private let api: APIClient
    /// The name as the account has it.
    private let nameOnAccount: [String]

    init(profile: UserProfile, api: APIClient = .shared) {
        let name = [profile.firstName, profile.middleName, profile.lastName]
            .map { $0?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
        firstName = name[0]
        middleName = name[1]
        lastName = name[2]
        nameOnAccount = name
        self.api = api
    }

    /// A name typed here, not saved yet.
    var holdsWords: Bool {
        [firstName, middleName, lastName] != nameOnAccount
    }

    static func isMissingName(_ profile: UserProfile) -> Bool {
        (profile.firstName ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || (profile.lastName ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Typing in a field clears that field's error (and a failed save's).
    func clearFirstNameError() {
        firstNameError = nil
        saveError = nil
    }

    func clearLastNameError() {
        lastNameError = nil
        saveError = nil
    }

    /// Saves the name; true when it landed.
    func save() async -> Bool {
        firstNameError = AuthValidation.requiredName(firstName, missing: "Enter your first name.")
        lastNameError = AuthValidation.requiredName(lastName, missing: "Enter your last name.")
        saveError = nil
        guard firstNameError == nil, lastNameError == nil else { return false }
        isSaving = true
        defer { isSaving = false }
        do {
            let _: ProfileUpdateResponse = try await api.request(UsersEndpoints.updateProfile(ProfileUpdateRequest(
                firstName: firstName.trimmingCharacters(in: .whitespacesAndNewlines),
                middleName: middleName.trimmingCharacters(in: .whitespacesAndNewlines),
                lastName: lastName.trimmingCharacters(in: .whitespacesAndNewlines)
            )))
            _ = await AuthManager.shared.refreshCurrentUser()
            NotificationCenter.default.post(name: .pantopusProfileDidChange, object: nil)
            return true
        } catch {
            saveError = (error as? APIError)?.errorDescription ?? "Your name wasn't saved. Try again."
            return false
        }
    }
}

struct NamePromptSheet: View {
    @Bindable var model: NamePromptViewModel
    let onDone: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("What should we call you?")
                        .pantopusTextStyle(.h2)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text("Add your name so your household and others know who you are.")
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                PantopusTextField(
                    "First name",
                    text: $model.firstName,
                    state: model.firstNameError.map { .error($0) } ?? .default,
                    isRequired: true,
                    contentType: .givenName,
                    identifier: "namePromptFirstName"
                )
                PantopusTextField(
                    "Middle name (optional)",
                    text: $model.middleName,
                    contentType: .middleName,
                    identifier: "namePromptMiddleName"
                )
                PantopusTextField(
                    "Last name",
                    text: $model.lastName,
                    state: model.lastNameError.map { .error($0) } ?? .default,
                    isRequired: true,
                    contentType: .familyName,
                    identifier: "namePromptLastName"
                )
                if let saveError = model.saveError {
                    Text(saveError)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("namePromptError")
                }
                PrimaryButton(title: "Save", isLoading: model.isSaving) {
                    if await model.save() { onDone() }
                }
                .sendsOnCommandReturn("Save", isSending: model.isSaving) { Task { if await model.save() { onDone() } } }
                .accessibilityIdentifier("namePromptSave")
                GhostButton(title: "Not now", isEnabled: !model.isSaving) {
                    onDone()
                }
                .accessibilityIdentifier("namePromptNotNow")
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .onChange(of: model.firstName) { _, _ in model.clearFirstNameError() }
        .onChange(of: model.lastName) { _, _ in model.clearLastNameError() }
        .mailClosesOnEscape("Not now", dropsWords: model.holdsWords || model.isSaving, perform: onDone)
        .keepsTypedWords(model.holdsWords, isBusy: model.isSaving)
        .presentationDetentsFittingContentOnIPad([.large])
    }
}
