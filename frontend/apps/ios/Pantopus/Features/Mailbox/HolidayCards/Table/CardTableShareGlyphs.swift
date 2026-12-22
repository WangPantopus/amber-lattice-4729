//
//  CardTableShareGlyphs.swift
//  Pantopus
//
//  The share sheet's two drawn logos (CardTableShareSheet, CardTableShareVideo).
//

import SwiftUI

/// Instagram's camera outline.
struct CardShareInstagramGlyph: View {
    var body: some View {
        Canvas { context, size in
            let unit = size.width / 24
            let line = StrokeStyle(lineWidth: 1.7 * unit, lineCap: .round, lineJoin: .round)
            let ink = GraphicsContext.Shading.color(MailPaper.tableCream)
            context.stroke(
                Path(roundedRect: CGRect(x: 4 * unit, y: 4 * unit, width: 16 * unit, height: 16 * unit), cornerRadius: 4.5 * unit),
                with: ink,
                style: line
            )
            context.stroke(
                Path(ellipseIn: CGRect(x: 8.4 * unit, y: 8.4 * unit, width: 7.2 * unit, height: 7.2 * unit)),
                with: ink,
                style: line
            )
            context.fill(Path(ellipseIn: CGRect(x: 15.7 * unit, y: 6.1 * unit, width: 2.2 * unit, height: 2.2 * unit)), with: ink)
        }
        .frame(width: 22, height: 22)
        .accessibilityHidden(true)
    }
}

/// Facebook's f.
struct CardShareFacebookGlyph: View {
    var body: some View {
        Canvas { context, size in
            let unit = size.width / 24
            func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: x * unit, y: y * unit)
            }
            var path = Path()
            path.move(to: point(14.5, 20))
            path.addLine(to: point(14.5, 13))
            path.addLine(to: point(16.9, 13))
            path.addLine(to: point(17.4, 10))
            path.addLine(to: point(14.5, 10))
            path.addLine(to: point(14.5, 8.4))
            path.addCurve(to: point(16, 7), control1: point(14.5, 7.5), control2: point(14.8, 7))
            path.addLine(to: point(17.5, 7))
            path.addLine(to: point(17.5, 4.3))
            path.addCurve(to: point(15.2, 4), control1: point(16.9, 4.2), control2: point(16.2, 4))
            path.addCurve(to: point(11.4, 7.9), control1: point(12.9, 4), control2: point(11.4, 5.4))
            path.addLine(to: point(11.4, 10))
            path.addLine(to: point(9, 10))
            path.addLine(to: point(9, 13))
            path.addLine(to: point(11.4, 13))
            path.addLine(to: point(11.4, 20))
            let line = StrokeStyle(lineWidth: 1.7 * unit, lineCap: .round, lineJoin: .round)
            context.stroke(path, with: .color(MailPaper.tableCream), style: line)
        }
        .frame(width: 22, height: 22)
        .accessibilityHidden(true)
    }
}
