import XCTest
@testable import NowPlaying

final class NightScheduleTests: XCTestCase {
    func testOvernightIncludesStartButNotEnd() {
        let night = NightSchedule(start: "22:00", end: "07:00")
        XCTAssertTrue(night.contains(hour: 22, minute: 0))
        XCTAssertTrue(night.contains(hour: 6, minute: 59))
        XCTAssertFalse(night.contains(hour: 7, minute: 0))
        XCTAssertFalse(night.contains(hour: 21, minute: 59))
    }

    func testSameDayAndDisabled() {
        let nap = NightSchedule(start: "13:15", end: "14:30")
        XCTAssertTrue(nap.contains(hour: 13, minute: 30))
        XCTAssertFalse(nap.contains(hour: 14, minute: 30))
        XCTAssertFalse(NightSchedule(start: "00:00", end: "00:00").contains(hour: 0, minute: 0))
    }
}
