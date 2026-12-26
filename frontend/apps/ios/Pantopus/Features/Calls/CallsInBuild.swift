//
//  CallsInBuild.swift
//  Pantopus
//
//  Whether this build has voice calls: one line in `project.yml` ("include")
//  decides, and what the app declares to Apple says so here. Without them the
//  app never offers a call and never tells the server that it can take one.
//

import Foundation

enum CallsInBuild {
    static let isOn = (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains("voip") == true
}
