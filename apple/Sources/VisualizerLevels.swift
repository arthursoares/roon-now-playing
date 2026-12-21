import Foundation
import SwiftUI

/// Smoothed spectrum and stereo VU state for the visualizer, normalized to 0...1.
struct VisualizerLevels {
    private static let bandCount = 24
    private static let neutral = Color(white: 0.6)

    private(set) var levels = Array(repeating: 0.0, count: bandCount)
    private(set) var peaks = Array(repeating: 0.0, count: bandCount)
    private(set) var slow = Array(repeating: 0.0, count: bandCount)
    private(set) var needle = [0.0, 0.0]
    private(set) var needleMax = [0.0, 0.0]
    private(set) var clip = [0.0, 0.0]
    var palette = Array(repeating: neutral, count: bandCount) {
        didSet {
            let missing = Self.bandCount - palette.count
            if missing > 0 {
                palette.append(contentsOf: repeatElement(Self.neutral, count: missing))
            } else if missing < 0 {
                palette.removeLast(-missing)
            }
        }
    }

    private var reference = -30.0
    private var lastStep: Double?
    private var peakUntil = Array(repeating: 0.0, count: bandCount)
    private var needleUntil = [0.0, 0.0]
    private var clipUntil = [-Double.infinity, -Double.infinity]

    init() {}

    /// `time` is measured in seconds on the caller's clock. A nil signal means silence.
    mutating func step(signal: Signal?, time: Double) {
        guard time.isFinite else { return }
        let dt = lastStep.map { min(0.1, max(0, time - $0)) } ?? 0
        lastStep = time
        stepSpectrum(signal?.bands ?? [], time: time, dt: dt)
        stepVU(rms: signal?.rms ?? [], samplePeaks: signal?.peaks ?? [], time: time, dt: dt)
    }

    private mutating func stepSpectrum(_ bands: [Double], time: Double, dt: Double) {
        let valid = bands.count == Self.bandCount && bands.allSatisfy(\.isFinite)
        if valid, let loudest = bands.max() {
            reference = max(loudest, reference - 4 * dt)
        }
        let floor = reference - 40
        let attack = 1 - exp(-30 * dt)
        let release = 1 - exp(-7 * dt)
        let slowAttack = 1 - exp(-9 * dt)
        let slowRelease = 1 - exp(-3 * dt)
        for band in levels.indices {
            let target = valid ? min(1, max(0, (bands[band] - floor) / 40)) : 0
            let level = levels[band] + (target - levels[band]) * (target > levels[band] ? attack : release)
            levels[band] = level
            if level >= peaks[band] {
                peaks[band] = level
                peakUntil[band] = time + 0.6
            } else if time > peakUntil[band] {
                peaks[band] = max(level, peaks[band] - dt * 0.7)
            }
            slow[band] += (target - slow[band]) * (target > slow[band] ? slowAttack : slowRelease)
        }
    }

    private mutating func stepVU(rms: [Double], samplePeaks: [Double], time: Double, dt: Double) {
        for channel in needle.indices {
            let target = Self.vuPosition(Self.measurement(rms, channel))
            let tau = target > needle[channel] ? 0.12 : 0.3
            let position = needle[channel] + (target - needle[channel]) * (1 - exp(-dt / tau))
            needle[channel] = position
            if position >= needleMax[channel] {
                needleMax[channel] = position
                needleUntil[channel] = time + 1.5
            } else if time > needleUntil[channel] {
                needleMax[channel] = max(position, needleMax[channel] - dt * 0.35)
            }
            if Self.measurement(samplePeaks, channel) > -1 {
                clipUntil[channel] = time + 0.4
            }
            clip[channel] = time < clipUntil[channel] ? 1 : 0
        }
    }

    private static func measurement(_ values: [Double], _ channel: Int) -> Double {
        guard values.indices.contains(channel), values[channel].isFinite else { return -120 }
        return values[channel]
    }

    private static func vuPosition(_ dbfs: Double) -> Double {
        // The visualizer's 0 VU reference is -14 dBFS.
        let vu = min(3, max(-20, dbfs + 14))
        if vu <= -10 { return ((vu + 20) / 10) * 0.24 }
        if vu <= -3 { return 0.24 + ((vu + 10) / 7) * 0.29 }
        return 0.53 + ((vu + 3) / 6) * 0.47
    }
}
