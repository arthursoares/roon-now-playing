import Foundation

/// MilkDrop preset rotation, timed like the web PresetCycler: a new preset every 20 seconds, faded in over
/// 2.7 seconds. Presets come from shuffled rounds, so the whole pool is shown before any preset returns and
/// the outgoing preset never comes straight back. Times are seconds on the caller's clock.
struct PresetCycle {
    static let interval = 20.0
    static let blend = 2.7

    let count: Int
    private(set) var current: Int
    /// The preset fading out, or nil when nothing is fading.
    private(set) var previous: Int?
    private(set) var switchedAt: Double
    private var round: [Int] = []
    private let pick: (Int) -> Int

    /// `pick(n)` returns an index in `0..<n`; tests inject a fixed sequence.
    init(count: Int, start: Double, pick: @escaping (Int) -> Int = { Int.random(in: 0..<$0) }) {
        self.count = max(1, count)
        self.pick = pick
        switchedAt = start.isFinite ? start : 0
        current = 0
        current = draw(self.count)
    }

    /// Moves to `time`, switching once per elapsed interval. Returns true when the boundary was crossed.
    @discardableResult
    mutating func advance(to time: Double) -> Bool {
        guard time.isFinite else { return false }
        guard time >= switchedAt else {
            // A clock that ran backwards restarts the current preset instead of freezing it.
            switchedAt = time
            previous = nil
            return false
        }
        let steps = ((time - switchedAt) / Self.interval).rounded(.down)
        guard steps >= 1 else { return false }
        let shown = current
        // After a stall, skip the presets that were never on screen, bounded for absurd gaps.
        for _ in 0..<min(Int(min(steps, 1e6)), count * 2) { current = nextPreset() }
        // Only fade from what the viewer actually saw last.
        previous = count > 1 && current != shown ? shown : nil
        switchedAt += steps * Self.interval
        if time - switchedAt >= Self.interval { switchedAt = time }  // Float error on enormous gaps.
        return true
    }

    /// Linear fade progress, 0 at the switch and 1 once the incoming preset is fully shown.
    func blend(at time: Double) -> Double {
        guard previous != nil else { return 1 }
        return min(1, max(0, (time - switchedAt) / Self.blend))
    }

    /// Seconds the current preset has been on screen. Bounded, so shader phases keep their precision.
    func localTime(at time: Double) -> Double { max(0, time - switchedAt) }

    /// The outgoing preset's clock carries on through the fade instead of jumping back.
    func outgoingTime(at time: Double) -> Double { localTime(at: time) + Self.interval }

    private mutating func nextPreset() -> Int {
        guard count > 1 else { return 0 }
        if round.isEmpty {
            round = (0..<count).filter { $0 != current }
            for index in stride(from: round.count - 1, to: 0, by: -1) {
                round.swapAt(index, draw(index + 1))
            }
        }
        return round.removeLast()
    }

    private func draw(_ upper: Int) -> Int { min(max(pick(upper), 0), upper - 1) }
}
