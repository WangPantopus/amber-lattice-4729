//
//  QuoteJobCard.swift
//  Pantopus
//
//  Under a quote's visit that was unscheduled, on its customer's booking page
//  (business Wave C follow-up, decision 1): the job is still on, in the
//  server's words, and its Cancel job, confirmed with what comes back.
//

import SwiftUI

struct QuoteJobCard: View {
    @Bindable var viewModel: InviteeManageBookingViewModel

    var body: some View {
        if let job = viewModel.quoteJob, job.visitText != nil || job.cancelJob || viewModel.quoteJobRefusal != nil {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let text = job.visitText {
                    Text(text)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("scheduling.inviteeManageBooking.quoteJob.visitText")
                }
                if job.cancelJob {
                    GhostButton(title: buttonTitle(job), isEnabled: !viewModel.cancellingJob) {
                        if viewModel.quoteJobRefusal?.triesAgain == true {
                            await viewModel.cancelQuoteJob()
                        } else {
                            viewModel.asksCancelJob = true
                        }
                    }
                    .accessibilityIdentifier("scheduling.inviteeManageBooking.quoteJob.cancel")
                }
                if let refusal = viewModel.quoteJobRefusal {
                    Text(RefundSupport.linking(refusal.text, url: refusal.supportUrl))
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("scheduling.inviteeManageBooking.quoteJob.error")
                }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .fill(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                    )
            )
            .alert("\(job.cancelJobText ?? "Cancel job")?", isPresented: $viewModel.asksCancelJob) {
                Button(job.cancelJobText ?? "Cancel job", role: .destructive) { Task { await viewModel.cancelQuoteJob() } }
                Button("Not now", role: .cancel) {}
            } message: {
                if let text = job.cancelText { Text(text) }
            }
            .opensSupportMail()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("scheduling.inviteeManageBooking.quoteJob")
        }
    }

    /// The server's words; "Try again" after a refund that hadn't gone through.
    private func buttonTitle(_ job: ManageQuoteJobDTO) -> String {
        viewModel.quoteJobRefusal?.triesAgain == true ? "Try again" : job.cancelJobText ?? "Cancel job"
    }
}
