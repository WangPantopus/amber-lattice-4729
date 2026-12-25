//
//  ShareLinkSheet.swift
//  Pantopus
//
//  Foundation (I0b) — C3 Share your link. A system share sheet for the owner's
//  booking link: a context overline + pillar dot, a copyable URL with a sky
//  Copy button, share targets, a QR (real, CoreImage), two settings toggles,
//  and a quiet Regenerate. Identity (overline/dot/QR) follows the link's pillar;
//  functional controls stay product sky. A draft banner leads when not live.
//

// swiftlint:disable file_length
import CoreImage.CIFilterBuiltins
import Photos
import SwiftUI
import UIKit

// swiftlint:disable type_body_length

/// Owner booking-link share sheet. Persistence (toggles), system share, and
/// regeneration are wired by the presenting stream via callbacks.
public struct ShareLinkSheet: View {
    private let url: String
    private let theme: SchedulingIdentityTheme
    private let isLive: Bool
    private let showOnProfile: Bool
    private let addToSignature: Bool
    private let onCopy: () -> Void
    private let onShare: () -> Void
    private let onMessages: () -> Void
    private let onEmail: () -> Void
    private let onToggleShowOnProfile: @Sendable (Bool) -> Void
    private let onToggleSignature: @Sendable (Bool) -> Void
    private let onRegenerate: () -> Void
    private let onTurnOnPage: (() -> Void)?

    @State private var copied = false
    @State private var copiedResetTask: Task<Void, Never>?
    @State private var showQR = false
    /// The system's share, opened from the Share tile on a big screen.
    @State private var sharing = false
    @State private var confirmRegenerate = false
    /// Print-resolution QR render, produced once per `url` by `.task(id:)` —
    /// body evaluations must never rasterize (CoreImage work on every state
    /// flip froze layout).
    @State private var qrCG: CGImage?
    /// Photos-denied alert (Save to Photos with photo access switched off).
    @State private var showSaveDenied = false
    /// Transient Save-to-Photos outcome toast (success and failure).
    @State private var saveFeedback: SaveFeedback?
    @State private var saveFeedbackTask: Task<Void, Never>?
    /// The full-screen QR's room and the Duo's fold through it, for its place and size on a big screen.
    @State private var qrScreen: CGSize = .zero
    @State private var qrHinge: PlaceHinge?
    @State private var qrFold: CGRect?
    /// The sheet is wide enough for the code beside its words (the open Duo's).
    @State private var isWideSheet = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The sheet is an iPad's card, which always holds a large code.
    @Environment(\.sheetIsFittedCard) private var isFittedCard

    /// Where the full-screen QR and its words go.
    private enum QRPlacing {
        /// One under the other, as on a phone.
        case stacked
        /// A big screen held sideways: the code on the left, its words beside it, each on its own side of the Duo's
        /// fold.
        case sideBySide(PlaceColumnsSplit)
        /// The Duo half folded like a laptop: the code stands in the upper half, its words lie in the lower one.
        case standing(CGRect)
    }

    private struct SaveFeedback {
        let text: String
        let isError: Bool
    }

    public init(
        url: String,
        theme: SchedulingIdentityTheme,
        isLive: Bool,
        showOnProfile: Bool,
        addToSignature: Bool,
        onCopy: @escaping () -> Void,
        onShare: @escaping () -> Void,
        onMessages: @escaping () -> Void,
        onEmail: @escaping () -> Void,
        onToggleShowOnProfile: @escaping @Sendable (Bool) -> Void,
        onToggleSignature: @escaping @Sendable (Bool) -> Void,
        onRegenerate: @escaping () -> Void,
        onTurnOnPage: (() -> Void)? = nil
    ) {
        self.url = url
        self.theme = theme
        self.isLive = isLive
        self.showOnProfile = showOnProfile
        self.addToSignature = addToSignature
        self.onCopy = onCopy
        self.onShare = onShare
        self.onMessages = onMessages
        self.onEmail = onEmail
        self.onToggleShowOnProfile = onToggleShowOnProfile
        self.onToggleSignature = onToggleSignature
        self.onRegenerate = onRegenerate
        self.onTurnOnPage = onTurnOnPage
    }

    public var body: some View {
        ScrollView {
            // On an iPad whose card holds two columns: the code on the left, the link and what to do with it on the
            // right; elsewhere one column in this order.
            WideColumns {
                if !isLive { draftBanner.schedulingSection(.trailing, order: 0, spacing: 11) }
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    overline
                    urlCard
                    Text("Anyone with this link can book you.")
                        .font(.system(size: 11, weight: .regular))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                .schedulingSection(.trailing, order: 1, spacing: 11, isFirst: isLive)
                shareTargets.schedulingSection(.trailing, order: 2, spacing: 11)
                qrCard.schedulingSection(.leading, order: 3, spacing: 11)
                toggles.schedulingSection(.trailing, order: 4, spacing: 11)
                regenerate.schedulingSection(.trailing, order: 5, spacing: 11)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s5)
        }
        .onGeometryChange(for: Bool.self) { $0.size.width >= Self.codeBesideWordsWidth + 2 * Spacing.s4 } action: {
            isWideSheet = $0
        }
        .background(Theme.Color.appSurface)
        .dismissesOnEscape()
        .accessibilityIdentifier("scheduling.shareLinkSheet")
        .overlay(alignment: .bottom) { copiedToast.besideFold() }
        .task(id: url) { qrCG = Self.qrCGImage(url, size: Self.qrRenderSize) }
        .fullScreenCover(isPresented: $showQR) { qrFullScreen }
        .alert("Regenerate this link?", isPresented: $confirmRegenerate) {
            Button("Cancel", role: .cancel) {}
            Button("Regenerate", role: .destructive, action: onRegenerate)
        } message: {
            Text("The old link stops working. Anyone using it will need the new one.")
        }
    }

    /// Floating green "Link copied" pill toast (design Frame 3).
    @ViewBuilder
    private var copiedToast: some View {
        if copied {
            HStack(spacing: Spacing.s2) {
                Icon(.checkCircle2, size: 15, strokeWidth: 2.4, color: Theme.Color.success)
                Text("Link copied")
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(Theme.Color.success)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.successBg)
            .overlay(
                Capsule().stroke(Theme.Color.success.opacity(0.35), lineWidth: 1)
            )
            .clipShape(Capsule())
            .pantopusShadow(PantopusShadow.md)
            .padding(.bottom, Spacing.s5)
            .transition(.opacity)
        }
    }

    // MARK: - Pieces

    private var draftBanner: some View {
        HStack(alignment: .top, spacing: 9) {
            Icon(.triangleAlert, size: 15, strokeWidth: 2.2, color: Theme.Color.warning)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 5) {
                Text("This page isn't live yet. People can't book until you turn it on.")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let onTurnOnPage {
                    Button(action: onTurnOnPage) {
                        HStack(spacing: 4) {
                            Text("Turn on")
                                .font(.system(size: 11.5, weight: .bold))
                            Icon(.arrowRight, size: 12, strokeWidth: 2.4, color: Theme.Color.warning)
                        }
                        .foregroundStyle(Theme.Color.warning)
                        .pointerHighlightsWords()
                        .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 15)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.warning.opacity(0.4), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private var overline: some View {
        HStack(spacing: Spacing.s2) {
            Circle().fill(theme.accent).frame(width: 8, height: 8)
            Text("\(theme.title) booking link", style: .overline)
                .foregroundStyle(theme.accent)
        }
    }

    private var urlCard: some View {
        HStack(spacing: Spacing.s2) {
            Text(url)
                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .truncationMode(.tail)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                UIPasteboard.general.string = url
                withAnimation(.easeOut(duration: 0.15)) { copied = true }
                // Transient toast (design Frame 3): reset after 1.8s, mirroring
                // SchedulingHubScreen.copyLink(), so repeat copies give feedback.
                copiedResetTask?.cancel()
                copiedResetTask = Task {
                    try? await Task.sleep(for: .seconds(1.8))
                    guard !Task.isCancelled else { return }
                    withAnimation(.easeOut(duration: 0.15)) { copied = false }
                }
                onCopy()
            } label: {
                HStack(spacing: Spacing.s1) {
                    Icon(copied ? .check : .copy, size: 14, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    Text(copied ? "Copied" : "Copy")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(copied ? Theme.Color.successSolid : Theme.Color.primarySolid)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .pantopusShadow(PantopusShadow.md)
                .pointerLift(cornerRadius: 10)
                .hitAreaOnBigScreens(vertical: 5)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(copied ? "Link copied" : "Copy link")
        }
        .padding(.leading, Spacing.s3)
        .padding(.trailing, Spacing.s2)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .pantopusShadow(PantopusShadow.sm)
    }

    private var shareTargets: some View {
        HStack(spacing: Spacing.s2) {
            shareTile(icon: .share, label: "Share") {
                if WideLayout.isBigScreen { sharing = true } else { onShare() }
            }
            .systemShareSheet(isPresented: $sharing) { [url] }
            // A large code in the card has a button of its own for the full screen.
            if !showsLargeCode {
                shareTile(icon: .qrCode, label: "QR code") { showQR = true }
            }
            shareTile(icon: .messageCircle, label: "Messages", action: onMessages)
            shareTile(icon: .mail, label: "Email", action: onEmail)
        }
    }

    private func shareTile(icon: PantopusIcon, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: Spacing.s2) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .fill(Theme.Color.appSurface)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                .stroke(Theme.Color.appBorder, lineWidth: 1)
                        )
                        .frame(width: 52, height: 52)
                        .pantopusShadow(PantopusShadow.sm)
                    Icon(icon, size: 21, strokeWidth: 2, color: Theme.Color.primaryInk)
                }
                Text(label)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            .clickTakesAll()
            .pointerHighlight()
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .accessibilityLabel(label)
    }

    /// The card holds a code to scan at once: an iPad's, and the open Duo's. For what goes with it; the code itself is
    /// picked as the card is laid out (`qrCard`).
    private var showsLargeCode: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && (isFittedCard || isWideSheet)
    }

    /// The least width of the large code beside its words.
    private static let codeBesideWordsWidth: CGFloat = 480

    /// The code to scan, as large as its place allows; a phone's row shows what "Show QR" opens. Picked by the room as
    /// the card is laid out, so the card opens at its own size.
    private var qrCard: some View {
        Group {
            if WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize {
                ViewThatFits(in: .horizontal) {
                    codeBesideWords
                    if isFittedCard { codeOverWords } else { codeRow }
                }
            } else {
                codeRow
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .pantopusShadow(PantopusShadow.sm)
    }

    private var codeRow: some View {
        HStack(spacing: 11) {
            framedCode(side: 32, border: 4)
            codeWords(title: 12.5, line: 10.5, spacing: 1)
            Spacer(minLength: Spacing.s2)
            showQRButton("Show QR", spoken: "Show QR code")
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9)
    }

    /// The whole card's width in one column.
    private var codeBesideWords: some View {
        HStack(spacing: Spacing.s5) {
            framedCode(side: 180, border: 18)
            VStack(alignment: .leading, spacing: Spacing.s4) {
                codeWords(title: 16, line: 13, spacing: 3)
                showQRButton("Full screen", spoken: "Full screen QR code")
            }
            Spacer(minLength: 0)
        }
        .padding(Spacing.s4)
        .frame(minWidth: Self.codeBesideWordsWidth, maxWidth: .infinity)
    }

    /// A column of its own.
    private var codeOverWords: some View {
        VStack(spacing: Spacing.s4) {
            framedCode(side: 220, border: 22)
            codeWords(title: 16, line: 13, spacing: 3, alignment: .center)
            showQRButton("Full screen", spoken: "Full screen QR code")
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity)
    }

    private func framedCode(side: CGFloat, border: CGFloat) -> some View {
        qrImage
            .frame(width: side, height: side)
            .padding(border)
            .background(Color.white)
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func codeWords(
        title: CGFloat,
        line: CGFloat,
        spacing: CGFloat,
        alignment: HorizontalAlignment = .leading
    ) -> some View {
        VStack(alignment: alignment, spacing: spacing) {
            Text("Scan to book")
                .font(.system(size: title, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text("Print it or show it at a desk.")
                .font(.system(size: line, weight: .regular))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
    }

    private func showQRButton(_ title: String, spoken: String) -> some View {
        Button { showQR = true } label: {
            Text(title)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Theme.Color.primary700)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 7)
                .background(Theme.Color.primary50)
                .overlay(
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .stroke(Theme.Color.primary100, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                .pointerLift(cornerRadius: 9)
                .hitAreaOnBigScreens(vertical: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken)
        .accessibilityIdentifier("scheduling.shareLinkSheet.showQR")
    }

    private var toggles: some View {
        VStack(spacing: 0) {
            toggleRow(
                icon: .userRound,
                label: "Show on my profile",
                sub: "People see a Book button on your page.",
                isOn: showOnProfile,
                onChange: onToggleShowOnProfile
            )
            Divider().overlay(Theme.Color.appBorder)
            toggleRow(
                icon: .mail,
                label: "Add to email signature",
                sub: "Appends the link to outgoing mail.",
                isOn: addToSignature,
                onChange: onToggleSignature
            )
        }
        .padding(.horizontal, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .pantopusShadow(PantopusShadow.sm)
    }

    private func toggleRow(
        icon: PantopusIcon,
        label: String,
        sub: String,
        isOn: Bool,
        onChange: @escaping @Sendable (Bool) -> Void
    ) -> some View {
        Toggle(isOn: Binding(get: { isOn }, set: onChange)) {
            HStack(spacing: 11) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(isOn ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken)
                        .frame(width: 30, height: 30)
                    Icon(icon, size: 15, strokeWidth: 2, color: isOn ? Theme.Color.primary600 : Theme.Color.appTextSecondary)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(label)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(sub)
                        .font(.system(size: 10.5, weight: .regular))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .tint(Theme.Color.primary600)
        .padding(.vertical, 9)
    }

    private var regenerate: some View {
        Button { confirmRegenerate = true } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.rotateCcw, size: 14, strokeWidth: 2.2, color: Theme.Color.error)
                Text("Regenerate link")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
            }
            .pointerHighlightsWords()
            .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 14)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .padding(.top, Spacing.s1)
    }

    // MARK: - QR fullscreen

    private var qrFullScreen: some View {
        VStack(spacing: 0) {
            switch qrPlacing {
            case .stacked:
                qrDoneRow
                Spacer()
                VStack(spacing: 0) {
                    overline
                    Spacer().frame(height: 18)
                    qrTile
                    qrWords
                }
                .padding(.horizontal, Spacing.s6)
                Spacer()
                saveToPhotos
                    .padding(.bottom, Spacing.s6)
            case let .sideBySide(sides):
                qrDoneRow
                Spacer(minLength: 0)
                HStack(spacing: sides.trailingX - sides.leadingWidth) {
                    qrTile
                        .frame(width: sides.leadingWidth)
                    qrWordsAndSave
                        .frame(width: sides.trailingWidth)
                }
                Spacer(minLength: 0)
            case let .standing(fold):
                VStack(spacing: 0) {
                    qrDoneRow
                    Spacer(minLength: 0)
                    qrTile
                    Spacer(minLength: 0)
                }
                .frame(height: fold.minY)
                qrWordsAndSave
                    .frame(maxHeight: .infinity)
                    .padding(.top, fold.height)
            }
        }
        // Zero, not the halves' fixed widths, is the least it can be: `qrScreen` is the room given, so the page follows
        // a window that gets narrower (an iPad turned upright).
        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { qrScreen = $0 }
        .readsPlaceHinge($qrHinge)
        .readsActiveFold($qrFold)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { saveFeedbackToast.besideFold() }
        .alert("Allow access to save", isPresented: $showSaveDenied) {
            Button("Open Settings") {
                if let settings = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(settings)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Photos access is off for Pantopus. Turn on \"Add Photos Only\" in Settings to save the QR code.")
        }
    }

    private var qrPlacing: QRPlacing {
        guard WideLayout.isBigScreen else { return .stacked }
        if let qrFold, qrFold.width > qrFold.height, qrFold.minY >= 300, qrScreen.height - qrFold.maxY >= 220 {
            return .standing(qrFold)
        }
        if qrScreen.width > qrScreen.height,
           WideLayout.splits(width: qrScreen.width, dynamicTypeSize: dynamicTypeSize),
           let sides = WideLayout.columns(width: qrScreen.width, hinge: qrHinge) {
            return .sideBySide(sides)
        }
        return .stacked
    }

    /// The code's edge: 184 pt on a phone; on a big screen as large as its place allows, so it scans from across a
    /// counter.
    private var qrEdge: CGFloat {
        let phone: CGFloat = 184
        guard WideLayout.isBigScreen else { return phone }
        // Above the code, Done's row; around it, the screen's margins and the tile's border, a tenth of the code a side.
        let doneRow: CGFloat = 40
        let margins = 2 * Spacing.s6
        let room: CGFloat = switch qrPlacing {
        case .stacked:
            // Done, the title, the link, the hint and Save take about 234 pt of a short window.
            min(min(qrScreen.width, qrScreen.height) * 0.55, (qrScreen.height - 234) / 1.2)
        case let .sideBySide(sides):
            (min(sides.leadingWidth, qrScreen.height - doneRow) - margins) / 1.2
        case let .standing(fold):
            (min(qrScreen.width, fold.minY - doneRow) - margins) / 1.2
        }
        return min(max(phone, room), 600)
    }

    /// The white around the code, which a scanner needs to find it: it grows with a large code.
    private var qrBorder: CGFloat {
        WideLayout.isBigScreen ? max(18, qrEdge / 10) : 18
    }

    private var qrDoneRow: some View {
        HStack {
            Spacer()
            Button { showQR = false } label: {
                Text("Done")
                    .pointerHighlightsWords()
                    .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 13)
            }
            .font(.system(size: 15, weight: .bold))
            .foregroundStyle(Theme.Color.primaryInk)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .closesOnEscape("Done") { showQR = false }
    }

    private var qrTile: some View {
        qrImage
            .frame(width: qrEdge, height: qrEdge)
            .padding(qrBorder)
            .background(Color.white)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl3, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl3, style: .continuous))
            .pantopusShadow(PantopusShadow.xl)
    }

    /// The link and what to do with the code, a little larger on a big screen, where they are read from further away.
    @ViewBuilder
    private var qrWords: some View {
        let isBig = WideLayout.isBigScreen
        Text(url)
            .font(.system(size: isBig ? 17 : 12.5, weight: .semibold, design: .monospaced))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(.top, 22)
        Text("Point a camera here to open the booking page.")
            .font(.system(size: isBig ? 15 : 11.5, weight: .regular))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: isBig ? 260 : 200)
            .padding(.top, 14)
    }

    /// What goes beside or under the code where it has a place of its own.
    private var qrWordsAndSave: some View {
        VStack(spacing: 0) {
            overline
            qrWords
            saveToPhotos
                .padding(.top, Spacing.s6)
        }
        .padding(.horizontal, Spacing.s6)
    }

    private var saveToPhotos: some View {
        Button(action: saveQRToPhotos) {
            HStack(spacing: 7) {
                Icon(.download, size: 15, color: Theme.Color.appTextStrong)
                Text("Save to Photos")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: 11, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            .pantopusShadow(PantopusShadow.sm)
            .pointerLift(cornerRadius: 11)
            .hitAreaOnBigScreens(vertical: Spacing.s1)
        }
        .buttonStyle(.plain)
    }

    /// Transient Save-to-Photos outcome pill (success and failure), floating
    /// above the fullscreen QR's home indicator like the copied toast.
    @ViewBuilder
    private var saveFeedbackToast: some View {
        if let saveFeedback {
            let tint = saveFeedback.isError ? Theme.Color.warning : Theme.Color.success
            HStack(spacing: Spacing.s2) {
                Icon(
                    saveFeedback.isError ? .triangleAlert : .checkCircle2,
                    size: 15,
                    strokeWidth: 2.4,
                    color: tint
                )
                Text(saveFeedback.text)
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(tint)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(saveFeedback.isError ? Theme.Color.warningBg : Theme.Color.successBg)
            .overlay(
                Capsule().stroke(tint.opacity(0.35), lineWidth: 1)
            )
            .clipShape(Capsule())
            .pantopusShadow(PantopusShadow.md)
            .padding(.bottom, Spacing.s5)
            .transition(.opacity)
        }
    }

    /// Renders the booking-link QR at print resolution and writes it to the
    /// user's photo library, requesting add-only authorization first. Denied /
    /// restricted access routes to a Settings alert; both save outcomes flash a
    /// toast (the previous nil-completion `UIImageWriteToSavedPhotosAlbum` was
    /// silently unobservable either way).
    private func saveQRToPhotos() {
        guard let cg = qrCG ?? Self.qrCGImage(url, size: Self.qrRenderSize) else {
            flashSaveFeedback("Couldn't render the QR code", isError: true)
            return
        }
        let image = UIImage(cgImage: cg)
        Task { @MainActor in
            let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
            switch status {
            case .authorized, .limited:
                do {
                    try await PHPhotoLibrary.shared().performChanges {
                        PHAssetChangeRequest.creationRequestForAsset(from: image)
                    }
                    flashSaveFeedback("Saved to Photos", isError: false)
                } catch {
                    flashSaveFeedback("Couldn't save — try again", isError: true)
                }
            case .denied, .restricted:
                showSaveDenied = true
            case .notDetermined:
                break
            @unknown default:
                break
            }
        }
    }

    private func flashSaveFeedback(_ text: String, isError: Bool) {
        withAnimation(.easeOut(duration: 0.15)) { saveFeedback = SaveFeedback(text: text, isError: isError) }
        saveFeedbackTask?.cancel()
        saveFeedbackTask = Task {
            try? await Task.sleep(for: .seconds(1.8))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.15)) { saveFeedback = nil }
        }
    }

    /// The cached QR render (`.task(id: url)`), downscaled per surface with no
    /// interpolation; the sunken placeholder covers the pre-render frame.
    @ViewBuilder
    private var qrImage: some View {
        if let cg = qrCG {
            Image(decorative: cg, scale: 1)
                .interpolation(.none)
                .resizable()
                .scaledToFit()
        } else {
            RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
        }
    }

    /// One shared Metal-backed context — CIContext is documented-expensive and
    /// Apple guidance is create-once/reuse; it is immutable + thread-safe, so
    /// sharing is safe under strict concurrency.
    private nonisolated(unsafe) static let qrContext = CIContext()
    /// Print-resolution edge, reused by both on-screen sizes and Save to Photos.
    private static let qrRenderSize: CGFloat = 1024

    private static func qrCGImage(_ string: String, size: CGFloat) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"
        guard let ciImage = filter.outputImage, ciImage.extent.width > 0 else { return nil }
        let scale = max(size / ciImage.extent.width, 1)
        let scaled = ciImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        return qrContext.createCGImage(scaled, from: scaled.extent)
    }
}

#if DEBUG
#Preview {
    ShareLinkSheet(
        url: "pantopus.com/book/alexkim",
        theme: SchedulingIdentityTheme(.personal),
        isLive: false,
        showOnProfile: true,
        addToSignature: false,
        onCopy: {},
        onShare: {},
        onMessages: {},
        onEmail: {},
        onToggleShowOnProfile: { _ in },
        onToggleSignature: { _ in },
        onRegenerate: {},
        onTurnOnPage: {}
    )
}
#endif
