import SwiftUI

/// One request to join the Home: who asks, the access they have, and the decision. A sheet of its own on phones; beside the
/// queue on a big screen, where the facts and the decision stand side by side once there is room for both.
struct HomeResidencyReviewView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.besideList) private var besideList
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State var model: HomeResidencyReviewViewModel
    /// The decision the queue beside was last told of: reading the review again says it anew.
    @Binding var toldOf: String?
    @State private var visible = false
    /// The pane's width beside the queue.
    @State private var width: CGFloat = 0
    @FocusState private var reasonFocused: Bool

    init(model: HomeResidencyReviewViewModel, toldOf: Binding<String?> = .constant(nil)) {
        _model = State(initialValue: model)
        _toldOf = toldOf
    }

    var body: some View {
        if isOpenedBesideList {
            whileOnScreen(pane)
        } else {
            NavigationStack {
                whileOnScreen(sheetForm)
            }
            .keepsTypedWords(holdsReason)
            .mailClosesOnEscape(dropsWords: holdsReason) {
                model.suspend()
                dismiss()
            }
        }
    }

    /// A reason typed and not sent.
    private var holdsReason: Bool {
        !model.reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var sheetForm: some View {
        Form {
            facts
            decision
        }
        .navigationTitle("Residency review")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close") { model.suspend()
                    dismiss()
                }.accessibilityIdentifier("homeResidencyReview.close")
            }
            ToolbarItem(placement: .confirmationAction) { reloadOrDone }
        }
    }

    /// Beside the queue: its own bar, and the decision past the facts from the width that holds a phone's column of each.
    private var pane: some View {
        let splits = width >= FormColumns.minimumWidth && !dynamicTypeSize.isAccessibilitySize
        return VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s3) {
                Text("Residency review")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s0)
                reloadOrDone
                    .frame(minHeight: 44)
            }
            .padding(.horizontal, Spacing.s5)
            .frame(minHeight: 52)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
            HStack(spacing: Spacing.s0) {
                if splits {
                    Form { facts }
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1)
                }
                // The decision's fields stay in this form through a turn, and with them the cursor.
                Form {
                    if !splits { facts }
                    decision
                }
                // One column in a wide pane keeps a reading width.
                .contentMargins(.horizontal, !splits && width > 712 ? (width - 672) / 2 : nil, for: .scrollContent)
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        }
        .onChange(of: model.receipt == nil ? nil : model.pending?.requestId) { _, decided in
            // Decided: the request leaves the queue; this page keeps saying so until Done.
            guard let decided, decided != toldOf else { return }
            toldOf = decided
            besideList?.itemChanged()
        }
        // Another request, a tab or Back asks before it throws the reason away.
        .hasUnsavedChanges(holdsReason)
    }

    /// The read when it shows, and nothing of it kept once it doesn't.
    private func whileOnScreen(_ page: some View) -> some View {
        page
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("homeResidencyReview")
            .task { visible = true
                guard isOpenedBesideList else { return await model.open() }
                await model.openAfterPrevious(goingOnFrom: toldOf)
                if model.isCurrent, model.review != nil, model.pending == nil { toldOf = nil }
            }
            .onDisappear { visible = false
                retire()
            }
            .onChange(of: scenePhase) { _, phase in
                guard visible else { return }
                if phase == .active { Task { await model.open() } } else { retire() }
            }
            .onChange(of: model.isCurrent) { _, current in if !current { retire() } }
    }

    @ViewBuilder private var reloadOrDone: some View {
        if reasonFocused {
            Button("Done") { reasonFocused = false }.accessibilityIdentifier("homeResidencyReview.keyboardDone")
        } else {
            Button("Reload") { Task { await model.open() } }
                .disabled(model.isWorking || model.isGoingOn || !model.isCurrent)
                .accessibilityLabel("Reload")
                .accessibilityIdentifier("homeResidencyReview.reload")
        }
    }

    @ViewBuilder private var facts: some View {
        if !model.isCurrent {
            Text("Your account changed. Close this and open it again to continue.")
        } else {
            Text("Check who’s asking to join and the access they have now, then approve or reject.")
            if model.isWorking || model.isGoingOn {
                ProgressView("Loading…").accessibilityIdentifier("homeResidencyReview.loading")
            }
            if let error = model.error {
                Text(error).foregroundStyle(Theme.Color.error).accessibilityIdentifier("homeResidencyReview.error")
            }
            if let review = model.review, !model.isGoingOn {
                currentClaim(review)
                currentMembership(review)
            } else if model.opened, model.error == nil, !model.isWorking, !model.isGoingOn {
                Text("Nothing to finish here. Choose a request to review.")
                    .accessibilityIdentifier("homeResidencyReview.empty")
            }
        }
    }

    @ViewBuilder private var decision: some View {
        if model.isCurrent, model.review != nil, !model.isGoingOn {
            if let pending = model.pending {
                recovery(pending)
            } else if model.showsDecisionForm {
                controls
            } else if !model.isWorking {
                Text(model.unavailableDecisionMessage)
                    .accessibilityIdentifier("homeResidencyReview.noPendingClaim")
            }
        }
    }

    private func retire() {
        reasonFocused = false
        model.suspend()
    }

    private func currentClaim(_ review: HomeResidencyCurrentReview) -> some View {
        Section("Request") {
            if let claimant = model.claimant { Text(claimant).font(.headline) }
            Text("Reference: \(review.claimId.suffix(8))").font(.caption)
            Text("Status: \(claimStatus(review.claim["status"]))").accessibilityIdentifier("homeResidencyReview.claimStatus")
            Text("Asked to join as: \(joinedAs(review.claim["claimed_role"]))")
            if let address = review.claim["claimed_address"]?.stringValue { Text("Address: \(address)") }
            if let note = review.claim["review_note"]?.stringValue, !note.isEmpty { Text("Note: \(note)") }
            if model.pending != nil { Text("Above is how the request looks now. Your saved decision is below.").font(.caption) }
        }
    }

    private func currentMembership(_ review: HomeResidencyCurrentReview) -> some View {
        Section("Their access now") {
            if let occupancy = review.occupancy {
                Text("Membership: \(occupancy["is_active"] == .bool(true) ? "Active" : "Ended")")
                    .accessibilityIdentifier("homeResidencyReview.membershipStatus")
                Text("Role: \(roleLabel(occupancy["role_base"] == .null ? occupancy["role"] : occupancy["role_base"]))")
                Text("Age group: \(words(occupancy["age_band"]))")
                Text("Verification: \(verification(review))")
                ForEach(["start_at", "end_at", "access_start_at", "access_end_at", "verification_expires_at"], id: \.self) { key in
                    LabeledContent(dateTitle(key), value: dateLabel(occupancy[key]))
                }
                Text("What they can do also depends on these dates and their permissions.").font(.caption)
            } else { Text("They don’t have access to this Home yet.") }
        }
    }

    private var rejectionEffect: String {
        if model.review?.onProbation == true {
            return "They’re on probation, so rejecting also ends their membership here, and they can’t ask again. "
                + "If they prove the address by mail, Pantopus reviews it."
        }
        if model.review?.provedByMail == true {
            return "They proved this address by mail, so if you reject, Pantopus reviews their proof and decides. "
                + "They have no access until then."
        }
        return "Rejecting declines this request. It doesn’t change anyone’s current access."
    }

    private var controls: some View {
        Section("Your decision") {
            Picker("Your decision", selection: $model.action) {
                ForEach(HomeResidencyDecision.allCases, id: \.self) { Text($0.label).tag($0) }
            }.accessibilityIdentifier("homeResidencyReview.action")
            if model.action == .approve {
                Text("Approving lets them into this Home with the role you choose. It doesn’t make them an owner.")
                    .font(.caption)
                Picker("Their role", selection: $model.role) {
                    ForEach(HomeResidencyReviewRole.allCases, id: \.self) { Text($0.label).tag($0) }
                }.accessibilityIdentifier("homeResidencyReview.role")
            } else {
                Text(rejectionEffect).font(.caption)
                Text("Reason for rejection (optional)").font(.caption)
                TextField("Reason for rejection (optional)", text: $model.reason, axis: .vertical)
                    .lineLimit(3...8)
                    .focused($reasonFocused)
                    .accessibilityIdentifier("homeResidencyReview.reason")
                    .typesInFieldOnTap(reach: Spacing.s2)
                Text("\(model.reason.utf16.count)/2000").font(.caption)
            }
            Toggle("I’ve checked this request and my decision.", isOn: $model.reviewed)
                .accessibilityIdentifier("homeResidencyReview.reviewed")
            Button("Save decision") { reasonFocused = false
                Task { await model.submit() }
            }.disabled(!model.canSubmit).accessibilityIdentifier("homeResidencyReview.submit")
        }.disabled(!model.canDecide)
    }

    private func recovery(_ pending: PendingHomeResidencyReview) -> some View {
        Section(model.receipt != nil ? "Decision saved" : "Check your last decision") {
            Text("You chose: \(pending.action.label)")
            if let role = pending.role { Text("Role: \(role.label)") }
            if let reason = pending.reason, !reason.isEmpty { Text("Reason: \(reason)") }
            if let receipt = model.receipt {
                Text("Saved \(dateLabel(.string(receipt.recordedAt)))")
                Text(pending.action == .approve ? "You approved this request." : "You rejected this request.")
            } else {
                Text("We couldn’t confirm your decision went through. Try again; it won’t be applied twice.")
                    .font(.caption)
            }
            if model.isRecoveringAnotherClaim { Text("Finish this before reviewing another request.").font(.caption) }
            if model.canRetry {
                Button(model.receipt != nil ? "Save again" : "Try again") { Task { await model.retry() } }
                    .accessibilityIdentifier("homeResidencyReview.retry")
            }
            if model.canAcknowledge {
                Button(pending.receipt != nil ? "Done" : "Start over") {
                    // A decision left over from another request: this one is reviewed next.
                    let isDone = pending.receipt != nil && !model.isRecoveringAnotherClaim
                    Task {
                        await model.acknowledge()
                        // Beside the queue the next request takes its place.
                        if isDone, model.pending == nil, model.error == nil { besideList?.close() }
                    }
                }
                .accessibilityIdentifier("homeResidencyReview.acknowledge")
            }
        }
    }

    private func words(_ value: JSONValue?) -> String {
        (value?.stringValue ?? "Not given").replacingOccurrences(of: "_", with: " ")
    }

    private func claimStatus(_ value: JSONValue?) -> String {
        switch value?.stringValue {
        case "pending": "Waiting for your decision"
        case "verified": "Approved"
        case "rejected": "Rejected"
        default: words(value)
        }
    }

    private func joinedAs(_ value: JSONValue?) -> String {
        switch value?.stringValue {
        case "household", "member": "Household member"
        case "renter", "tenant": "Renter"
        default: words(value)
        }
    }

    private func roleLabel(_ value: JSONValue?) -> String {
        value?.stringValue.flatMap(HomeResidencyReviewRole.init(rawValue:))?.label ?? words(value)
    }

    private func verification(_ review: HomeResidencyCurrentReview) -> String {
        if review.onProbation { return "On probation (nobody answered their request in 7 days)" }
        let value = review.occupancy?["verification_status"]
        return switch value?.stringValue {
        case "verified": "Verified"
        case "pending_approval": "Waiting for approval"
        case "pending_postcard": "Waiting for a postcard"
        case "provisional_bootstrap", "provisional": "Provisional"
        case "moved_out": "Left this Home"
        case "inactive": "Removed"
        case "suspended_challenged": "Suspended after a household no"
        default: words(value)
        }
    }

    private func dateTitle(_ key: String) -> String {
        [
            "start_at": "Membership starts",
            "end_at": "Membership ends",
            "access_start_at": "Access starts",
            "access_end_at": "Access ends",
            "verification_expires_at": "Verification expires"
        ][key] ?? key
    }

    private func dateLabel(_ value: JSONValue?) -> String {
        guard let value = value?.stringValue else { return "Not set" }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = formatter.date(from: value)
        if date == nil { formatter.formatOptions = [.withInternetDateTime]
            date = formatter.date(from: value)
        }
        return date?.formatted(date: .abbreviated, time: .shortened) ?? "Unavailable"
    }
}
