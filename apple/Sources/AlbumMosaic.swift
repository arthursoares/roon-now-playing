import Foundation

/// The server sends newest first. Track titles and server entry IDs are not
/// album identities; compilations can also share one cover across artists.
struct AlbumCollection {
    let current: Album?
    let history: [Album]

    var pinsCurrent: Bool { current?.artworkKey != nil }
    var gallery: [Album] { ([current].compactMap { $0 } + history).filter { $0.artworkKey != nil } }

    init(track: Track?, history: [Album]) {
        let now = track.map { Album(artist: $0.artist, album: $0.album, artworkKey: $0.artworkKey) }
        let entries = ([now].compactMap { $0 } + history).map { album in
            let identity = [album.artist, album.album].map {
                $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            }
            return (identity, album)
        }

        // A newer report without artwork shouldn't hide an older usable key.
        var artwork: [[String]: String] = [:]
        for (identity, album) in entries where artwork[identity] == nil {
            if let key = album.artworkKey?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty {
                artwork[identity] = key
            }
        }
        var seenAlbums = Set<[String]>()
        var seenKeys = Set<String>()
        var distinct: [Album] = []
        for (identity, var album) in entries {
            guard seenAlbums.insert(identity).inserted else { continue }
            album.artworkKey = artwork[identity]
            if let key = album.artworkKey, !seenKeys.insert(key).inserted { continue }
            distinct.append(album)
        }
        current = now == nil ? nil : distinct.removeFirst()
        self.history = distinct
    }
}

/// Keep slot identities fixed. The offscreen tail is a queue: every unseen
/// cover gets a turn before a displaced cover can return.
struct AlbumRotation: Equatable {
    let albums: [Album]
    let capacity: Int
    let pinsCurrent: Bool
    private var order: [Album]
    private var next: Int
    private var lastSlot: Int?

    init(albums: [Album], capacity: Int, pinsCurrent: Bool) {
        self.albums = albums
        self.capacity = min(albums.count, max(0, capacity))
        self.pinsCurrent = pinsCurrent
        order = albums
        next = self.capacity
    }

    var visible: ArraySlice<Album> { order.prefix(capacity) }
    private var firstSlot: Int { pinsCurrent ? 1 : 0 }
    var canAdvance: Bool { capacity > firstSlot && albums.count > firstSlot + 1 }

    mutating func advance() {
        guard canAdvance else { return }
        let choices = (firstSlot..<capacity).filter { $0 != lastSlot }
        let slot = choices.randomElement() ?? firstSlot
        lastSlot = slot
        if capacity < order.count {
            order.swapAt(slot, next)
            next = next + 1 == order.count ? capacity : next + 1
        } else {
            let offset = Int.random(in: 1..<(capacity - firstSlot))
            let other = firstSlot + (slot - firstSlot + offset) % (capacity - firstSlot)
            order.swapAt(slot, other)
        }
    }
}

/// Use fewer columns when the same albums can fit at a larger size. Even a
/// single history cover stays subordinate to the now-playing artwork.
struct AlbumWallGrid {
    let columns: Int
    let tile: CGFloat
    let capacity: Int

    init(size: CGSize, count: Int, maxColumns: Int, spacing: CGFloat, caption: CGFloat) {
        var columns = min(2, maxColumns)
        while true {
            let width = (size.width + spacing) / CGFloat(columns) - spacing
            let tile = max(1, min(width, size.height - caption))
            let rows = max(1, Int((size.height + spacing) / (tile + caption + spacing)))
            let capacity = min(11, rows * columns)
            if capacity >= min(11, count) || columns == maxColumns {
                self.columns = max(1, min(columns, count))
                self.tile = tile
                self.capacity = capacity
                return
            }
            columns += 1
        }
    }
}

struct AlbumGalleryGrid {
    let columns: Int
    let rows: Int
    let tile: CGFloat
    private let size: CGSize
    private let count: Int
    var capacity: Int { columns * rows }

    init(size: CGSize, count: Int) {
        self.size = size
        // Prefer large squares, discounting layouts that leave black bars.
        // Sparse collections get less crop; even at full density more than
        // half of each edge tile remains visible. A TV lands on 8 × 5.
        let target = min(count, 40)
        let crop: CGFloat = target <= 1 ? 0 : 0.9 * CGFloat(target) / 40
        var best = (columns: 0, rows: 0, tile: CGFloat.zero)
        var bestScore: CGFloat = 0
        for columns in 1..<(target + 1) {
            let rows = (target + columns - 1) / columns
            let width = size.width / CGFloat(columns)
            let height = size.height / CGFloat(rows)
            let fill = max(width, height)
            let tile = min(fill, size.width / (CGFloat(columns) - crop), size.height / (CGFloat(rows) - crop))
            let score = min(width, height) * (tile / fill)
            if score > bestScore {
                bestScore = score
                best = (columns, rows, tile)
            }
        }
        columns = best.columns
        rows = best.rows
        tile = best.tile
        self.count = min(count, columns * rows)
    }

    /// Spread vacancies across rows rather than leaving an orphan in a corner.
    func center(of index: Int) -> CGPoint {
        let short = count / rows
        let full = count % rows
        let split = full * (short + 1)
        let length = index < split ? short + 1 : short
        let row = index < split ? index / length : full + (index - split) / length
        let column = (index < split ? index : index - split) % length
        return CGPoint(x: size.width / 2 + (CGFloat(column) - CGFloat(length - 1) / 2) * tile,
                       y: size.height / 2 + (CGFloat(row) - CGFloat(rows - 1) / 2) * tile)
    }
}
