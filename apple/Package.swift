// swift-tools-version: 5.9
import PackageDescription

// Run the wire protocol tests on macOS without a simulator or signing team.
let package = Package(
    name: "NowPlaying",
    platforms: [.macOS(.v14)],
    targets: [
        .target(name: "NowPlaying", path: "Sources",
                exclude: ["DisplayApp.swift", "PlaybackView.swift", "Extras"]),
        .testTarget(name: "NowPlayingTests", dependencies: ["NowPlaying"], path: "Tests")
    ]
)
