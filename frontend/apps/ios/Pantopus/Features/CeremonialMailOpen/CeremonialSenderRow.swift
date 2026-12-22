//
//  CeremonialSenderRow.swift
//  Pantopus
//
//  Who a ceremonial letter is from, with its postmark: at the top of the
//  letter, or in the panel beside it on an iPad page wide enough.
//

import SwiftUI

struct CeremonialSenderRow: View {
    let letter: CeremonialMailLetter

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            ZStack(alignment: .bottomTrailing) {
                Circle()
                    .fill(
                        LinearGradient(
                            colors: [
                                Color(red: 194 / 255, green: 146 / 255, blue: 48 / 255),
                                Color(red: 122 / 255, green: 79 / 255, blue: 27 / 255)
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 44, height: 44)
                    .overlay(Circle().stroke(Color.white.opacity(0.55), lineWidth: 2))
                Text(String(letter.sender.displayName.prefix(1)))
                    .font(.system(size: 18, weight: .medium, design: .serif))
                    .foregroundColor(.white)
                Icon(.check, size: 8, color: .white)
                    .frame(width: 16, height: 16)
                    .background(Theme.Color.successSolid)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(letter.stationery.paperColor, lineWidth: 2))
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(letter.sender.displayName)
                    .font(.system(size: 14, weight: .semibold, design: .serif))
                Text("· \(letter.sender.trustLabel ?? "Ceremonial") ·".uppercased())
                    .font(.system(size: 9, weight: .bold))
                    .tracking(1.2)
                    .foregroundStyle(letter.ink.color.opacity(0.7))
            }
            Spacer()
            postmark
        }
    }

    private var postmark: some View {
        VStack(spacing: 2) {
            Text("PANTOPUS")
                .font(.system(size: 6, weight: .bold))
                .tracking(1.5)
            Text(receivedDay ?? "·")
                .font(.system(size: 18, weight: .semibold, design: .serif))
            Text("POST")
                .font(.system(size: 6, weight: .bold))
                .tracking(1.2)
        }
        .foregroundStyle(letter.seal.color)
        .frame(width: 56, height: 56)
        .overlay(
            Circle()
                .stroke(letter.seal.color, style: StrokeStyle(lineWidth: 1.2, dash: [3, 2.5]))
                .opacity(0.85)
        )
        .overlay(
            Circle()
                .stroke(letter.seal.color, lineWidth: 0.8)
                .padding(6)
                .opacity(0.7)
        )
        .rotationEffect(.degrees(-8))
    }

    private var receivedDay: String? {
        guard let iso = letter.receivedAt,
              let date = ISO8601DateFormatter().date(from: iso) else { return nil }
        let formatter = DateFormatter()
        formatter.dateFormat = "d"
        return formatter.string(from: date)
    }
}
