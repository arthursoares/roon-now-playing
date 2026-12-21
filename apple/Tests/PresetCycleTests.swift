import XCTest
@testable import NowPlaying

final class PresetCycleTests: XCTestCase {
    func testHoldsEachPresetForTheWebIntervalThenFades() {
        var cycle = PresetCycle(count: 8, start: 100)
        let first = cycle.current
        XCTAssertNil(cycle.previous)
        XCTAssertEqual(cycle.blend(at: 100), 1)

        XCTAssertFalse(cycle.advance(to: 119.999))
        XCTAssertEqual(cycle.current, first)
        XCTAssertEqual(cycle.localTime(at: 119.999), 19.999, accuracy: 1e-9)

        XCTAssertTrue(cycle.advance(to: 120))
        XCTAssertNotEqual(cycle.current, first)
        XCTAssertEqual(cycle.previous, first)
        XCTAssertEqual(cycle.switchedAt, 120)
        XCTAssertEqual(cycle.blend(at: 120), 0)
        XCTAssertEqual(cycle.blend(at: 121.35), 0.5, accuracy: 1e-9)
        XCTAssertEqual(cycle.blend(at: 122.7), 1)
        XCTAssertEqual(cycle.blend(at: 130), 1)
        // The outgoing preset keeps its own clock running through the fade.
        XCTAssertEqual(cycle.localTime(at: 121), 1, accuracy: 1e-9)
        XCTAssertEqual(cycle.outgoingTime(at: 121), 21, accuracy: 1e-9)
        XCTAssertEqual(PresetCycle.interval, 20)
        XCTAssertEqual(PresetCycle.blend, 2.7)
    }

    func testFrameTicksSwitchOnTheTwentySecondGrid() {
        var cycle = PresetCycle(count: 6, start: 3)
        var switches: [Double] = []
        for frame in 1...(30 * 125) {
            let time = 3 + Double(frame) / 30
            if cycle.advance(to: time) { switches.append(cycle.switchedAt) }
        }
        XCTAssertEqual(switches, [23, 43, 63, 83, 103, 123])
    }

    func testNeverRepeatsAndVisitsTheWholePoolEachRound() {
        for _ in 0..<50 {
            var cycle = PresetCycle(count: 8, start: 0)
            var seen = [cycle.current]
            for step in 1...400 {
                let before = cycle.current
                XCTAssertTrue(cycle.advance(to: Double(step) * PresetCycle.interval))
                XCTAssertNotEqual(cycle.current, before)
                XCTAssertTrue((0..<8).contains(cycle.current))
                seen.append(cycle.current)
            }
            // Each shuffled round holds every preset but the one on screen when it was drawn.
            XCTAssertEqual(Set(seen.prefix(8)), Set(0..<8))
            var start = 1
            while start + 7 <= seen.count {
                let round = seen[start..<start + 7]
                XCTAssertEqual(Set(round).count, 7)
                XCTAssertFalse(round.contains(seen[start - 1]))
                start += 7
            }
        }
    }

    func testSequenceIsRandomized() {
        let orders = Set((0..<20).map { _ -> [Int] in
            var cycle = PresetCycle(count: 8, start: 0)
            return [cycle.current] + (1...7).map { step in
                cycle.advance(to: Double(step) * 20)
                return cycle.current
            }
        })
        XCTAssertGreaterThan(orders.count, 1)
    }

    func testInjectedPickerIsDeterministic() {
        var cycle = PresetCycle(count: 4, start: 0) { _ in 0 }
        XCTAssertEqual(cycle.current, 0)
        var order: [Int] = []
        for step in 1...6 {
            cycle.advance(to: Double(step) * 20)
            order.append(cycle.current)
        }
        XCTAssertEqual(order, [1, 3, 2, 0, 3, 1])
        // Out-of-range picks are clamped rather than trapping.
        var wild = PresetCycle(count: 3, start: 0) { _ in 99 }
        wild.advance(to: 20)
        XCTAssertTrue((0..<3).contains(wild.current))
        XCTAssertNotEqual(wild.current, wild.previous)
    }

    func testLongStallSkipsAheadWithoutFadingFromAnUnseenPreset() {
        var cycle = PresetCycle(count: 8, start: 0)
        let shown = cycle.current
        XCTAssertTrue(cycle.advance(to: 61))
        XCTAssertEqual(cycle.switchedAt, 60)
        XCTAssertEqual(cycle.localTime(at: 61), 1, accuracy: 1e-9)
        if let previous = cycle.previous {
            XCTAssertEqual(previous, shown)
            XCTAssertNotEqual(cycle.current, shown)
        } else {
            XCTAssertEqual(cycle.current, shown)
            XCTAssertEqual(cycle.blend(at: 61), 1)
        }
        XCTAssertFalse(cycle.advance(to: 79.9))
        XCTAssertTrue(cycle.advance(to: 80))

        var huge = PresetCycle(count: 8, start: 0)
        XCTAssertTrue(huge.advance(to: 1e9))
        XCTAssertEqual(huge.switchedAt, 1e9)
    }

    func testIgnoresBadTimesAndRestartsWhenTheClockGoesBack() {
        var cycle = PresetCycle(count: 8, start: 50)
        let first = cycle.current
        XCTAssertFalse(cycle.advance(to: .nan))
        XCTAssertFalse(cycle.advance(to: .infinity))
        XCTAssertFalse(cycle.advance(to: 10))
        XCTAssertEqual(cycle.current, first)
        XCTAssertEqual(cycle.switchedAt, 10)
        XCTAssertNil(cycle.previous)
        XCTAssertTrue(cycle.advance(to: 30))
    }

    func testSinglePresetKeepsTimingWithoutFading() {
        var cycle = PresetCycle(count: 1, start: 0)
        XCTAssertTrue(cycle.advance(to: 20))
        XCTAssertEqual(cycle.current, 0)
        XCTAssertNil(cycle.previous)
        XCTAssertEqual(cycle.blend(at: 20), 1)
        XCTAssertEqual(PresetCycle(count: 0, start: 0).current, 0)
    }
}
