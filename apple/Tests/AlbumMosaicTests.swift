import XCTest
@testable import NowPlaying

final class AlbumMosaicTests: XCTestCase {
    private func albums(_ count: Int) -> [Album] {
        (0..<count).map { Album(artist: "Artist", album: "Record \($0)", artworkKey: "cover-\($0)") }
    }

    func testCurrentWinsOverTrackIDsArtistVariantsAndSharedArt() {
        let track = Track(title: "Song", artist: "Artist", album: "Record", duration: 60, artworkKey: "now")
        let collection = AlbumCollection(track: track, history: [
            Album(id: "song1", artist: " artist ", album: "RECORD\n", artworkKey: "alternate"),
            Album(id: "song2", artist: "Guest", album: "Record", artworkKey: "now"),
            Album(id: "song3", artist: "Band", album: "Live", artworkKey: "live"),
            Album(id: "song4", artist: "BAND", album: " Live ", artworkKey: "other"),
            Album(id: "song5", artist: "Soloist", album: "Encore", artworkKey: "live"),
            Album(id: "song6", artist: "Other", album: "Live", artworkKey: "distinct"),
        ])
        XCTAssertEqual(collection.history.map(\.artist), ["Band", "Other"])
        XCTAssertEqual(collection.gallery.map(\.artworkKey), ["now", "live", "distinct"])
        XCTAssertTrue(collection.pinsCurrent)
    }

    func testMissingKeysUseStoredArtworkOrStayOutOfGallery() {
        let track = Track(title: "Song", artist: "Artist", album: "Record", duration: 60, artworkKey: " ")
        let missing = Album(artist: "Band", album: "Live")
        let empty = Album(artist: "DJ", album: "Mix", artworkKey: "\n")
        let sparse = AlbumCollection(track: track, history: [missing, empty])
        XCTAssertEqual(sparse.history.count, 2)
        XCTAssertTrue(sparse.gallery.isEmpty)
        XCTAssertFalse(sparse.pinsCurrent)

        let collection = AlbumCollection(track: track, history: [
            missing, Album(artist: "Band", album: "Live", artworkKey: "live"),
            Album(artist: "Guest", album: "Record", artworkKey: "stored"),
            Album(artist: "artist", album: "Record ", artworkKey: "stored"),
        ])
        XCTAssertEqual(collection.current?.artworkKey, "stored")
        XCTAssertEqual(collection.gallery.map(\.artworkKey), ["stored", "live"])
    }

    func testWallUsesAvailableRowsAndExpandsSmallCollectionsWithoutCrowdingHero() {
        let panel = CGSize(width: 420, height: 720)
        let full = AlbumWallGrid(size: panel, count: 120, maxColumns: 4, spacing: 12, caption: 34)
        XCTAssertEqual(full.capacity, 11)
        let sparse = AlbumWallGrid(size: panel, count: 4, maxColumns: 4, spacing: 12, caption: 34)
        XCTAssertEqual(sparse.columns, 2)
        XCTAssertGreaterThan(sparse.tile, full.tile)
        let narrow = AlbumWallGrid(size: CGSize(width: 300, height: 600), count: 120,
                                   maxColumns: 2, spacing: 10, caption: 34)
        XCTAssertEqual(narrow.capacity, 6)
        let short = AlbumWallGrid(size: CGSize(width: 960, height: 240), count: 120,
                                  maxColumns: 4, spacing: 12, caption: 34)
        XCTAssertEqual(short.capacity, 4)
        XCTAssertLessThanOrEqual(short.tile + 34, 240)
    }

    func testResponsiveCapacityAndSparseSquares() {
        let tv = CGSize(width: 1920, height: 1080)
        let grid = AlbumGalleryGrid(size: tv, count: 120)
        XCTAssertEqual(grid.columns, 8)
        XCTAssertEqual(grid.rows, 5)
        XCTAssertEqual(grid.capacity, 40)
        XCTAssertEqual(grid.tile, 240)
        let portrait = AlbumGalleryGrid(size: CGSize(width: 1080, height: 1920), count: 120)
        XCTAssertEqual(portrait.columns, 5)
        XCTAssertEqual(portrait.rows, 8)
        XCTAssertEqual(AlbumGalleryGrid(size: tv, count: 1).tile, tv.height)
        XCTAssertGreaterThan(AlbumGalleryGrid(size: tv, count: 6).tile, grid.tile)
        XCTAssertEqual(AlbumGalleryGrid(size: tv, count: 0).capacity, 0)
    }

    func testEachRealCoverHasOneVisibleCenteredSquareEvenInPartialRows() {
        for size in [CGSize(width: 1194, height: 834), CGSize(width: 834, height: 1194),
                     CGSize(width: 3840, height: 2160), CGSize(width: 360, height: 1080)] {
            for count in 1...120 {
                let grid = AlbumGalleryGrid(size: size, count: count)
                let visible = min(count, grid.capacity)
                XCTAssertGreaterThanOrEqual(visible, min(40, count))
                XCTAssertLessThanOrEqual(visible, 48)
                let centers = (0..<visible).map { grid.center(of: $0) }
                XCTAssertEqual(Set(centers.map { [$0.x, $0.y] }).count, visible)
                XCTAssertTrue(centers.allSatisfy { CGRect(origin: .zero, size: size).contains($0) })
                for row in Dictionary(grouping: centers, by: \.y).values {
                    XCTAssertEqual(row.first!.x + row.last!.x, size.width, accuracy: 0.001)
                }
            }
        }
    }

    func testFullIPadGridsReachAllEdgesWithoutHidingAnyTileCenter() {
        for size in [CGSize(width: 1194, height: 834), CGSize(width: 1366, height: 1024),
                     CGSize(width: 834, height: 1194), CGSize(width: 1024, height: 1366)] {
            let grid = AlbumGalleryGrid(size: size, count: 120)
            let first = grid.center(of: 0)
            XCTAssertGreaterThan(first.x, 0)
            XCTAssertGreaterThan(first.y, 0)
            XCTAssertLessThanOrEqual(first.x, grid.tile / 2 + 0.001)
            XCTAssertLessThanOrEqual(first.y, grid.tile / 2 + 0.001)
        }
    }

    func testRotationRevealsEveryUnseenCoverOneSlotAtATimeWithoutMovingCurrent() {
        let history = albums(120)
        var rotation = AlbumRotation(albums: history, capacity: 40, pinsCurrent: true)
        var seen = Set(rotation.visible.map(\.id))
        for _ in 0..<80 {
            let before = rotation.visible
            rotation.advance()
            XCTAssertEqual(rotation.visible.first, history.first)
            XCTAssertEqual(zip(before, rotation.visible).filter { $0 != $1 }.count, 1)
            XCTAssertEqual(Set(rotation.visible.map(\.id)).count, 40)
            seen.formUnion(rotation.visible.map(\.id))
        }
        XCTAssertEqual(seen.count, 120)
    }

    func testAllFitSwapsOnlyTwoMovableAlbumsAndTinyPoolsStayStill() {
        let history = albums(3)
        var gallery = AlbumRotation(albums: history, capacity: 4, pinsCurrent: true)
        gallery.advance()
        XCTAssertEqual(gallery.visible, [history[0], history[2], history[1]])
        var wall = AlbumRotation(albums: history, capacity: 1, pinsCurrent: false)
        wall.advance()
        XCTAssertEqual(wall.visible, [history[1]])
        for count in 0...2 {
            var still = AlbumRotation(albums: albums(count), capacity: 4, pinsCurrent: true)
            XCTAssertFalse(still.canAdvance)
            still.advance()
            XCTAssertEqual(Array(still.visible), albums(count))
        }
    }
}
