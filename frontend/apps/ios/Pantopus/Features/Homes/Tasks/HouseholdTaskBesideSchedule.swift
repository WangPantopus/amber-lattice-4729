//
//  HouseholdTaskBesideSchedule.swift
//  Pantopus
//
//  A household task with its repeat schedule past it on a big screen, in place of the schedule's own sheet: from the
//  width that holds a third column beside the list, and on the open iPhone Duo held sideways where the task stands alone,
//  one side of the fold each. Phones, the closed Duo and narrower panes keep the task's page and its sheet.
//

import SwiftUI

struct HouseholdTaskBesideSchedule<Page: View>: View {
    let homeId: String
    let taskId: String
    /// There is a task to show the schedule of, and its sheet isn't open.
    let isOn: Bool
    /// The task as last read: once it changes (done, edited), the schedule is read again.
    let taskVersion: String?
    /// The schedule changed: the task says so too.
    let onChanged: () -> Void
    /// `beside` says whether the schedule stands past the page, or the page has a button for it.
    @ViewBuilder let page: (_ beside: Bool) -> Page

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.besideList) private var besideList
    @Environment(\.householdTaskIsGone) private var isGone
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?
    @State private var schedule: HomeTaskRecurrenceViewModel?

    var body: some View {
        // Picked by device, which a fold doesn't change.
        if WideLayout.mayBeBigScreen {
            split
        } else {
            page(false)
        }
    }

    private var split: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let minimum = ListBesideDetailWidth.minimumDetailWithPanel
        let beside = allowed && isOn && width >= minimum
        let foldGap = beside ? ListBesideDetailWidth.foldGap(in: width, hinge: hinge) : 0
        return HStack(spacing: Spacing.s0) {
            page(beside)
                .frame(width: foldGap > 0 ? hinge?.minX : nil)
                .frame(maxWidth: foldGap > 0 ? nil : .infinity)
            if beside {
                if foldGap > 0 {
                    // Over the Duo's fold: the schedule starts past it.
                    Color.clear.frame(width: foldGap)
                }
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1)
                Group {
                    if let schedule {
                        HomeTaskRecurrenceView(model: schedule, isPane: true, onChanged: onChanged)
                            // Beside the list of tasks, another row asks before what was picked here goes.
                            .hasUnsavedChanges(schedule.holdsUnsavedPicks)
                    } else {
                        Color.clear
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // The two take the screen's whole width, not the reading column's.
        .readableColumnWidens(from: allowed ? minimum : .infinity)
        .onChange(of: beside, initial: true) { _, isBeside in
            if isBeside, schedule == nil { schedule = HomeTaskRecurrenceViewModel(homeId: homeId, taskId: taskId) }
        }
        .onChange(of: isGone) { _, gone in
            // The list keeps an item open for what isn't saved in it; a deleted task has nothing left to save.
            if gone, schedule?.holdsUnsavedPicks == true { besideList?.close() }
        }
        .onChange(of: taskVersion) { before, now in
            // Not the first read, nor after a change made in the schedule itself, which has read this version already.
            guard before != nil, let now, let schedule, schedule.task?.updatedAt != now else { return }
            Task { await schedule.load(keepsPicked: true) }
        }
    }
}
