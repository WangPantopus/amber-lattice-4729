//
//  RoundRobinAssignmentSheet.swift
//  Pantopus
//
//  G1 Round-Robin Assignment (Stream I13) — bottom sheet on the Business violet
//  pillar. Matches `roundrobin-frames.jsx` (default / loading / none-selected /
//  single-member). CTA stays product sky. Tokens only.
//

import SwiftUI

struct RoundRobinAssignmentSheet: View {
    @State private var model: RoundRobinAssignmentViewModel
    let onClose: () -> Void

    // Drag-to-reorder state for Priority mode grip handles.
    @State private var dragPickId: String?
    @State private var dragOffset: CGFloat = 0

    init(owner: SchedulingOwner, eventTypeId: String, client: SchedulingClient = .shared, onClose: @escaping () -> Void) {
        _model = State(wrappedValue: RoundRobinAssignmentViewModel(owner: owner, eventTypeId: eventTypeId, client: client))
        self.onClose = onClose
    }

    /// On a big screen neither Esc nor a tap beside the card drops what was changed; the ✕ does.
    private var holdsChanges: Bool {
        WideLayout.isBigScreen && !model.isUntouched
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            BizSheetHeader(
                title: "Assign bookings",
                subhead: "New bookings rotate across the members you pick.",
                escCloses: !holdsChanges && !model.isSaving,
                closeWaits: model.isSaving,
                onClose: onClose
            )
            content
            if case .ready = model.phase {
                BizSheetFooter {
                    BizPrimaryButton(
                        title: model.isSaving ? "Saving" : "Done",
                        isSaving: model.isSaving,
                        isDisabled: model.doneDisabled
                    ) { Task { if await model.save() { onClose() } } }
                }
            }
        }
        .background(Theme.Color.appBg)
        // A page's width on an iPad, so the members stand beside the rule; as tall as what it holds.
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
        // While it is being saved it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(holdsChanges, isBusy: model.isSaving)
        .task { await model.load() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading: loadingBody
        case .ready: readyBody
        case let .error(message): errorBody(message)
        }
    }

    private var readyBody: some View {
        ScrollView {
            // Where the card holds two phone-wide columns: the rule and what it does on the left, the members it goes
            // round on the right; elsewhere one column in this order.
            WideColumns {
                ruleCard(.balanced, name: "Balanced", desc: "Spread bookings by weight", icon: .scale)
                    .schedulingSection(.leading, order: 0, spacing: Spacing.s2)
                ruleCard(.priority, name: "Priority order", desc: "Fill the top of the list first", icon: .listOrdered)
                    .schedulingSection(.leading, order: 1, spacing: Spacing.s2)
                ruleCard(.strict, name: "Strict round-robin", desc: "One each, strictly in turn", icon: .arrowsRepeat)
                    .schedulingSection(.leading, order: 2, spacing: Spacing.s2)

                BizOverline(text: "Bookable members", color: Theme.Color.appTextSecondary)
                    .schedulingSection(.trailing, order: 3, spacing: Spacing.s2 + Spacing.s2)

                if model.checkedCount == 0 {
                    BizNote(tone: .warning, icon: .alertTriangle, text: "Pick at least one member to take bookings.")
                        .schedulingSection(.trailing, order: 4, spacing: Spacing.s2)
                }

                BizCard {
                    VStack(spacing: Spacing.s0) {
                        ForEach(Array(model.picks.enumerated()), id: \.element.id) { idx, pick in
                            seatRow(pick)
                            if idx < model.picks.count - 1 { BizRowDivider() }
                        }
                    }
                }
                .schedulingSection(.trailing, order: 5, spacing: Spacing.s2)

                if model.isSingleMember {
                    BizNote(
                        tone: .biz,
                        icon: .info,
                        text: "Rotation needs two or more members. Bookings go to \(model.firstCheckedName ?? "this member") for now."
                    )
                    .schedulingSection(.leading, order: 6, spacing: Spacing.s2)
                } else if model.checkedCount >= 2 {
                    BizNote(
                        tone: .biz,
                        icon: .arrowsRepeat,
                        text: "New bookings rotate across \(model.checkedCount) members, weighted by your settings."
                    )
                    .schedulingSection(.leading, order: 6, spacing: Spacing.s2)
                }

                if let saveError = model.saveError {
                    BizNote(tone: .error, icon: .alertTriangle, text: saveError)
                        .schedulingSection(.trailing, order: 7, spacing: Spacing.s2)
                }
            }
            .wideColumnsMargins()
            .padding(.top, Spacing.s1)
            .padding(.bottom, Spacing.s2 + Spacing.s2)
        }
    }

    private func ruleCard(_ rule: RoundRobinAssignmentViewModel.Rule, name: String, desc: String, icon: PantopusIcon) -> some View {
        let selected = model.selectedRule == rule
        return Button { model.selectRule(rule) } label: {
            HStack(spacing: 11) {
                ZStack {
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .fill(selected ? Theme.Color.appSurface : Theme.Color.appSurfaceSunken)
                    Icon(icon, size: 16, color: selected ? Theme.Color.business : Theme.Color.appTextSecondary)
                }
                .frame(width: 32, height: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.Color.appText)
                    Text(desc).font(.system(size: 11)).foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                ZStack {
                    Circle().stroke(selected ? Color.clear : Theme.Color.appBorderStrong, lineWidth: 1.5)
                    if selected {
                        Circle().fill(Theme.Color.businessSolid)
                        Icon(.check, size: 12, strokeWidth: 3.2, color: Theme.Color.appTextInverse)
                    }
                }
                .frame(width: 20, height: 20)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 11)
            .background(selected ? Theme.Color.businessBg : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(selected ? Theme.Color.business : Theme.Color.appBorder, lineWidth: selected ? 1.5 : 1)
            )
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isSelected, .isButton] : .isButton)
    }

    private func seatRow(_ pick: RoundRobinAssignmentViewModel.Pick) -> some View {
        HStack(spacing: 11) {
            // On a big screen the whole row picks someone, up to their own controls; on a phone the box does.
            Button { model.toggle(pick.id) } label: {
                HStack(spacing: 11) {
                    BizCheckbox(on: pick.checked)
                    BizAvatar(name: pick.name, tintKey: pick.id, imageURL: pick.avatarURL, size: 34)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(pick.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.Color.appText).lineLimit(1)
                        // Design hardcodes this sub-line for every seat (roundrobin-frames.jsx
                        // SeatRow); the member's job title is never surfaced here.
                        Text("Uses personal availability")
                            .font(.system(size: 10.5)).foregroundStyle(Theme.Color.appTextSecondary).lineLimit(1)
                    }
                    Spacer(minLength: Spacing.s2)
                }
                // Reaches into the row's own padding; the row stays as tall as it was.
                .padding(.vertical, Spacing.s3)
                .contentShape(BizPickArea(whole: WideLayout.isBigScreen))
                .marginRowPointer(edges: hasControls(pick) ? .leading : .horizontal)
                .padding(.vertical, -Spacing.s3)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(pick.checked ? .isSelected : [])
            trailing(pick)
        }
        .padding(.vertical, Spacing.s3)
        .opacity(pick.checked ? 1 : 0.55)
    }

    /// Someone's stepper or grip stands at the end of their row. Design's single-member frame passes `hideTrailing`:
    /// with one member there's nothing to weight or reorder, so none renders.
    private func hasControls(_ pick: RoundRobinAssignmentViewModel.Pick) -> Bool {
        pick.checked && !model.isSingleMember && model.selectedRule != .strict
    }

    @ViewBuilder
    private func trailing(_ pick: RoundRobinAssignmentViewModel.Pick) -> some View {
        if hasControls(pick) {
            switch model.selectedRule {
            case .balanced:
                BizStepper(
                    value: pick.weight,
                    accent: Theme.Color.business,
                    prefix: "×",
                    canDecrement: pick.weight > 1,
                    canIncrement: pick.weight < 9,
                    onDecrement: { model.decrementWeight(pick.id) },
                    onIncrement: { model.incrementWeight(pick.id) }
                )
            case .priority:
                // Design (roundrobin-frames.jsx:127) shows a raw grip-vertical
                // icon implying drag-to-reorder. We use a DragGesture on the
                // handle; steps are computed from drag distance vs. row height.
                // Accessibility fallback via accessibilityAction.
                Icon(.gripVertical, size: 20, color: dragPickId == pick.id ? Theme.Color.business : Theme.Color.appTextMuted)
                    .frame(width: 30, height: 44) // generous hit area
                    .contentShape(Rectangle())
                    .highPriorityGesture(
                        DragGesture(minimumDistance: 8, coordinateSpace: .local)
                            .onChanged { value in
                                if dragPickId == nil { dragPickId = pick.id }
                                dragOffset = value.translation.height
                            }
                            .onEnded { value in
                                let rowHeight: CGFloat = 54
                                let steps = Int((value.translation.height / rowHeight).rounded())
                                if steps > 0 {
                                    for _ in 0..<steps {
                                        model.moveDown(pick.id)
                                    }
                                } else if steps < 0 {
                                    for _ in 0..<(-steps) {
                                        model.moveUp(pick.id)
                                    }
                                }
                                dragPickId = nil
                                dragOffset = 0
                            }
                    )
                    .accessibilityLabel("Reorder \(pick.name)")
                    .accessibilityAction(named: "Move up") { model.moveUp(pick.id) }
                    .accessibilityAction(named: "Move down") { model.moveDown(pick.id) }
            case .strict:
                EmptyView()
            }
        }
    }

    private var loadingBody: some View {
        ScrollView {
            WideColumns {
                ForEach(0..<3, id: \.self) { index in
                    Shimmer(height: 56, cornerRadius: Radii.xl)
                        .schedulingSection(.leading, order: index, spacing: Spacing.s2)
                }
                BizOverline(text: "Bookable members", color: Theme.Color.appTextSecondary)
                    .schedulingSection(.trailing, order: 3, spacing: Spacing.s2 + Spacing.s2)
                BizCard {
                    VStack(spacing: Spacing.s0) {
                        ForEach(0..<4, id: \.self) { idx in
                            BizShimmerRow(showCheckbox: true, showTrailingPill: true)
                            if idx < 3 { BizRowDivider() }
                        }
                    }
                }
                .schedulingSection(.trailing, order: 4, spacing: Spacing.s2)
            }
            .wideColumnsMargins()
            .padding(.top, Spacing.s1)
        }
    }

    private func errorBody(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.cloudOff, size: 28, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 240)
            Button { Task { await model.load() } } label: {
                Text("Try again")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s2)
                    .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                    .pointerClickArea()
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            Spacer()
        }
        .centeredClearOfFold()
        .padding(.horizontal, Spacing.s8)
    }
}
