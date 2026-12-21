import Foundation

struct FactRotation {
    private struct Config: Decodable { let rotationInterval: Int }
    static func interval(_ data: Data) -> Double {
        guard let seconds = try? JSONDecoder().decode(Config.self, from: data).rotationInterval,
              (5...60).contains(seconds) else { return 25 }
        return Double(seconds)
    }

    let items: [String]
    private(set) var index = 0
    var current: String? { items.isEmpty ? nil : items[index] }

    init(_ facts: [String]) {
        items = facts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    mutating func advance(playing: Bool) {
        guard playing, items.count > 1 else { return }
        index = (index + 1) % items.count
    }
}
