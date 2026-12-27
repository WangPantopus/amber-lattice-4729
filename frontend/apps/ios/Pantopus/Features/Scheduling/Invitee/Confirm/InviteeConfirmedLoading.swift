//
//  InviteeConfirmedLoading.swift
//  Pantopus
//
//  The booking confirmation (D3) while it loads: the badge and the booking's card where the page will have them.
//

import SwiftUI

struct InviteeConfirmedLoading: View {
    var body: some View {
        Group {
            if WideLayout.isBigScreen {
                // In the columns the page arrives in: the news, then the booking.
                ScrollView {
                    WideColumns {
                        VStack(spacing: Spacing.s4) {
                            Shimmer(width: 104, height: 104, cornerRadius: Radii.pill)
                            Shimmer(width: 160, height: 18)
                        }
                        .padding(.top, Spacing.s2)
                        .schedulingSection(.leading, order: 0, alignment: .center)
                        Shimmer(height: 180, cornerRadius: Radii.xl).schedulingSection(.trailing, order: 1)
                    }
                    .wideColumnsMargins()
                    .padding(.vertical, Spacing.s2)
                }
            } else {
                VStack(spacing: Spacing.s4) {
                    Spacer()
                    Shimmer(width: 104, height: 104, cornerRadius: Radii.pill)
                    Shimmer(width: 160, height: 18)
                    Shimmer(height: 120, cornerRadius: Radii.xl).padding(.horizontal, Spacing.s4)
                    Spacer()
                }
                .centeredClearOfFold()
            }
        }
        .accessibilityLabel("Loading confirmation")
    }
}
