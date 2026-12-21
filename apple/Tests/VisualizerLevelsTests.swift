import SwiftUI
import XCTest
@testable import NowPlaying

final class VisualizerLevelsTests: XCTestCase {
    private let accuracy = 1e-10

    private func signal(
        bands: [Double] = Array(repeating: -10, count: 24),
        rms: [Double] = [-14, -14],
        peaks: [Double] = [-12, -12]
    ) -> Signal {
        Signal(peaks: peaks, rms: rms, bands: bands)
    }

    func testInitialValuesAndSettablePalette() {
        var model = VisualizerLevels()
        for values in [model.levels, model.peaks, model.slow] {
            XCTAssertEqual(values, Array(repeating: 0, count: 24))
        }
        for values in [model.needle, model.needleMax, model.clip] {
            XCTAssertEqual(values, [0, 0])
        }
        let neutral = Color(white: 0.6)
        XCTAssertEqual(model.palette, Array(repeating: neutral, count: 24))

        model.palette = [.red, .blue]
        model.step(signal: signal(), time: 0)
        XCTAssertEqual(model.palette, [.red, .blue] + Array(repeating: neutral, count: 22))
        model.palette = Array(repeating: .green, count: 25)
        XCTAssertEqual(model.palette, Array(repeating: .green, count: 24))
    }

    func testSpectrumAutoRangeAndSmoothing() {
        var model = VisualizerLevels()
        let initial = signal(bands: [-10, -30, -50] + Array(repeating: -70, count: 21))
        model.step(signal: initial, time: 0)
        XCTAssertEqual(model.levels, Array(repeating: 0, count: 24))
        model.step(signal: initial, time: 0.02)

        let level = 1 - exp(-30 * 0.02)
        let slow = 1 - exp(-9 * 0.02)
        XCTAssertEqual(model.levels[0], level, accuracy: accuracy)
        XCTAssertEqual(model.levels[1], level / 2, accuracy: accuracy)
        XCTAssertEqual(model.levels[2], 0)
        XCTAssertEqual(model.levels[23], 0)
        XCTAssertEqual(model.slow[0], slow, accuracy: accuracy)

        model.step(signal: nil, time: 0.04)
        let released = level * exp(-7 * 0.02)
        let slowReleased = slow * exp(-3 * 0.02)
        XCTAssertEqual(model.levels[0], released, accuracy: accuracy)
        XCTAssertEqual(model.slow[0], slowReleased, accuracy: accuracy)

        // The reference doesn't move in silence; it falls only 0.4 dB on the next step.
        model.step(signal: signal(bands: Array(repeating: -40, count: 24)), time: 0.14)
        let target = 0.26
        XCTAssertEqual(model.levels[0], target + (released - target) * exp(-7 * 0.1), accuracy: accuracy)
        XCTAssertEqual(model.slow[0], target + (slowReleased - target) * exp(-9 * 0.1), accuracy: accuracy)
    }

    func testStepClampsLongAndBackwardTimeDeltasAndIgnoresNonfiniteTime() {
        var model = VisualizerLevels()
        model.step(signal: signal(), time: 1)
        model.step(signal: signal(), time: 5)
        let level = 1 - exp(-30 * 0.1)
        XCTAssertEqual(model.levels[0], level, accuracy: accuracy)
        model.step(signal: nil, time: 4)
        XCTAssertEqual(model.levels[0], level, accuracy: accuracy)
        model.step(signal: nil, time: .nan)
        model.step(signal: nil, time: 4.0625)
        XCTAssertEqual(model.levels[0], level * exp(-7 * 0.0625), accuracy: accuracy)
    }

    func testBandPeakHoldsForSixTenthsOfASecondThenDecays() {
        var model = VisualizerLevels()
        let riseTime = 0.125
        let deadline = riseTime + 0.6
        model.step(signal: signal(), time: 0)
        model.step(signal: signal(), time: riseTime)
        let peak = model.levels[0]
        XCTAssertEqual(model.peaks[0], peak)
        model.step(signal: nil, time: deadline)
        XCTAssertLessThan(model.levels[0], peak)
        XCTAssertEqual(model.peaks[0], peak)
        model.step(signal: nil, time: deadline + 0.0625)
        XCTAssertEqual(model.peaks[0], peak - 0.0625 * 0.7, accuracy: accuracy)
    }

    func testVUUsesPiecewiseScaleAndIndependentChannels() {
        let cases: [(rms: [Double], position: [Double])] = [
            ([-80, -34], [0, 0]),
            ([-24, -17], [0.24, 0.53]),
            ([-29, -20.5], [0.12, 0.385]),
            ([-14, 0], [0.765, 1]),
        ]
        for (rms, position) in cases {
            var model = VisualizerLevels()
            let frame = signal(rms: rms)
            model.step(signal: frame, time: 0)
            XCTAssertEqual(model.needle, [0, 0])
            model.step(signal: frame, time: 0.1)
            for channel in 0..<2 {
                let expected = position[channel] * (1 - exp(-0.1 / 0.12))
                XCTAssertEqual(model.needle[channel], expected, accuracy: accuracy)
            }
        }
    }

    func testNeedleFallsSlowlyAndMaxHoldsForOneAndAHalfSeconds() {
        var model = VisualizerLevels()
        let riseTime = 0.125
        let deadline = riseTime + 1.5
        model.step(signal: signal(), time: 0)
        model.step(signal: signal(), time: riseTime)
        let high = model.needle[0]
        model.step(signal: nil, time: riseTime + 0.0625)
        XCTAssertEqual(model.needle[0], high * exp(-0.0625 / 0.3), accuracy: accuracy)
        model.step(signal: nil, time: deadline)
        XCTAssertEqual(model.needleMax[0], high)
        model.step(signal: nil, time: deadline + 0.0625)
        XCTAssertEqual(model.needleMax[0], high - 0.0625 * 0.35, accuracy: accuracy)
    }

    func testClipUsesSamplePeaksAndRetriggersOnlyTheClippingChannel() {
        var model = VisualizerLevels()
        model.step(signal: signal(peaks: [-0.5, -1]), time: 0)
        XCTAssertEqual(model.clip, [1, 0], "Clip triggers immediately, strictly above -1 dBFS")
        model.step(signal: signal(peaks: [-2, 0]), time: 0.25)
        XCTAssertEqual(model.clip, [1, 1])
        model.step(signal: nil, time: 0.4)
        XCTAssertEqual(model.clip, [0, 1])
        model.step(signal: nil, time: 0.25 + 0.4)
        XCTAssertEqual(model.clip, [0, 0])
    }

    func testMalformedMeasurementsFallBackToSilenceWithoutPoisoningState() {
        var model = VisualizerLevels()
        model.step(signal: signal(), time: 0)
        model.step(signal: signal(), time: 0.0625)
        let level = model.levels[0]
        let needle = model.needle[0]

        model.step(signal: signal(bands: [-10], rms: [.nan], peaks: [.infinity]), time: 0.125)
        XCTAssertEqual(model.levels[0], level * exp(-7 * 0.0625), accuracy: accuracy)
        XCTAssertEqual(model.needle[0], needle * exp(-0.0625 / 0.3), accuracy: accuracy)
        XCTAssertEqual(model.needle[1], model.needle[0], accuracy: accuracy)
        XCTAssertEqual(model.clip, [0, 0])

        let invalidBands = [Double.nan] + Array(repeating: -10, count: 23)
        model.step(signal: signal(bands: invalidBands), time: 0.1875)
        XCTAssertEqual(model.levels[23], level * exp(-7 * 0.125), accuracy: accuracy)
        for i in 4...100 {
            model.step(signal: nil, time: Double(i) * 0.0625)
        }
        for values in [model.levels, model.peaks, model.slow, model.needle, model.needleMax, model.clip] {
            XCTAssertTrue(values.allSatisfy { (0...0.01).contains($0) })
        }
    }
}
