import XCTest
@testable import NowPlaying

final class FactRotationTests: XCTestCase {
    func testUsesConfiguredSecondsOrWebDefault() {
        XCTAssertEqual(FactRotation.interval(Data(#"{"rotationInterval":5}"#.utf8)), 5)
        XCTAssertEqual(FactRotation.interval(Data(#"{"rotationInterval":60}"#.utf8)), 60)
        for config in ["{}", "invalid", #"{"rotationInterval":0}"#, #"{"rotationInterval":-1}"#,
                       #"{"rotationInterval":4}"#, #"{"rotationInterval":5.5}"#, #"{"rotationInterval":61}"#] {
            XCTAssertEqual(FactRotation.interval(Data(config.utf8)), 25)
        }
    }

    func testPauseResumeAndWrap() {
        var rotation = FactRotation([" ", " first ", "second"])
        XCTAssertEqual(rotation.current, "first")
        rotation.advance(playing: true)
        XCTAssertEqual(rotation.current, "second")
        rotation.advance(playing: false)
        XCTAssertEqual(rotation.current, "second")
        rotation.advance(playing: true)
        XCTAssertEqual(rotation.current, "first")
        XCTAssertNil(FactRotation([]).current)
    }
}
