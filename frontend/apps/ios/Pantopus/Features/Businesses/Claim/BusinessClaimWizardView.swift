//
//  BusinessClaimWizardView.swift
//  Pantopus
//
//  The find-and-claim steps (K1–K6) in the create wizard's own shell and
//  business violet. `CreateBusinessWizardView` shows it while
//  `business_claim` is on; the claim banner opens it for an existing page.
//

import SwiftUI

struct BusinessClaimWizardView: View {
    @Bindable var model: BusinessClaimModel
    let onEvent: (ClaimOutboundEvent) -> Void

    var body: some View {
        ScrollViewReader { proxy in
            WizardShell(model: model, identity: .business, scrollResetID: model.step) {
                switch model.step {
                case .find: ClaimFindStep(model: model)
                case .isThisYou: ClaimIsThisYouStep(model: model)
                case .prove: ClaimProveStep(model: model)
                case .otherWays: ClaimOtherWaysStep(model: model)
                case .confirm: ClaimConfirmStep(model: model)
                }
            }
            .livePreview { BusinessClaimPreview(model: model) }
            // A refused Publish is said under the page; bring it into view and read it out.
            .onChange(of: model.saveFailure) { _, failure in
                guard let failure else { return }
                Task { @MainActor in
                    withAnimation { proxy.scrollTo(ClaimConfirmStep.saveFailureID, anchor: .bottom) }
                    AccessibilityNotification.Announcement(failure).post()
                }
            }
            // Every other refusal sits right under what it refuses; on a code step a taller refusal can push "Send it
            // again" behind the sticky button while the keypad is up, so bring it into view and read the refusal out.
            .onChange(of: model.refusal) { _, refusal in
                guard let refusal else { return }
                Task { @MainActor in
                    if model.step == .prove {
                        let target = model.showsResendRow ? ClaimProveStep.resendRowID : ClaimProveStep.refusalID
                        withAnimation { proxy.scrollTo(target, anchor: .bottom) }
                    }
                    AccessibilityNotification.Announcement(refusal.message).post()
                }
            }
            .onChange(of: model.pendingEvent) { _, event in
                guard let event else { return }
                model.acknowledgeEvent()
                onEvent(event)
            }
            .task { await model.loadArea() }
            .accessibilityIdentifier("businessClaimWizard")
        }
    }
}
