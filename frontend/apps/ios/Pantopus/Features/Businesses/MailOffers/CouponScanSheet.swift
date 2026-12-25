//
//  CouponScanSheet.swift
//  Pantopus
//
//  "Scan coupon" (Wave E, Surface 3), opened from the owner dashboard's header by anyone on the team who serves
//  customers. The camera reads the customer's Pantopus QR (the same reader as the Wi-Fi QR scanner; compiled out in
//  the simulator, where the code is typed), then the coupon is shown for a last check before it is used up. The
//  check and the result screens live in `CouponScanResultViews.swift`.
//

import AVFoundation
import SwiftUI

@MainActor
struct CouponScanSheet: View {
    @State private var viewModel: CouponScanViewModel
    @State private var authorization = AVCaptureDevice.authorizationStatus(for: .video)
    @Environment(\.dismiss) private var dismiss

    private let businessName: String

    init(businessId: String, businessName: String) {
        _viewModel = State(initialValue: CouponScanViewModel(businessId: businessId))
        self.businessName = businessName
    }

    private var isSimulator: Bool {
        #if targetEnvironment(simulator)
        true
        #else
        false
        #endif
    }

    private var isLive: Bool {
        authorization == .authorized && !isSimulator
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            switch viewModel.phase {
            case .entry:
                entry
            case let .confirming(coupon):
                CouponScanConfirmView(viewModel: viewModel, coupon: coupon)
            case let .redeemed(result):
                CouponScanResultView(
                    style: .success,
                    title: result.headline,
                    detail: "This coupon is used up and can\u{2019}t be redeemed again.",
                    primaryTitle: "Scan another",
                    primaryIdentifier: "couponScan.scanAnother",
                    onPrimary: { viewModel.reset() },
                    onDone: { dismiss() }
                )
            case let .refused(refusal):
                CouponScanResultView(
                    style: refusal.tone == .warning ? .warning : .error,
                    title: refusal.title,
                    detail: refusal.detail,
                    primaryTitle: "Try again",
                    primaryIdentifier: "couponScan.tryAgain",
                    onPrimary: { viewModel.reset() },
                    onDone: { dismiss() }
                )
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("couponScan.sheet")
        // Close drops a typed code without asking, so Esc is Close only while nothing is typed. No key redeems.
        // While the coupon is being used it stays, on a phone too: only it says whether that worked.
        .keepsTypedWords(!viewModel.closesFreely, isBusy: viewModel.isRedeeming)
        .closesOnEscape(enabled: viewModel.closesFreely) { dismiss() }
        .task { await requestCameraIfNeeded() }
        .onChange(of: viewModel.codeText) { _, _ in viewModel.tidyCode() }
        .onChange(of: viewModel.subtotalText) { _, _ in viewModel.subtotalChanged() }
        .presentationSizingPageOnIPad()
    }

    private var header: some View {
        HStack(spacing: Spacing.s2) {
            Button { dismiss() } label: {
                Icon(.x, size: 20, color: Theme.Color.appText)
                    .frame(width: 40, height: 40)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(viewModel.isRedeeming)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("couponScan.close")
            VStack(spacing: 1) {
                Text("Scan coupon")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(businessName)
                    .scaledFont(11.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Color.clear.frame(width: 40, height: 40)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    // MARK: - Camera and code

    private var entry: some View {
        ScrollView {
            // On a wide sheet the camera and the typed code sit side by side; elsewhere the code is under the camera.
            WideColumns {
                viewfinder
                    .placeColumn(.leading, order: 0)
                codeEntry
                    // In one column the gap under the camera; beside it, level with its top.
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
    }

    private var viewfinder: some View {
        ZStack {
            Color.black
            if isLive {
                #if !targetEnvironment(simulator)
                WifiQRScannerPreview(isPaused: viewModel.cameraPaused) { payload in
                    Task { @MainActor in await viewModel.scanned(payload) }
                }
                #endif
            } else {
                VStack(spacing: Spacing.s2) {
                    Icon(.camera, size: 28, color: Theme.Color.appTextInverse.opacity(0.55))
                        .accessibilityHidden(true)
                    Text(cameraPlaceholder)
                        .scaledFont(13)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(Theme.Color.appTextInverse.opacity(0.8))
                        .padding(.horizontal, Spacing.s5)
                        .accessibilityIdentifier("couponScan.cameraUnavailable")
                }
            }
            if isLive {
                VStack {
                    Spacer()
                    Text(viewModel.isLooking ? "Checking\u{2026}" : "Point the camera at the customer\u{2019}s Pantopus QR")
                        .scaledFont(12.5, weight: .medium)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(Spacing.s3)
                        .frame(maxWidth: .infinity)
                        .background(Color.black.opacity(0.55))
                        .accessibilityIdentifier("couponScan.cameraHint")
                }
            }
        }
        .frame(maxWidth: .infinity)
        .frame(height: 280)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        // White words on the black viewfinder in both appearances.
        .environment(\.colorScheme, .light)
    }

    private var cameraPlaceholder: String {
        switch authorization {
        case .denied, .restricted:
            "Camera access is off. Turn it on in Settings, or type the code instead."
        default:
            "The camera isn\u{2019}t available here. Type the code instead."
        }
    }

    private var codeEntry: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Or type the code")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            TextField("BO-7K9M-2P4X", text: $viewModel.codeText)
                .font(.system(size: 18, weight: .semibold, design: .monospaced))
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { Task { await viewModel.lookUp() } }
                .accessibilityLabel("Coupon code")
                .accessibilityIdentifier("couponScan.codeField")
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 50)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
            PrimaryButton(title: "Look up", isLoading: viewModel.isLooking, isEnabled: viewModel.canLookUp) {
                Keyboard.close()
                await viewModel.lookUp()
            }
            .accessibilityIdentifier("couponScan.lookUp")
        }
    }

    private func requestCameraIfNeeded() async {
        guard !isSimulator, authorization == .notDetermined else { return }
        let granted = await AVCaptureDevice.requestAccess(for: .video)
        authorization = granted ? .authorized : .denied
    }
}
