//
//  PulseComposeContent.swift
//  Pantopus
//
//  Pure-presentation content for the Pulse compose form. Mirrors the
//  EditProfileLoaded pattern: a struct of inputs the view-model feeds in,
//  exposed as its own composable so snapshot fixtures can render it
//  without touching the network layer.
//
// swiftlint:disable file_length type_body_length

import SwiftUI

/// Pure-data snapshot the content view renders against. Mirrors the
/// fields a `PulseComposeViewModel` exposes so the layout can be
/// driven by fixture data in tests.
@MainActor
public struct PulseComposeContentState: Equatable {
    public var activeIntent: PulseComposeIntent
    public var identity: PulseComposeIdentity
    public var visibility: PulseComposeVisibility
    public var lostFoundKind: PulseLostFoundKind
    public var lostFoundContactPref: PulseLostFoundContactPref
    public var announceAudience: PulseAnnounceAudience
    public var safetyAlertKind: PulseSafetyAlertKind?
    public var askCategory: PulseAskCategory?
    public var recommendRating: Int
    public var dealExpiresAt: Date?
    public var eligibilityWarning: String?
    /// The draft may post to its tagged place because an attachment was
    /// taken there (the Place check's `photo` basis).
    public var isPhotoPlaced: Bool
    /// The Sky (phase A): the town the post floats over ("Around Camas, WA"); nil draws "Posting to …".
    public var skyArea: String?
    /// The Sky: the venue the post pins at ("At Esther Short Park"); nil while it floats.
    public var skyPinnedAt: String?
    /// Soft nudge from `POST /api/posts/precheck` — dismissible.
    public var precheckNudge: String?
    /// Cooldown copy when the viewer is rate-limited / restricted.
    public var precheckCooldown: String?
    /// True when the precheck classified this as a visitor post.
    public var isVisitorPost: Bool
    public var fields: [PulseComposeField: FormFieldState]
    public var photos: [PulseComposePhoto]
    /// "Pulse, reinvented": the Stamp, Play and Illuminate bar under the attachments (`ReinventedPostLayers`). Nil
    /// hides it: every composer but the one the new Pulse's + opened, and that one too while the switch is off.
    public var layersBar: PulseComposeLayersBar?
    /// Explicitly tagged place — renders the filled location row.
    public var selectedPlaceTag: PostPlaceTag?
    /// True when the intent picker should render as a non-interactive
    /// chip row (edit mode — `post_type` is fixed at create time).
    public var isIntentLocked: Bool
    /// Three-step flow — hides inline intent/identity pickers.
    public var isFlowMode: Bool
    public var composePurpose: PulseComposePurpose?
    public var postingTargetLabel: String?
    /// Composing a new post to the Connections target: the general form reads "Post" and speaks of connections.
    public var isNetworkTarget: Bool
    /// "Before you ask": earlier questions and recommendations nearby matching the question being written.
    public var earlierAnswers: [BeforeYouAskResponse.EarlierPost]
    /// The AI assist card; nil hides it (editing a post).
    public var assist: PulseComposeAssistState?
    /// A photo or words in the form for the assist to write from.
    public var assistHasMaterial: Bool
    /// How many attachments the assist reads.
    public var assistPhotoCount: Int
    /// Undo on the assist card, until the person edits the suggestion.
    public var assistCanUndo: Bool
    /// The phone has a camera ("Take photo").
    public var canTakePhoto: Bool
    /// "Repost with your words": the quoted post's card under the text box (PULSEREPOST contract §8).
    public var quoted: PulseQuotedPost?
    /// The preview beside the form has the quoted post in its card: the form leaves its own copy out.
    public var isQuoteInPreview = false
    /// "Post as" (made-up names): nil when the composer doesn't offer it.
    public var postAs: PulseComposePostAs?
    /// The new Pulse's Post, which opens on the words: who sees it, its kind and the place. Nil for every other composer.
    var shortPost: PulseShortPostState?

    public init(
        activeIntent: PulseComposeIntent,
        identity: PulseComposeIdentity = .personal,
        visibility: PulseComposeVisibility = .neighbors,
        lostFoundKind: PulseLostFoundKind = .lost,
        lostFoundContactPref: PulseLostFoundContactPref = .dm,
        announceAudience: PulseAnnounceAudience = .neighbors,
        safetyAlertKind: PulseSafetyAlertKind? = .hazard,
        askCategory: PulseAskCategory? = .handyman,
        recommendRating: Int = 5,
        dealExpiresAt: Date? = Date().addingTimeInterval(7 * 86400),
        eligibilityWarning: String? = nil,
        isPhotoPlaced: Bool = false,
        skyArea: String? = nil,
        skyPinnedAt: String? = nil,
        precheckNudge: String? = nil,
        precheckCooldown: String? = nil,
        isVisitorPost: Bool = false,
        fields: [PulseComposeField: FormFieldState] = [:],
        photos: [PulseComposePhoto] = [],
        selectedPlaceTag: PostPlaceTag? = nil,
        isIntentLocked: Bool = false,
        isFlowMode: Bool = false,
        composePurpose: PulseComposePurpose? = nil,
        postingTargetLabel: String? = nil,
        isNetworkTarget: Bool = false,
        earlierAnswers: [BeforeYouAskResponse.EarlierPost] = [],
        assist: PulseComposeAssistState? = nil,
        assistHasMaterial: Bool = false,
        assistPhotoCount: Int = 0,
        assistCanUndo: Bool = false,
        canTakePhoto: Bool = false,
        quoted: PulseQuotedPost? = nil,
        postAs: PulseComposePostAs? = nil,
        layersBar: PulseComposeLayersBar? = nil
    ) {
        self.activeIntent = activeIntent
        self.identity = identity
        self.visibility = visibility
        self.lostFoundKind = lostFoundKind
        self.lostFoundContactPref = lostFoundContactPref
        self.announceAudience = announceAudience
        self.safetyAlertKind = safetyAlertKind
        self.askCategory = askCategory
        self.recommendRating = recommendRating
        self.dealExpiresAt = dealExpiresAt
        self.eligibilityWarning = eligibilityWarning
        self.isPhotoPlaced = isPhotoPlaced
        self.skyArea = skyArea
        self.skyPinnedAt = skyPinnedAt
        self.precheckNudge = precheckNudge
        self.precheckCooldown = precheckCooldown
        self.isVisitorPost = isVisitorPost
        self.fields = fields
        self.photos = photos
        self.selectedPlaceTag = selectedPlaceTag
        self.isIntentLocked = isIntentLocked
        self.isFlowMode = isFlowMode
        self.composePurpose = composePurpose
        self.postingTargetLabel = postingTargetLabel
        self.isNetworkTarget = isNetworkTarget
        self.earlierAnswers = earlierAnswers
        self.assist = assist
        self.assistHasMaterial = assistHasMaterial
        self.assistPhotoCount = assistPhotoCount
        self.assistCanUndo = assistCanUndo
        self.canTakePhoto = canTakePhoto
        self.quoted = quoted
        self.postAs = postAs
        self.layersBar = layersBar
    }
}

/// "Post as" in the composer: the choice, `/me`, and the made-up name while it is chosen.
public struct PulseComposePostAs: Equatable, Sendable {
    public var voice: PenNameVoice
    public var me: PenNameMeResponse?
    /// Set while the made-up name is chosen: the top reads "Posting as …", the post is words only and goes nearby.
    public var chosen: PenNameDTO?
    /// The "Post as" row is offered (a new post); false while a made-up-name post is edited.
    public var showsChoice = true
}

/// Action callbacks the content view bubbles up to the view-model.
public struct PulseComposeContentActions {
    public var onSelectIntent: (PulseComposeIntent) -> Void
    public var onSelectIdentity: (PulseComposeIdentity) -> Void
    public var onSelectVisibility: (PulseComposeVisibility) -> Void
    public var onSelectLostFoundKind: (PulseLostFoundKind) -> Void
    public var onSelectContactPref: (PulseLostFoundContactPref) -> Void
    public var onSelectAnnounceAudience: (PulseAnnounceAudience) -> Void
    public var onSelectSafetyAlertKind: (PulseSafetyAlertKind) -> Void
    public var onSelectAskCategory: (PulseAskCategory) -> Void
    public var onSelectRecommendRating: (Int) -> Void
    public var onSelectDealExpires: (Date) -> Void
    public var onUpdateField: (PulseComposeField, String) -> Void
    /// A field's live value. The text bindings read it rather than the render's snapshot: a snapshot can lag a fast
    /// typist by a keystroke, and a text view reset to it jumps the cursor and scrambles the input.
    public var fieldValue: ((PulseComposeField) -> String)?
    public var onPickPhotos: () -> Void
    public var onPickDocuments: () -> Void
    public var onRemovePhoto: (UUID) -> Void
    /// Body-field blur — runs `POST /api/posts/precheck`.
    public var onBodyEditingEnded: () -> Void
    /// The field with the keyboard changed (nil: none has it).
    public var onKeyboardFieldChange: (PulseComposeField?) -> Void
    /// X on the precheck nudge banner.
    public var onDismissPrecheckNudge: () -> Void
    /// "Add location" row (also re-opens the picker when a tag is set).
    public var onAddLocation: () -> Void
    /// ✕ on the filled location row.
    public var onClearLocation: () -> Void
    /// The refused draft's way forward: share it with connections instead.
    public var onShareWithConnections: () -> Void
    /// A "Before you ask" row: opens that earlier post.
    public var onOpenEarlierPost: (String) -> Void
    /// The AI assist: suggest the whole post from the photos, the place and the words.
    public var onSuggest: () -> Void
    /// Undo on the assist card: the form as it was before the suggestion.
    public var onUndoSuggestion: () -> Void
    /// The assist card's "Take photo" and "Choose photos": a suggestion follows the new photos.
    public var onAssistTakePhoto: () -> Void
    public var onAssistChoosePhotos: () -> Void
    /// "Take photo" in the attachments menu.
    public var onTakePhoto: () -> Void
    /// "Change" beside "Posting to …" ("Repost with your words"): back to picking where the post goes. Nil hides it.
    public var onChangeTarget: (() -> Void)?
    /// The short Post's choices, and "More options" (`withShortPost`).
    var onShortPost: (PulseShortPostChange) -> Void = { _ in }
    /// A choice in "Post as".
    public var onSelectVoice: (PenNameVoice) -> Void = { _ in }
    /// The Stamp, Play and Illuminate bar ("Pulse, reinvented"): a button pressed, and "Remove all".
    public var onOpenLayers: (PulseComposeLayerTool) -> Void = { _ in }
    public var onRemoveLayers: () -> Void = {}

    public init(
        onSelectIntent: @escaping (PulseComposeIntent) -> Void = { _ in },
        onSelectIdentity: @escaping (PulseComposeIdentity) -> Void = { _ in },
        onSelectVisibility: @escaping (PulseComposeVisibility) -> Void = { _ in },
        onSelectLostFoundKind: @escaping (PulseLostFoundKind) -> Void = { _ in },
        onSelectContactPref: @escaping (PulseLostFoundContactPref) -> Void = { _ in },
        onSelectAnnounceAudience: @escaping (PulseAnnounceAudience) -> Void = { _ in },
        onSelectSafetyAlertKind: @escaping (PulseSafetyAlertKind) -> Void = { _ in },
        onSelectAskCategory: @escaping (PulseAskCategory) -> Void = { _ in },
        onSelectRecommendRating: @escaping (Int) -> Void = { _ in },
        onSelectDealExpires: @escaping (Date) -> Void = { _ in },
        onUpdateField: @escaping (PulseComposeField, String) -> Void = { _, _ in },
        fieldValue: ((PulseComposeField) -> String)? = nil,
        onPickPhotos: @escaping () -> Void = {},
        onPickDocuments: @escaping () -> Void = {},
        onRemovePhoto: @escaping (UUID) -> Void = { _ in },
        onBodyEditingEnded: @escaping () -> Void = {},
        onKeyboardFieldChange: @escaping (PulseComposeField?) -> Void = { _ in },
        onDismissPrecheckNudge: @escaping () -> Void = {},
        onAddLocation: @escaping () -> Void = {},
        onClearLocation: @escaping () -> Void = {},
        onShareWithConnections: @escaping () -> Void = {},
        onOpenEarlierPost: @escaping (String) -> Void = { _ in },
        onSuggest: @escaping () -> Void = {},
        onUndoSuggestion: @escaping () -> Void = {},
        onAssistTakePhoto: @escaping () -> Void = {},
        onAssistChoosePhotos: @escaping () -> Void = {},
        onTakePhoto: @escaping () -> Void = {},
        onSelectVoice: @escaping (PenNameVoice) -> Void = { _ in },
        onChangeTarget: (() -> Void)? = nil
    ) {
        self.onSelectIntent = onSelectIntent
        self.onSelectIdentity = onSelectIdentity
        self.onSelectVisibility = onSelectVisibility
        self.onSelectLostFoundKind = onSelectLostFoundKind
        self.onSelectContactPref = onSelectContactPref
        self.onSelectAnnounceAudience = onSelectAnnounceAudience
        self.onSelectSafetyAlertKind = onSelectSafetyAlertKind
        self.onSelectAskCategory = onSelectAskCategory
        self.onSelectRecommendRating = onSelectRecommendRating
        self.onSelectDealExpires = onSelectDealExpires
        self.onUpdateField = onUpdateField
        self.fieldValue = fieldValue
        self.onPickPhotos = onPickPhotos
        self.onPickDocuments = onPickDocuments
        self.onRemovePhoto = onRemovePhoto
        self.onBodyEditingEnded = onBodyEditingEnded
        self.onKeyboardFieldChange = onKeyboardFieldChange
        self.onDismissPrecheckNudge = onDismissPrecheckNudge
        self.onAddLocation = onAddLocation
        self.onClearLocation = onClearLocation
        self.onShareWithConnections = onShareWithConnections
        self.onOpenEarlierPost = onOpenEarlierPost
        self.onSuggest = onSuggest
        self.onUndoSuggestion = onUndoSuggestion
        self.onAssistTakePhoto = onAssistTakePhoto
        self.onAssistChoosePhotos = onAssistChoosePhotos
        self.onTakePhoto = onTakePhoto
        self.onChangeTarget = onChangeTarget
        self.onSelectVoice = onSelectVoice
    }
}

/// Body content of the Pulse compose form. Each intent reconfigures the
/// per-intent section below the shared selectors. Pure presentation —
/// no networking or persistence.
@MainActor
public struct PulseComposeContent: View {
    private let state: PulseComposeContentState
    private let actions: PulseComposeContentActions
    @FocusState private var isBodyFieldFocused: Bool
    /// The one-line field with the keyboard (the body has its own focus, above).
    @FocusState private var focusedTextField: PulseComposeField?
    /// The field that had the keyboard as the last screen for this draft left (a fold or a turn), so this one gives
    /// it back. Read once, as the screen is made.
    @State private var returnsToField: PulseComposeField?

    public init(
        state: PulseComposeContentState,
        actions: PulseComposeContentActions,
        returnsToField: PulseComposeField? = nil
    ) {
        self.state = state
        self.actions = actions
        _returnsToField = State(initialValue: returnsToField)
    }

    /// The field with the keyboard, the body included.
    private var keyboardField: PulseComposeField? {
        isBodyFieldFocused ? .body : focusedTextField
    }

    public var body: some View {
        // Single container — `.toolbar(placement: .keyboard)` on a `Group`
        // registers once per child and stacks duplicate Done buttons.
        VStack(alignment: .leading, spacing: Spacing.s5) {
            if let short = state.shortPost, short.isShort {
                shortSections(short)
            } else {
                formSections
            }
        }
        // The Done bar above the keyboard belongs to a view behind the form, not to the form: declared on the form,
        // its bar item is measured with the form's layout, and once the iPhone Duo folds or turns, any accessibility
        // client (VoiceOver) measuring it loops forever.
        .background {
            Color.clear
                .toolbar {
                    ToolbarItemGroup(placement: .keyboard) {
                        Spacer()
                        // Every field on the form shows this bar: Done closes the keyboard whichever has it.
                        Button("Done") { Keyboard.close() }
                            .font(.system(size: 16, weight: .semibold))
                            .accessibilityIdentifier("composePulseBodyKeyboardDone")
                    }
                }
        }
        .onChange(of: keyboardField) { _, field in actions.onKeyboardFieldChange(field) }
        .task { await returnToField() }
    }

    /// The whole form.
    @ViewBuilder
    private var formSections: some View {
        if let chosen = state.postAs?.chosen {
            PostingAsBanner(penName: chosen)
                .padding(.horizontal, Spacing.s4)
        }
        if state.isFlowMode {
            flowContextHeader
        } else {
            intentPicker
            identitySection
        }
        if let postAs = state.postAs, postAs.showsChoice {
            PostAsRow(voice: postAs.voice, me: postAs.me, onSelect: actions.onSelectVoice)
                .padding(.horizontal, Spacing.s4)
        }
        precheckBanners
        // The assist writes a post from photos; a post under a made-up name is words only.
        if let assist = state.assist, state.postAs?.chosen == nil {
            PulseComposeAssistCard(
                assist: assist,
                hasMaterial: state.assistHasMaterial,
                photoCount: state.assistPhotoCount,
                canUndo: state.assistCanUndo,
                canTakePhoto: state.canTakePhoto,
                onSuggest: {
                    // The suggestion replaces the text being typed, so the keyboard goes first.
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                    actions.onSuggest()
                },
                onUndo: actions.onUndoSuggestion,
                onTakePhoto: actions.onAssistTakePhoto,
                onChoosePhotos: actions.onAssistChoosePhotos
            )
        }
        intentSpecificSection
        // "Repost with your words": the quoted post under the text box, read-only.
        if let quoted = state.quoted, !state.isQuoteInPreview {
            PulseQuotedPostView(quoted: quoted, accessibilityID: "pulseQuoteComposerCard")
                .padding(.horizontal, Spacing.s4)
        }
        beforeYouAskSection
        photosSection
        // Place tags are create-only (PostUpdateRequest carries no
        // location fields), so hide the row in edit mode — offering a
        // picker whose input the Save path drops would lose data.
        // A post under a made-up name floats over its area: no tagged place.
        if !state.isIntentLocked, state.postAs?.chosen == nil {
            locationSection
        }
        // The audience is fixed after posting (edits don't send it), so edit mode shows no selector, like web.
        if !state.isIntentLocked, !state.isFlowMode || !state.isNetworkTarget {
            visibilitySection
        }
    }

    /// "Pulse, made simple", step 2: the words with the keyboard up, a photo, who sees it, its kind and the place. The
    /// rest of the form is behind "More options", with everything kept.
    @ViewBuilder
    private func shortSections(_ short: PulseShortPostState) -> some View {
        precheckBanners
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if short.asksWhere {
                PulseShortPostWhere(short: short, onChange: actions.onShortPost)
            }
            bodyField(label: "Your post", placeholder: shortPlaceholder(short), minHeight: 132, showsLabel: false)
            if !state.photos.isEmpty { attachmentStrip }
            ClaimChipFlow(spacing: Spacing.s2) {
                if state.photos.isEmpty {
                    addAttachmentMenu { PulseShortPostPill(icon: .imagePlus, label: "Photo") }
                }
                PulseShortPostChoices(short: short) { change in
                    actions.onShortPost(change)
                    if change.keepsWriting, state.fields[.body]?.value.isEmpty != false { isBodyFieldFocused = true }
                }
            }
        }
        .padding(.horizontal, Spacing.s4)
        beforeYouAskSection
        VStack(alignment: .leading, spacing: Spacing.s1) {
            locationRows
            Button { actions.onShortPost(.moreOptions) } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.slidersHorizontal, size: 16, strokeWidth: 2, color: Theme.Color.primaryInk)
                    Text("More options")
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.primaryInk)
                    Spacer(minLength: Spacing.s2)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the whole form. What you wrote stays.")
            .accessibilityIdentifier("shortPostMore")
        }
        .padding(.horizontal, Spacing.s4)
    }

    private func shortPlaceholder(_ short: PulseShortPostState) -> String {
        switch short.kind {
        case nil: "Share with your connections…"
        case .localUpdate: "What's happening?"
        case let kind?: kind.placeholder
        }
    }

    /// A fold or a turn rebuilt the screen while a field had the keyboard: that field gets it back, once it is in the
    /// window (closed, the window takes a moment to settle on the outer screen).
    private func returnToField() async {
        guard let field = returnsToField else { return }
        returnsToField = nil
        for delayMs: UInt64 in [80, 170, 250, 500] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled, keyboardField == nil else { return }
            if field == .body {
                isBodyFieldFocused = true
            } else {
                focusedTextField = field
            }
        }
    }

    @ViewBuilder
    private var flowContextHeader: some View {
        if let short = state.shortPost {
            // A post that opened on its words keeps its two choices here: who sees it, and its kind.
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ClaimChipFlow(spacing: Spacing.s2) { PulseShortPostChoices(short: short, onChange: actions.onShortPost) }
                if short.asksWhere { PulseShortPostWhere(short: short, onChange: actions.onShortPost) }
            }
            .padding(.horizontal, Spacing.s4)
        } else if let purpose = state.composePurpose {
            HStack(spacing: Spacing.s2) {
                Icon(purpose.icon, size: 16, strokeWidth: 2, color: Theme.Color.primary600)
                Text(purpose.shownLabel)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("composePulsePurposeBadge")
        }
        if let area = state.skyArea {
            // The Sky: "Around Camas, WA" and "Pin it at a place" in place of "Posting to …".
            PulseSkyPlaceLine(area: area, pinnedAt: state.skyPinnedAt, onPin: actions.onAddLocation, onChangeTarget: actions.onChangeTarget)
        } else if let label = state.postingTargetLabel, state.shortPost == nil {
            HStack(spacing: Spacing.s2) {
                Icon(.mapPin, size: 14, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                Text("Posting to \(label)")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let onChangeTarget = actions.onChangeTarget {
                    Spacer(minLength: Spacing.s2)
                    Button("Change", action: onChangeTarget)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 32)
                        .hitArea(horizontal: 8, vertical: 6)
                        .buttonStyle(.plain)
                        .accessibilityLabel("Change where this post goes")
                        .accessibilityIdentifier("composePulseChangeTarget")
                }
            }
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("composePulsePostingBanner")
        }
        // A tagged place's check shows under the place, in the Location section.
        if let warning = state.eligibilityWarning, state.selectedPlaceTag == nil {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.alertCircle, size: 16, strokeWidth: 2, color: Theme.Color.warning)
                Text(warning)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.warningBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("composePulseEligibilityWarning")
        }
    }

    /// The three precheck outcomes RN renders above the body field:
    /// the hard cooldown block, the visitor badge, and the soft nudge
    /// (`PostComposerModal.tsx:617-657`).
    @ViewBuilder
    private var precheckBanners: some View {
        if let cooldown = state.precheckCooldown {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.ban, size: 16, strokeWidth: 2, color: Theme.Color.error)
                Text(cooldown)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.errorBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("composePulsePrecheckCooldown")
        }
        // A photo-placed post shows "Photo taken here", not a visitor badge (the Location section says so).
        if state.isVisitorPost, !state.isPhotoPlaced {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.plane, size: 16, strokeWidth: 2, color: Theme.Color.success)
                Text("You're posting as a visitor. Your post will show a visitor badge.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.success)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.successBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("composePulseVisitorBanner")
        }
        if let nudge = state.precheckNudge {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.lightbulb, size: 16, strokeWidth: 2, color: Theme.Color.warmAmber)
                Text(nudge)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: actions.onDismissPrecheckNudge) {
                    Icon(.x, size: 14, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                        .pointerHighlight(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss suggestion")
                .accessibilityIdentifier("composePulsePrecheckNudgeDismiss")
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.warmAmberBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("composePulsePrecheckNudge")
        }
    }

    /// "Before you ask" (AI phase 2 contract §6.5): what neighbors already
    /// said about the question being written. A tap opens that post.
    @ViewBuilder
    private var beforeYouAskSection: some View {
        if !state.earlierAnswers.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(spacing: Spacing.s2) {
                    Icon(.lightbulb, size: 16, strokeWidth: 2, color: Theme.Color.primary600)
                    Text("Before you ask, people near you already said")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                }
                .accessibilityAddTraits(.isHeader)
                ForEach(state.earlierAnswers) { post in
                    Button { actions.onOpenEarlierPost(post.postId) } label: {
                        earlierAnswerRow(post)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("composePulseEarlierAnswer")
                }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.primary50)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("composePulseBeforeYouAsk")
        }
    }

    private func earlierAnswerRow(_ post: BeforeYouAskResponse.EarlierPost) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(post.title ?? "")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if let reply = post.bestReply?.text {
                Text(reply)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
            } else if let body = post.body {
                Text(body)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            Text(earlierAnswerMeta(post))
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
        .contentShape(Rectangle())
    }

    /// "Solved · 3 replies", "Recommendation", "1 reply".
    private func earlierAnswerMeta(_ post: BeforeYouAskResponse.EarlierPost) -> String {
        var parts: [String] = []
        if post.type == "recommendation" {
            parts.append(PulseReinventedFlags.shared.isOn ? PulseComposePurpose.recommend.shownLabel : "Recommendation")
        }
        if post.solved == true { parts.append("Solved") }
        if let count = post.replyCount, count > 0 { parts.append(count == 1 ? "1 reply" : "\(count) replies") }
        return parts.joined(separator: " · ")
    }

    // MARK: - Intent picker

    private var intentPicker: some View {
        FormFieldGroup("Post type") {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    ForEach(PulseComposeIntent.allCases, id: \.rawValue) { intent in
                        intentChip(intent)
                    }
                }
            }
            .accessibilityIdentifier("composePulseIntentPicker")
        }
    }

    private func intentChip(_ intent: PulseComposeIntent) -> some View {
        let active = state.activeIntent == intent
        let locked = state.isIntentLocked
        let textColor = active ? Theme.Color.appTextInverse : Theme.Color.appTextStrong
        return Button { actions.onSelectIntent(intent) } label: {
            HStack(spacing: Spacing.s1) {
                Icon(
                    intent.icon,
                    size: 14,
                    strokeWidth: 2,
                    color: textColor
                )
                Text(intent.shownLabel)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(textColor)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 32)
            .background(active ? Theme.Color.primary600 : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                    .stroke(active ? .clear : Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
            .pointerControl(filled: active, cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(locked)
        .opacity(locked && !active ? 0.4 : 1)
        .accessibilityLabel("\(intent.shownLabel) post")
        .accessibilityAddTraits(active ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("composePulseIntentChip_\(intent.rawValue)")
    }

    // MARK: - Identity

    private var identitySection: some View {
        FormFieldGroup("Posting as") {
            HStack(spacing: Spacing.s2) {
                // Not as a business: those never start a post, and the server refuses it.
                ForEach([PulseComposeIdentity.personal, .home], id: \.rawValue) { identity in
                    identityChip(identity)
                }
            }
            .accessibilityIdentifier("composePulseIdentityPicker")
        }
    }

    private func identityChip(_ identity: PulseComposeIdentity) -> some View {
        let active = state.identity == identity
        let accent = identityAccent(for: identity)
        let fill = active ? accent.bg : Theme.Color.appSurface
        return Button { actions.onSelectIdentity(identity) } label: {
            HStack(spacing: Spacing.s1) {
                Circle().fill(accent.fg).frame(width: 8, height: 8)
                Text(identity.label)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(active ? accent.fg : Theme.Color.appText)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 36)
            .frame(maxWidth: .infinity)
            .background(fill)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(active ? accent.fg : Theme.Color.appBorder, lineWidth: active ? 1.5 : 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(identity.label) identity")
        .accessibilityAddTraits(active ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("composePulseIdentityChip_\(identity.rawValue)")
    }

    private struct IdentityAccent {
        let fg: Color
        let bg: Color
    }

    private func identityAccent(for identity: PulseComposeIdentity) -> IdentityAccent {
        switch identity {
        case .personal: IdentityAccent(fg: Theme.Color.personal, bg: Theme.Color.personalBg)
        case .home: IdentityAccent(fg: Theme.Color.home, bg: Theme.Color.homeBg)
        case .business: IdentityAccent(fg: Theme.Color.business, bg: Theme.Color.businessBg)
        }
    }

    // MARK: - Intent-specific section

    @ViewBuilder
    private var intentSpecificSection: some View {
        switch state.activeIntent {
        case .ask: askSection
        case .recommend: recommendSection
        case .event: eventSection
        case .lost: lostSection
        case .announce:
            switch state.composePurpose {
            case .headsUp: headsUpSection
            case .deal: dealSection
            default: announceSection
            }
        }
    }

    private var askSection: some View {
        FormFieldGroup(PulseComposePurpose.ask.shownLabel) {
            textField(.title, label: state.shortPost == nil ? "Title" : "Title (optional)", placeholder: "What do you need?")
            categoryChipRow
            bodyField(label: "Details", placeholder: "Share what you're looking for…", minHeight: 96)
        }
    }

    private var categoryChipRow: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Category")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            // One row of chips where they fit; where they don't (an SE, the iPhone Duo closed or half folded), two
            // rows of whole chips rather than a label broken mid-word ("Handyma / n").
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) {
                    categoryChips(PulseAskCategory.allCases)
                }
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    HStack(spacing: Spacing.s2) {
                        categoryChips(Array(PulseAskCategory.allCases.prefix(2)))
                    }
                    HStack(spacing: Spacing.s2) {
                        categoryChips(Array(PulseAskCategory.allCases.dropFirst(2)))
                    }
                }
            }
        }
    }

    private func categoryChips(_ categories: [PulseAskCategory]) -> some View {
        ForEach(categories, id: \.rawValue) { cat in
            chipPill(
                label: cat.label,
                isActive: state.askCategory == cat,
                identifier: "composePulseAskCategory_\(cat.rawValue)"
            ) {
                actions.onSelectAskCategory(cat)
            }
        }
    }

    private var recommendSection: some View {
        FormFieldGroup(PulseComposePurpose.recommend.shownLabel) {
            textField(.recommendBusiness, label: "Business name", placeholder: "Search or type…")
            ratingPicker
            bodyField(label: "Why you recommend it", placeholder: "Share your experience…", minHeight: 96)
        }
    }

    private var ratingPicker: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Rating")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                ForEach(1...5, id: \.self) { value in
                    Button {
                        isBodyFieldFocused = false
                        actions.onSelectRecommendRating(value)
                    } label: {
                        Icon(
                            value <= state.recommendRating ? .starFill : .star,
                            size: 28,
                            strokeWidth: 2,
                            color: value <= state.recommendRating ? Theme.Color.warning : Theme.Color.appTextMuted
                        )
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(value) star\(value == 1 ? "" : "s")")
                    .accessibilityAddTraits(value == state.recommendRating ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("composePulseRecommendStar_\(value)")
                }
                Spacer()
            }
        }
    }

    private var eventSection: some View {
        // Opened from the short Post: the words written there stay first, and the title asks for something else.
        let fromWords = state.shortPost != nil
        return FormFieldGroup("Event") {
            if fromWords { eventDetails }
            textField(.title, label: "Title", placeholder: fromWords ? "Name the event" : "What's happening?")
            dateField
            eventEndDateField
            textField(.eventLocation, label: "Location", placeholder: "Where?")
            locationSuggestions(.eventLocation)
            if !fromWords { eventDetails }
        }
    }

    private var eventDetails: some View {
        bodyField(label: "Details", placeholder: "Add anything attendees should know…", minHeight: 96)
    }

    @ViewBuilder private var eventEndDateField: some View {
        let snapshot = state.fields[.eventEndDate] ?? FormFieldState(id: "eventEndDate", originalValue: "")
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack {
                Text("End time (optional)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer()
                if !snapshot.value.isEmpty {
                    Button("Clear") { actions.onUpdateField(.eventEndDate, "") }
                        .font(Theme.Font.role(.caption))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("composePulseField_eventEndDate_clear")
                }
            }
            if snapshot.value.isEmpty {
                unsetDateButton("End time", id: "composePulseField_eventEndDate", hasError: snapshot.error != nil) {
                    actions.onUpdateField(.eventEndDate, Self.formatDate(Self.nextHour(after: Self.parseDate(eventStart))))
                }
            } else {
                DatePicker(
                    "End time",
                    selection: Binding(
                        get: { Self.parseDate(snapshot.value) ?? Date() },
                        set: { actions.onUpdateField(.eventEndDate, Self.formatDate($0)) }
                    ),
                    in: Date()...,
                    displayedComponents: [.date, .hourAndMinute]
                )
                .labelsHidden()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(
                            snapshot.error != nil ? Theme.Color.error : Theme.Color.appBorder,
                            lineWidth: 1
                        )
                )
                .accessibilityIdentifier("composePulseField_eventEndDate")
            }
            if let error = snapshot.error {
                Text(error)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
            }
        }
    }

    @ViewBuilder private var dateField: some View {
        let snapshot = state.fields[.eventDate] ?? FormFieldState(id: "eventDate", originalValue: "")
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Date & time")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if snapshot.value.isEmpty {
                unsetDateButton("Date and time", id: "composePulseField_eventDate", hasError: snapshot.error != nil) {
                    actions.onUpdateField(.eventDate, Self.formatDate(Self.nextHour(after: nil)))
                }
            } else {
                DatePicker(
                    "Date & time",
                    selection: Binding(
                        get: { Self.parseDate(snapshot.value) ?? Date() },
                        set: { actions.onUpdateField(.eventDate, Self.formatDate($0)) }
                    ),
                    in: Date()...,
                    displayedComponents: [.date, .hourAndMinute]
                )
                .labelsHidden()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(
                            snapshot.error != nil ? Theme.Color.error : Theme.Color.appBorder,
                            lineWidth: 1
                        )
                )
                .accessibilityIdentifier("composePulseField_eventDate")
            }
            if let error = snapshot.error {
                Text(error)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
            }
        }
    }

    private var lostSection: some View {
        FormFieldGroup(PulseComposePurpose.lostFound.shownLabel) {
            lostFoundToggle
            bodyField(label: "Description", placeholder: "Describe the item…", minHeight: 96)
            textField(.lostLastSeenLocation, label: "Last seen location", placeholder: "Where?")
            locationSuggestions(.lostLastSeenLocation)
            lastSeenDateField
            contactPrefRow
            // Editing shows the saved number read-only (none saved, no field).
            if state.lostFoundContactPref == .phone,
               !state.isIntentLocked || !(state.fields[.contactPhone]?.value ?? "").isEmpty {
                textField(.contactPhone, label: "Phone number", placeholder: "(555) 555-0123", keyboardType: .phonePad)
                    .disabled(state.isIntentLocked)
            }
            // The edit can't store a phone number, so the contact stays as posted, as on the web.
            if state.isIntentLocked {
                Text("Contact can't be changed after posting.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("composePulseContactLockedNote")
            }
        }
    }

    private var contactPrefRow: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("How should people contact you?")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                ForEach(PulseLostFoundContactPref.allCases, id: \.rawValue) { pref in
                    chipPill(
                        label: pref.label,
                        isActive: state.lostFoundContactPref == pref,
                        isLocked: state.isIntentLocked,
                        identifier: "composePulseContactPref_\(pref.rawValue)"
                    ) {
                        actions.onSelectContactPref(pref)
                    }
                }
            }
        }
    }

    private var dealSection: some View {
        FormFieldGroup("Deal") {
            textField(.title, label: "Headline", placeholder: "What's the deal?")
            textField(.dealBusinessName, label: "Business (optional)", placeholder: "Who's offering it?")
            dealExpiryField
            bodyField(label: "Details", placeholder: "Describe the deal and where to find it…", minHeight: 96)
        }
    }

    private var dealExpiryField: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Deal ends")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let expires = state.dealExpiresAt {
                DatePicker(
                    "Deal ends",
                    selection: Binding(
                        get: { expires },
                        set: { actions.onSelectDealExpires($0) }
                    ),
                    in: min(Date(), expires)...,
                    displayedComponents: [.date]
                )
                .labelsHidden()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityIdentifier("composePulseField_dealExpires")
            } else {
                Button("Add expiry") {
                    actions.onSelectDealExpires(Date().addingTimeInterval(7 * 86400))
                }
                .frame(minHeight: 44)
                .accessibilityIdentifier("composePulseField_dealExpires")
            }
        }
    }

    private var lostFoundToggle: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Type")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s0) {
                ForEach(PulseLostFoundKind.allCases, id: \.rawValue) { kind in
                    Button { actions.onSelectLostFoundKind(kind) } label: {
                        Text(kind.rawValue.capitalized)
                            .font(.system(size: 14, weight: .semibold))
                            .frame(maxWidth: .infinity, minHeight: 36)
                            .background(state.lostFoundKind == kind ? Theme.Color.primary600 : Theme.Color.appSurface)
                            .foregroundStyle(state.lostFoundKind == kind ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .pointerControl(filled: state.lostFoundKind == kind, cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(kind.rawValue.capitalized) item")
                    .accessibilityAddTraits(state.lostFoundKind == kind ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("composePulseLostFoundKind_\(kind.rawValue)")
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
    }

    /// A date that isn't set yet. An empty picker would show today as if it were, and picking the day it shows changes
    /// nothing, so today could never be chosen: unset, the field is a button that sets one; the picker then adjusts it.
    private func unsetDateButton(
        _ name: String,
        id: String,
        hint: String = "Sets a time. You can then change it.",
        hasError: Bool = false,
        set: @escaping () -> Void
    ) -> some View {
        Button(action: set) {
            Text("Tap to pick")
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextMuted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(hasError ? Theme.Color.error : Theme.Color.appBorder, lineWidth: 1)
                )
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(name), not set")
        .accessibilityHint(hint)
        .accessibilityIdentifier(id)
    }

    /// The start picked for the event, which its end follows.
    private var eventStart: String {
        state.fields[.eventDate]?.value ?? ""
    }

    /// The next full hour, or an hour after the start that was picked.
    private static func nextHour(after start: Date?) -> Date {
        if let start, start > Date() { return start.addingTimeInterval(3600) }
        let hour = Calendar.current.dateInterval(of: .hour, for: Date())
        return hour?.end ?? Date().addingTimeInterval(3600)
    }

    @ViewBuilder private var lastSeenDateField: some View {
        let snapshot = state.fields[.lostLastSeenDate] ?? FormFieldState(id: "lostLastSeenDate", originalValue: "")
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack {
                Text("Last seen date (optional)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer()
                if !snapshot.value.isEmpty {
                    Button("Clear") { actions.onUpdateField(.lostLastSeenDate, "") }
                        .font(Theme.Font.role(.caption))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("composePulseField_lostLastSeenDate_clear")
                }
            }
            if snapshot.value.isEmpty {
                unsetDateButton(
                    "Last seen date",
                    id: "composePulseField_lostLastSeenDate",
                    hint: "Sets today. You can then change it."
                ) { actions.onUpdateField(.lostLastSeenDate, Self.formatISO(Date())) }
            } else {
                DatePicker(
                    "Last seen date",
                    selection: Binding(
                        get: { Self.parseISO(snapshot.value) ?? Date() },
                        set: { actions.onUpdateField(.lostLastSeenDate, Self.formatISO($0)) }
                    ),
                    in: ...Date(),
                    displayedComponents: .date
                )
                .labelsHidden()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityIdentifier("composePulseField_lostLastSeenDate")
            }
        }
    }

    private var headsUpSection: some View {
        FormFieldGroup(PulseComposePurpose.headsUp.shownLabel) {
            safetyKindChipRow
            textField(.title, label: "Headline", placeholder: "What should people nearby know?")
            if !state.isFlowMode, !state.isIntentLocked {
                audienceChipRow
            }
            bodyField(label: "Details", placeholder: "Describe what happened…", minHeight: 96)
        }
    }

    private var safetyKindChipRow: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if state.safetyAlertKind == nil {
                Text("Keep the current alert type, or choose a new one.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Text("Alert type")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    ForEach(PulseSafetyAlertKind.allCases, id: \.rawValue) { kind in
                        chipPill(
                            label: kind.label,
                            isActive: state.safetyAlertKind == kind,
                            identifier: "composePulseSafetyKind_\(kind.rawValue)"
                        ) {
                            actions.onSelectSafetyAlertKind(kind)
                        }
                    }
                }
            }
        }
    }

    private var announceSection: some View {
        FormFieldGroup(announceSectionTitle) {
            // "Repost with your words" on a plain post: the words alone, no headline (the view-model's rule).
            if !isPlainQuote {
                textField(.title, label: state.shortPost == nil ? "Headline" : "Headline (optional)", placeholder: "What's the news?")
            }
            if !state.isFlowMode, !state.isIntentLocked {
                audienceChipRow
            }
            bodyField(
                label: isPlainQuote ? "Your words" : "Details",
                placeholder: isPlainQuote ? "Say something about this post…" : announceBodyPlaceholder,
                minHeight: 96
            )
        }
    }

    /// A quote that goes out as a plain post (no Nearby category picked).
    private var isPlainQuote: Bool {
        state.quoted != nil && state.composePurpose == nil
    }

    private var announceSectionTitle: String {
        guard !state.isNetworkTarget else { return "Post" }
        return switch state.composePurpose {
        case .localUpdate: PulseComposePurpose.localUpdate.shownLabel
        case .neighborhoodWin: PulseComposePurpose.neighborhoodWin.shownLabel
        case .visitorGuide: PulseComposePurpose.visitorGuide.shownLabel
        default: PulseReinventedFlags.shared.isOn ? PulseComposePurpose.localUpdate.shownLabel : "Announcement"
        }
    }

    private var announceBodyPlaceholder: String {
        if state.isNetworkTarget { return "Share with your connections…" }
        return state.composePurpose?.placeholder ?? "Share what people near you should know…"
    }

    private var audienceChipRow: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Audience")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                ForEach(PulseAnnounceAudience.allCases, id: \.rawValue) { audience in
                    chipPill(
                        label: audience.label,
                        isActive: state.announceAudience == audience,
                        identifier: "composePulseAnnounceAudience_\(audience.rawValue)"
                    ) {
                        actions.onSelectAnnounceAudience(audience)
                    }
                }
            }
        }
    }

    // MARK: - Photos

    @ViewBuilder private var photosSection: some View {
        if state.postAs?.chosen != nil {
            wordsOnlySection
        } else {
            attachmentsSection
        }
    }

    /// While the made-up name is chosen the photo button says the post is words only (a photo goes out as a Moment,
    /// which has the picture check). Attachments added before stay removable, and the post waits until they're gone.
    private var wordsOnlySection: some View {
        FormFieldGroup("Attachments") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if !state.photos.isEmpty {
                    ScrollView(.horizontal) { HStack(spacing: Spacing.s2) {
                        ForEach(state.photos) { photo in
                            photoThumbnail(photo)
                        }
                    }
                    }
                }
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.imagePlus, size: 16, strokeWidth: 2, color: Theme.Color.appTextMuted)
                    Text(state.photos.isEmpty
                        ? "Words only under a made-up name. Share a photo as a Moment."
                        : "Words only under a made-up name. Remove the attachments to post.")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("composePulseWordsOnly")
            }
        }
    }

    private var attachmentsSection: some View {
        FormFieldGroup("Attachments (optional)") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                attachmentTiles
                Text("Up to \(pulseComposeMaxPhotos) photos, Live Photos, videos, or PDFs."
                    + (addTileStandsAlone ? "" : " Tap an attachment to remove it."))
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                // "Pulse, reinvented": Stamp, Play and Illuminate on the first photo. Only in the composer the new
                // Pulse's + opened, while the switch is on.
                layersBar
            }
        }
    }

    private var attachmentTiles: some View {
        ScrollView(.horizontal) {
            HStack(spacing: Spacing.s2) {
                ForEach(state.photos) { photo in
                    photoThumbnail(photo)
                }
                if state.photos.count < pulseComposeMaxPhotos {
                    addAttachmentMenu { addAttachmentTile }
                }
            }
        }
    }

    /// The ways to add: the camera, the library and a PDF, from the form's tile or the short Post's "Photo".
    private func addAttachmentMenu(@ViewBuilder label: () -> some View) -> some View {
        Menu {
            if state.canTakePhoto {
                Button("Take photo", action: actions.onTakePhoto)
            }
            Button("Photos and videos", action: actions.onPickPhotos)
            Button("PDF document", action: actions.onPickDocuments)
        } label: {
            label()
        }
        .accessibilityLabel("Add photos, videos or a PDF")
        .accessibilityIdentifier("composePulseAddPhoto")
    }

    @ViewBuilder private var layersBar: some View {
        if let bar = state.layersBar {
            ReinventedPostLayersBarView(bar: bar, onOpen: actions.onOpenLayers, onRemoveAll: actions.onRemoveLayers)
        }
    }

    /// The short Post's attachments: what was added, with the way to add more.
    private var attachmentStrip: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            attachmentTiles
            layersBar
        }
    }

    /// Nothing is attached yet on a big screen: the tile says what it is for.
    private var addTileStandsAlone: Bool {
        WideLayout.isBigScreen && state.photos.isEmpty
    }

    /// The way to add: a plus on phones; on a big screen a tile with an edge, with words while it stands alone (photos can
    /// be dragged onto the composer from the app beside it).
    private var addAttachmentTile: some View {
        HStack(spacing: Spacing.s2) {
            Icon(addTileStandsAlone ? .imagePlus : .plus, size: 20, color: Theme.Color.appTextSecondary)
            if addTileStandsAlone {
                Text("Add or drop photos here")
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(.horizontal, addTileStandsAlone ? Spacing.s4 : Spacing.s0)
        .frame(width: addTileStandsAlone ? nil : 64, height: 64)
        .background {
            if WideLayout.isBigScreen {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
            }
        }
        .contentShape(Rectangle())
        .pointerHighlight(cornerRadius: Radii.md)
    }

    private func photoThumbnail(_ photo: PulseComposePhoto) -> some View {
        Button { actions.onRemovePhoto(photo.id) } label: {
            ZStack(alignment: .topTrailing) {
                PulseComposeAttachmentThumbnail(photo: photo)
                if photo.liveVideo != nil {
                    Text("LIVE")
                        .font(.system(size: 9, weight: .bold))
                        .padding(3)
                        .background(.black.opacity(0.6))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                }
                Circle()
                    .fill(Theme.Color.appText.opacity(0.7))
                    // Dark under white words in dark mode too (appText is near white there).
                    .environment(\.colorScheme, .light)
                    .frame(width: 18, height: 18)
                    .overlay(
                        Icon(.x, size: 10, strokeWidth: 2.5, color: Theme.Color.appTextInverse)
                    )
                    .padding(2)
            }
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove attachment")
        .accessibilityIdentifier("composePulsePhotoThumb_\(photo.id.uuidString)")
    }

    // MARK: - Location

    /// Instagram-style place tag — `PlacePickerSheet` feeds the tag.
    private var locationSection: some View {
        FormFieldGroup("Location (optional)") { locationRows }
    }

    @ViewBuilder private var locationRows: some View {
        if let tag = state.selectedPlaceTag {
            selectedLocationRow(tag)
            if let warning = state.eligibilityWarning {
                locationRefusal(warning)
            } else if state.isPhotoPlaced {
                photoPlacedNote
            }
        } else {
            addLocationRow
            // The whole form says it at its top.
            if let warning = state.eligibilityWarning, state.shortPost?.isShort == true { locationRefusal(warning) }
        }
    }

    /// Why the draft can't go to the tagged place, and a way forward.
    private func locationRefusal(_ warning: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.alertCircle, size: 16, strokeWidth: 2, color: Theme.Color.warning)
                Text(warning)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if state.isFlowMode, state.visibility != .connections {
                Button(action: actions.onShareWithConnections) {
                    Text("Share with your connections instead")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 32)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .padding(.leading, Spacing.s5)
                .accessibilityIdentifier("composePulseShareWithConnections")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composePulseLocationEligibilityWarning")
    }

    /// The draft may post here because one of its attachments was taken here.
    private var photoPlacedNote: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.camera, size: 16, strokeWidth: 2, color: Theme.Color.success)
            // The Sky: only a venue keeps the exact pin; an address or a bare photo floats.
            Text(state.skyArea == nil || state.skyPinnedAt != nil ? SkyWords.photoPins : SkyWords.photoFloats)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.success)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.successBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("composePulsePhotoPlacedNote")
    }

    private var addLocationRow: some View {
        Button(action: actions.onAddLocation) {
            HStack(spacing: Spacing.s2) {
                Icon(.mapPin, size: 16, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                Text("Add location")
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 14, strokeWidth: 2, color: Theme.Color.appTextMuted)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerRowHover(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Add location")
        .accessibilityIdentifier("composePulseAddLocationRow")
    }

    private func selectedLocationRow(_ tag: PostPlaceTag) -> some View {
        HStack(spacing: Spacing.s2) {
            // Row body re-opens the picker to swap the tag.
            Button(action: actions.onAddLocation) {
                HStack(spacing: Spacing.s2) {
                    Icon(.mapPin, size: 16, strokeWidth: 2, color: Theme.Color.primaryInk)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(tag.name)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        if let address = tag.address, !address.isEmpty {
                            Text(address)
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: Spacing.s2)
                }
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s1)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Change location, \(tag.name)")
            .accessibilityIdentifier("composePulseAddLocationRow")
            Button(action: actions.onClearLocation) {
                Icon(.x, size: 16, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove location")
            .accessibilityIdentifier("composePulseClearLocationButton")
        }
        .frame(minHeight: 44)
    }

    // MARK: - Visibility

    private var visibilitySection: some View {
        FormFieldGroup("Who can see this") {
            VStack(spacing: Spacing.s2) {
                // A made-up name speaks to people nearby only.
                ForEach(
                    state.postAs?.chosen == nil ? PulseComposeVisibility.allCases : [.neighbors],
                    id: \.rawValue
                ) { option in
                    visibilityRow(option)
                }
            }
        }
    }

    /// A tagged place's neighbors are the people near that place, not near the author.
    private func visibilityCaption(_ option: PulseComposeVisibility) -> String? {
        guard option == .neighbors, let place = state.selectedPlaceTag?.name, !place.isEmpty else { return nil }
        return "People near \(place)"
    }

    private func visibilityRow(_ option: PulseComposeVisibility) -> some View {
        let active = state.visibility == option
        let caption = visibilityCaption(option)
        return Button { actions.onSelectVisibility(option) } label: {
            HStack(spacing: Spacing.s2) {
                ZStack {
                    Circle()
                        .stroke(active ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: 2)
                        .frame(width: 20, height: 20)
                    if active {
                        Circle()
                            .fill(Theme.Color.primary600)
                            .frame(width: 10, height: 10)
                    }
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(option.label)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appText)
                    if let caption {
                        Text(caption)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer()
            }
            .padding(.horizontal, Spacing.s2)
            .frame(minHeight: 44)
            .pointerClickArea()
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(caption.map { "\(option.label), \($0)" } ?? option.label)
        .accessibilityAddTraits(active ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("composePulseVisibility_\(option.rawValue)")
    }

    // MARK: - Field builders

    /// Address suggestions under a "Where?" field (founder 2026-11-17: suggestions everywhere).
    private func locationSuggestions(_ key: PulseComposeField) -> some View {
        LocationSuggestionList(
            text: actions.fieldValue?(key) ?? state.fields[key]?.value ?? "",
            identifier: "composePulseField_\(key.rawValue).suggestion"
        ) { picked in
            actions.onUpdateField(key, picked)
        }
    }

    private func textField(
        _ key: PulseComposeField,
        label: String,
        placeholder: String = "",
        keyboardType: UIKeyboardType = .default
    ) -> some View {
        let snapshot = state.fields[key] ?? FormFieldState(id: key.rawValue, originalValue: "")
        let binding = Binding<String>(
            get: { actions.fieldValue?(key) ?? snapshot.value },
            set: { actions.onUpdateField(key, $0) }
        )
        return PantopusTextField(
            label,
            text: binding,
            placeholder: placeholder,
            state: fieldState(for: snapshot),
            keyboardType: keyboardType,
            identifier: "composePulseField_\(key.rawValue)"
        )
        .focused($focusedTextField, equals: key)
    }

    @ViewBuilder
    private func bodyField(label: String, placeholder: String, minHeight: CGFloat, showsLabel: Bool = true) -> some View {
        let snapshot = state.fields[.body] ?? FormFieldState(id: "body", originalValue: "")
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if showsLabel {
                Text(label)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            ZStack(alignment: .topLeading) {
                TextEditor(text: Binding(
                    get: { actions.fieldValue?(.body) ?? snapshot.value },
                    set: { actions.onUpdateField(.body, $0) }
                ))
                .focused($isBodyFieldFocused)
                // RN runs the pre-post safety precheck on body blur
                // (`PostComposerModal.tsx:801`).
                .onChange(of: isBodyFieldFocused) { _, focused in
                    if !focused { actions.onBodyEditingEnded() }
                }
                .scrollContentBackground(.hidden)
                .frame(minHeight: minHeight)
                .padding(Spacing.s2)
                // The margin around the text types in it too.
                .typesInFieldOnTap($isBodyFieldFocused)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(
                            snapshot.error != nil ? Theme.Color.error : Theme.Color.appBorder,
                            lineWidth: 1
                        )
                )
                if snapshot.value.isEmpty {
                    Text(placeholder)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, Spacing.s3)
                        .allowsHitTesting(false)
                }
            }
            if let error = snapshot.error {
                Text(error)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
            }
        }
        .accessibilityIdentifier("composePulseField_body")
    }

    /// `isLocked` shows the choice without letting it change: the chosen chip at full strength (a disabled
    /// plain button fades to about 2:1), the others dimmed like the post type when editing.
    private func chipPill(
        label: String,
        isActive: Bool,
        isLocked: Bool = false,
        identifier: String,
        action: @escaping () -> Void
    ) -> some View {
        let button = Button(action: action) {
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(isActive ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 30)
                .background(isActive ? Theme.Color.primarySolid : Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                        .stroke(isActive ? .clear : Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
                .pointerControl(filled: isActive, cornerRadius: Radii.pill)
        }
        return Group {
            if isLocked {
                button.buttonStyle(UndimmedButtonStyle()).disabled(true)
            } else {
                button.buttonStyle(.plain)
            }
        }
        .opacity(isLocked && !isActive ? 0.4 : 1)
        .accessibilityLabel(label)
        .accessibilityAddTraits(isActive ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }

    private func fieldState(for snapshot: FormFieldState) -> PantopusFieldState {
        if let error = snapshot.error { return .error(error) }
        if snapshot.touched, snapshot.isDirty { return .valid }
        return .default
    }

    // MARK: - Date helpers

    /// The Last seen date field's `yyyy-MM-dd` is the day the picker shows, in the phone's
    /// time zone: in UTC, an evening pick in the Americas stored the next day.
    private static let isoDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .iso8601)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private static let eventDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .iso8601)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        return formatter
    }()

    private static func parseISO(_ value: String) -> Date? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        isoDateFormatter.timeZone = .current
        return isoDateFormatter.date(from: trimmed)
    }

    private static func formatISO(_ date: Date) -> String {
        isoDateFormatter.timeZone = .current
        return isoDateFormatter.string(from: date)
    }

    /// Date+time encoder for the Event picker. Emits a `yyyy-MM-dd HH:mm`
    /// shape the view-model recognises and converts to ISO-8601 before
    /// submit.
    private static func parseDate(_ value: String) -> Date? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        eventDateFormatter.timeZone = .current
        return eventDateFormatter.date(from: trimmed)
    }

    private static func formatDate(_ date: Date) -> String {
        eventDateFormatter.timeZone = .current
        return eventDateFormatter.string(from: date)
    }
}

/// Decodes and caches a downsampled 64pt attachment thumbnail off the main thread so keystrokes don't re-decode JPEGs.
private struct PulseComposeAttachmentThumbnail: View {
    let photo: PulseComposePhoto
    @State private var image: UIImage?

    private static let cache: NSCache<NSUUID, UIImage> = {
        let store = NSCache<NSUUID, UIImage>()
        store.countLimit = 40
        return store
    }()

    private var shown: UIImage? {
        image ?? Self.cache.object(forKey: photo.id as NSUUID)
    }

    var body: some View {
        Group {
            if let shown {
                Image(uiImage: shown)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 64, height: 64)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            } else {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.appSurfaceSunken)
                    .frame(width: 64, height: 64)
                    .overlay(Text(photo.mimeType == "application/pdf" ? "PDF" : "Video").font(.caption))
            }
        }
        .task(id: photo.id) {
            if let cached = Self.cache.object(forKey: photo.id as NSUUID) {
                image = cached
                return
            }
            let mime = photo.mimeType?.lowercased() ?? ""
            guard !mime.hasPrefix("video/"), mime != "application/pdf" else { return }
            let data = photo.data
            let decoded = await Task.detached(priority: .userInitiated) {
                ReinventedTilePictures.downsample(data: data, maxPixelSize: 192)
            }.value
            guard !Task.isCancelled, let decoded else { return }
            Self.cache.setObject(decoded, forKey: photo.id as NSUUID)
            image = decoded
        }
    }
}
