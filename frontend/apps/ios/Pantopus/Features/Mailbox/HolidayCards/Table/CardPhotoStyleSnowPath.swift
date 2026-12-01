//
//  CardPhotoStyleSnowPath.swift
//  Pantopus
//
//  A snowflake's arm from styles.json (photo styles, 2026-11-30): the board's SVG path, which uses only moves and lines
//  (`M`, `L` absolute; `m`, `l` relative), read once into a SwiftUI path.
//

import SwiftUI

enum CardPhotoStyleSnowPath {
    private static var made: [String: Path] = [:]
    private static let lock = NSLock()

    static func path(_ d: String) -> Path {
        lock.lock()
        defer { lock.unlock() }
        if let kept = made[d] { return kept }
        let path = parse(d)
        made[d] = path
        return path
    }

    private static func parse(_ d: String) -> Path {
        var path = Path()
        var point = CGPoint.zero
        var command: Character = "M"
        var numbers: [CGFloat] = []
        func flush() {
            var index = 0
            while index + 1 < numbers.count {
                let x = numbers[index]
                let y = numbers[index + 1]
                let relative = command.isLowercase
                point = relative ? CGPoint(x: point.x + x, y: point.y + y) : CGPoint(x: x, y: y)
                if command == "M" || command == "m", index == 0 { path.move(to: point) } else { path.addLine(to: point) }
                index += 2
            }
            numbers.removeAll()
        }
        var token = ""
        for character in d + " " {
            if character.isLetter {
                if let value = Double(token) { numbers.append(CGFloat(value)) }
                token = ""
                flush()
                command = character
            } else if character == "," || character == " " || (character == "-" && !token.isEmpty) {
                if let value = Double(token) { numbers.append(CGFloat(value)) }
                token = character == "-" ? "-" : ""
            } else {
                token.append(character)
            }
        }
        flush()
        return path
    }
}
