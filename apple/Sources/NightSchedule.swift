struct NightSchedule {
    let start: String
    let end: String

    func contains(hour: Int, minute: Int) -> Bool {
        func minutes(_ time: String) -> Int? {
            let parts = time.split(separator: ":")
            guard parts.count == 2, let h = Int(parts[0]), let m = Int(parts[1]),
                  (0..<24).contains(h), (0..<60).contains(m) else { return nil }
            return 60 * h + m
        }
        guard let from = minutes(start), let until = minutes(end) else { return false }
        let now = hour * 60 + minute
        return from <= until ? (from..<until).contains(now) : now >= from || now < until
    }
}
