import XCTest
@testable import NowPlaying

// MARK: - Test doubles

final class FakeSocket: SessionSocket {
    var onOpen: (@MainActor () -> Void)?
    var onMessage: (@MainActor (String) -> Void)?
    var onClose: (@MainActor () -> Void)?
    let url: URL
    private(set) var resumed = false
    private(set) var closed = false
    private(set) var sent: [[String: Any]] = []

    init(url: URL) { self.url = url }

    func resume() { resumed = true }
    func send(_ text: String) {
        let object = try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
        sent.append(object)
    }
    func close() { closed = true }

    // Server-side events.
    @MainActor func open() { onOpen?() }
    @MainActor func receive(_ object: [String: Any]) {
        let data = try! JSONSerialization.data(withJSONObject: object)
        onMessage?(String(decoding: data, as: UTF8.self))
    }
    @MainActor func serverClose() { onClose?() }

    func sent(type: String) -> [[String: Any]] { sent.filter { $0["type"] as? String == type } }
    var sentTypes: [String] { sent.compactMap { $0["type"] as? String } }
}

final class FakeTimer {
    let kind: SessionTimer
    let delay: TimeInterval
    let work: @MainActor () -> Void
    var cancelled = false
    var fired = false
    init(kind: SessionTimer, delay: TimeInterval, work: @escaping @MainActor () -> Void) {
        self.kind = kind; self.delay = delay; self.work = work
    }
}

@MainActor
final class Harness {
    let suite = "SessionTests-\(UUID().uuidString)"
    let defaults: UserDefaults
    var sockets: [FakeSocket] = []
    var timers: [FakeTimer] = []
    var clock = Date(timeIntervalSince1970: 1_000)
    private(set) var session: Session!

    /// `seed` pre-populates storage, as if an earlier launch had saved it.
    init(defaults existing: UserDefaults? = nil, seed: [String: Any] = [:]) {
        defaults = existing ?? UserDefaults(suiteName: suite)!
        for (key, value) in seed { defaults.set(value, forKey: key) }
        session = makeSession()
    }

    func makeSession() -> Session {
        Session(
            defaults: defaults,
            socketFactory: { [unowned self] url in
                let socket = FakeSocket(url: url)
                self.sockets.append(socket)
                return socket
            },
            scheduler: { [unowned self] kind, delay, work in
                let timer = FakeTimer(kind: kind, delay: delay, work: work)
                self.timers.append(timer)
                return { timer.cancelled = true }
            },
            now: { [unowned self] in self.clock }
        )
    }

    deinit { defaults.removePersistentDomain(forName: suite) }

    var socket: FakeSocket { sockets.last! }

    func pending(_ kind: SessionTimer) -> FakeTimer? {
        timers.last { $0.kind == kind && !$0.cancelled && !$0.fired }
    }

    func fire(_ kind: SessionTimer, file: StaticString = #filePath, line: UInt = #line) {
        guard let timer = pending(kind) else {
            XCTFail("no pending \(kind) timer", file: file, line: line)
            return
        }
        timer.fired = true
        timer.work()
    }

    /// Connect and complete the WebSocket handshake.
    func connectOpen(_ address: String = "192.168.1.20:3000") {
        session.connect(address)
        socket.open()
    }

    func nowPlaying(zone: String = "z1", state: String = "playing", title: String = "Song",
                    seek: Double = 10, duration: Double = 200, artwork: String? = "art1") -> [String: Any] {
        var track: [String: Any] = ["title": title, "artist": "Artist", "album": "Album",
                                    "duration_seconds": duration, "artwork_key": NSNull()]
        if let artwork { track["artwork_key"] = artwork }
        return ["type": "now_playing", "zone_id": zone, "state": state, "seek_position": seek, "track": track]
    }

    func zones(_ pairs: [(String, String)]) -> [String: Any] {
        ["type": "zones", "zones": pairs.map { ["id": $0.0, "display_name": $0.1] }]
    }
}

// MARK: - Tests

@MainActor
final class SessionTests: XCTestCase {

    // MARK: Address, URLs and persistence

    func testNormalizeAddress() {
        XCTAssertEqual(Session.normalizeAddress("192.168.1.20"), "http://192.168.1.20:3000")
        XCTAssertEqual(Session.normalizeAddress("  roon.local:8080  "), "http://roon.local:8080")
        XCTAssertEqual(Session.normalizeAddress("http://roon.local"), "http://roon.local")
        XCTAssertEqual(Session.normalizeAddress("HTTPS://Roon.Example.com/some/path/"), "https://roon.example.com")
        XCTAssertEqual(Session.normalizeAddress("ws://10.0.0.2:3000"), "http://10.0.0.2:3000")
        XCTAssertEqual(Session.normalizeAddress("wss://example.com"), "https://example.com")
        XCTAssertEqual(Session.normalizeAddress("http://[::1]:3000"), "http://[::1]:3000")
        XCTAssertNil(Session.normalizeAddress(""))
        XCTAssertNil(Session.normalizeAddress("   "))
        XCTAssertNil(Session.normalizeAddress("ftp://host"))
        XCTAssertNil(Session.normalizeAddress("not a host"))
    }

    func testDefaults() {
        let h = Harness()
        let s = h.session!
        XCTAssertEqual(s.address, "")
        XCTAssertFalse(s.connected)
        XCTAssertNil(s.error)
        XCTAssertTrue(s.zones.isEmpty)
        XCTAssertNil(s.zoneID)
        XCTAssertEqual(s.layout, "detailed")
        XCTAssertFalse(s.locked)
        XCTAssertNil(s.track)
        XCTAssertEqual(s.state, "stopped")
        XCTAssertEqual(s.position, 0)
        XCTAssertTrue(s.queue.isEmpty)
        XCTAssertTrue(s.albums.isEmpty)
        XCTAssertEqual(s.background, "black")
        XCTAssertEqual(s.fontScale, 1.0)
        XCTAssertEqual(s.artworkScale, 1.0)
        XCTAssertNil(s.enabledLayouts)
        XCTAssertNil(s.signal)
        XCTAssertEqual(s.displaySettings, DisplaySettings())
        XCTAssertNil(s.artworkURL("abc"))
        XCTAssertNil(s.factsURL)
        XCTAssertTrue(h.sockets.isEmpty, "init must not connect")
    }

    func testConnectSavesNormalizedAddressAndOpensWebSocketURL() {
        let h = Harness()
        h.session.connect("192.168.1.20")
        XCTAssertEqual(h.session.address, "http://192.168.1.20:3000")
        XCTAssertEqual(h.socket.url.absoluteString, "ws://192.168.1.20:3000/ws")
        XCTAssertTrue(h.socket.resumed)
        XCTAssertFalse(h.session.connected, "not connected until the socket opens")

        let reloaded = h.makeSession()
        XCTAssertEqual(reloaded.address, "http://192.168.1.20:3000")
    }

    func testHTTPSAddressUsesSecureWebSocket() {
        let h = Harness()
        h.session.connect("https://roon.example.com")
        XCTAssertEqual(h.socket.url.absoluteString, "wss://roon.example.com/ws")
    }

    func testInvalidAddressSetsErrorAndDoesNotConnect() {
        let h = Harness()
        h.session.connect("ftp://nope")
        XCTAssertNotNil(h.session.error)
        XCTAssertTrue(h.sockets.isEmpty)
        XCTAssertEqual(h.session.address, "")
    }

    func testArtworkAndFactsURLsDeriveFromAddress() {
        let h = Harness()
        h.session.connect("192.168.1.20:3000")
        XCTAssertEqual(h.session.artworkURL("abc123")?.absoluteString, "http://192.168.1.20:3000/api/artwork/abc123")
        XCTAssertEqual(h.session.artworkURL("a/b c")?.absoluteString, "http://192.168.1.20:3000/api/artwork/a%2Fb%20c")
        XCTAssertNil(h.session.artworkURL(nil))
        XCTAssertNil(h.session.artworkURL(""))
        XCTAssertEqual(h.session.factsURL?.absoluteString, "http://192.168.1.20:3000/api/facts")
    }

    // MARK: Handshake and identity

    func testOpenSendsMetadataAndMarksConnected() throws {
        let h = Harness()
        h.session.connect("192.168.1.20:3000")
        h.socket.open()
        XCTAssertTrue(h.session.connected)
        XCTAssertNil(h.session.error)

        let metadata = try XCTUnwrap(h.socket.sent(type: "client_metadata").first)
        let clientId = try XCTUnwrap(metadata["clientId"] as? String)
        let parts = clientId.split(separator: ":")
        XCTAssertEqual(parts.count, 2, "clientId is deviceId:sessionSuffix")
        XCTAssertEqual(metadata["layout"] as? String, "detailed")
        XCTAssertEqual(metadata["font"] as? String, "system")
        XCTAssertEqual(metadata["background"] as? String, "black")
        XCTAssertTrue(metadata["zoneId"] is NSNull)
        XCTAssertNil(metadata["audioSignal"])
        XCTAssertNil(metadata["isAdmin"])
        XCTAssertFalse((metadata["userAgent"] as? String ?? "").isEmpty)
        XCTAssertEqual(h.socket.sentTypes, ["client_metadata"], "no subscribe without a zone")
    }

    func testDeviceIdentityPersistsAcrossSessionsAndReconnects() throws {
        let h = Harness()
        h.connectOpen()
        let first = try XCTUnwrap(h.socket.sent(type: "client_metadata").first?["clientId"] as? String)

        // Reconnect inside the same session keeps the exact client id.
        h.socket.serverClose()
        h.fire(.reconnect)
        h.socket.open()
        let second = try XCTUnwrap(h.socket.sent(type: "client_metadata").first?["clientId"] as? String)
        XCTAssertEqual(first, second)

        // A new session (app relaunch) keeps the device but starts a new suffix.
        let relaunch = Harness(defaults: h.defaults)
        relaunch.connectOpen()
        let third = try XCTUnwrap(relaunch.socket.sent(type: "client_metadata").first?["clientId"] as? String)
        XCTAssertEqual(first.split(separator: ":")[0], third.split(separator: ":")[0])
        XCTAssertNotEqual(first, third)
    }

    func testPersistedZoneIsSubscribedWithQueueAndNoSecondMetadata() throws {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Living Room")]))
        h.session.select(zoneID: "z1")

        let relaunch = Harness(defaults: h.defaults)
        XCTAssertEqual(relaunch.session.zoneID, "z1")
        relaunch.connectOpen()
        // A second metadata after subscribe would overwrite the server's replay with stale local values.
        XCTAssertEqual(relaunch.socket.sentTypes, ["client_metadata", "subscribe"])
        let subscribe = try XCTUnwrap(relaunch.socket.sent(type: "subscribe").first)
        XCTAssertEqual(subscribe["zone_id"] as? String, "z1")
        XCTAssertEqual(subscribe["include_queue"] as? Bool, true)
        let metadata = try XCTUnwrap(relaunch.socket.sent(type: "client_metadata").first)
        XCTAssertEqual(metadata["zoneId"] as? String, "z1")
        XCTAssertEqual(metadata["zoneName"] as? String, "Living Room")
    }

    func testServerReplayAfterInitialSubscribeWinsWithoutStaleOrLoopedMetadata() throws {
        let h = Harness()
        h.session.select(zoneID: "old")
        h.session.setLayout("cover")
        h.session.background = "white"
        h.connectOpen()
        XCTAssertEqual(h.socket.sentTypes, ["client_metadata", "subscribe"])

        let replay: [String: Any] = ["type": "remote_settings", "layout": "minimal", "background": "blur-heavy",
                                     "zoneId": "new", "zoneName": "Den", "lockInteractions": true]
        h.socket.receive(replay)
        XCTAssertEqual(h.session.layout, "minimal")
        XCTAssertEqual(h.session.background, "blur-heavy")
        XCTAssertEqual(h.session.zoneID, "new")
        XCTAssertTrue(h.session.locked)
        XCTAssertEqual(h.socket.sent(type: "subscribe").map { $0["zone_id"] as? String }, ["old", "new"])

        // Exactly one metadata reports the replayed layout, after the zone switch, with the replayed values.
        XCTAssertEqual(h.socket.sentTypes, ["client_metadata", "subscribe", "subscribe", "client_metadata"])
        let report = try XCTUnwrap(h.socket.sent(type: "client_metadata").last)
        XCTAssertEqual(report["layout"] as? String, "minimal")
        XCTAssertEqual(report["background"] as? String, "blur-heavy")
        XCTAssertEqual(report["zoneId"] as? String, "new")

        // Snapshot for the zone we abandoned must not leak in; the replayed zone's must.
        h.socket.receive(h.nowPlaying(zone: "old", title: "Old"))
        XCTAssertNil(h.session.track)
        h.socket.receive(h.nowPlaying(zone: "new", title: "New"))
        XCTAssertEqual(h.session.track?.title, "New")

        // Replaying identical settings changes nothing and sends nothing (no echo loop).
        let sent = h.socket.sent.count
        h.socket.receive(replay)
        XCTAssertEqual(h.socket.sent.count, sent)
    }

    func testRemoteSettingsWithoutLayoutChangeSendNoMetadata() {
        let h = Harness()
        h.connectOpen()
        let sent = h.socket.sent.count
        h.socket.receive(["type": "remote_settings", "background": "white", "lockInteractions": true,
                          "fontScaleOverride": 1.4])
        XCTAssertEqual(h.session.background, "white")
        XCTAssertEqual(h.socket.sent.count, sent)

        h.socket.receive(["type": "remote_settings", "zoneId": "z5", "zoneName": "Five"])
        XCTAssertEqual(h.socket.sent.dropFirst(sent).compactMap { $0["type"] as? String }, ["subscribe"])
    }

    // MARK: Zones and selection

    func testZonesMessagePopulatesZones() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        XCTAssertEqual(h.session.zones, [Zone(id: "z1", name: "Kitchen"), Zone(id: "z2", name: "Office")])
        XCTAssertNil(h.session.zoneID, "multiple zones are never auto-selected")
    }

    func testSingleZoneIsAutoSelected() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen")]))
        XCTAssertEqual(h.session.zoneID, "z1")
        XCTAssertEqual(h.socket.sent(type: "subscribe").count, 1)
    }

    func testExplicitDeselectIsNotUndoneByAutoSelect() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen")]))
        h.session.select(zoneID: nil)
        h.socket.receive(h.zones([("z1", "Kitchen")]))
        XCTAssertNil(h.session.zoneID)
    }

    func testSelectZoneSubscribesAndReportsMetadata() throws {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z2")
        XCTAssertEqual(h.session.zoneID, "z2")
        XCTAssertEqual(Array(h.socket.sentTypes.suffix(2)), ["subscribe", "client_metadata"])
        let subscribe = try XCTUnwrap(h.socket.sent(type: "subscribe").last)
        XCTAssertEqual(subscribe["zone_id"] as? String, "z2")
        XCTAssertEqual(subscribe["include_queue"] as? Bool, true)
        XCTAssertEqual(h.socket.sent(type: "client_metadata").last?["zoneName"] as? String, "Office")
    }

    func testReselectingSameSubscribedZoneDoesNotResubscribe() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.session.select(zoneID: "z1")
        XCTAssertEqual(h.socket.sent(type: "subscribe").count, 1)
    }

    func testSelectingDifferentZoneClearsPlaybackContext() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying())
        h.socket.receive(["type": "queue", "zone_id": "z1", "tracks": [["title": "Next", "artist": "A"]]])
        h.socket.receive(["type": "album_history", "zone_id": "z1",
                          "albums": [["id": "x", "artist": "A", "album": "B", "artwork_key": NSNull(), "last_played_at": 1]]])
        XCTAssertNotNil(h.session.track)

        h.session.select(zoneID: "z2")
        XCTAssertNil(h.session.track)
        XCTAssertEqual(h.session.state, "stopped")
        XCTAssertEqual(h.session.position, 0)
        XCTAssertTrue(h.session.queue.isEmpty)
        XCTAssertTrue(h.session.albums.isEmpty)
    }

    func testSelectNilUnsubscribesAndForgetsZone() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying())
        h.session.select(zoneID: nil)
        XCTAssertNil(h.session.zoneID)
        XCTAssertNil(h.session.track)
        XCTAssertEqual(Array(h.socket.sentTypes.suffix(2)), ["unsubscribe", "client_metadata"])
        XCTAssertNil(h.makeSession().zoneID, "deselection persists")
    }

    func testSelectBeforeConnectingIsSentOnOpen() {
        let h = Harness()
        h.session.select(zoneID: "z9")
        XCTAssertEqual(h.session.zoneID, "z9")
        h.connectOpen()
        XCTAssertEqual(h.socket.sent(type: "subscribe").first?["zone_id"] as? String, "z9")
    }

    func testZoneIDChangeIsRemappedByName() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("old", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "old")
        h.socket.receive(h.zones([("new", "kitchen"), ("z2", "Office")]))
        XCTAssertEqual(h.session.zoneID, "new")
        XCTAssertEqual(h.socket.sent(type: "subscribe").last?["zone_id"] as? String, "new")
    }

    func testVanishedZoneClearsStalePlaybackAndKeepsSelection() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying())
        h.socket.receive(["type": "queue", "zone_id": "z1", "tracks": [["title": "Next", "artist": "A"]]])
        h.socket.receive(["type": "album_history", "zone_id": "z1",
                          "albums": [["id": "x", "artist": "A", "album": "B", "artwork_key": NSNull(), "last_played_at": 1]]])
        h.socket.receive(h.zones([("z2", "Office"), ("z3", "Den")]))
        XCTAssertEqual(h.session.zoneID, "z1")
        XCTAssertNil(h.session.track)
        XCTAssertEqual(h.session.state, "stopped")
        XCTAssertEqual(h.session.position, 0)
        XCTAssertTrue(h.session.queue.isEmpty)
        XCTAssertTrue(h.session.albums.isEmpty)
        XCTAssertNil(h.pending(.progress))
    }

    func testReappearingZoneRequestsSnapshotExactlyOnce() throws {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying())
        let baseline = h.socket.sent.count

        h.socket.receive(h.zones([("z2", "Office")]))
        h.socket.receive(h.zones([("z2", "Office")]))
        XCTAssertEqual(h.socket.sent.count, baseline, "nothing to subscribe to while the zone is gone")
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        XCTAssertEqual(h.socket.sent.dropFirst(baseline).compactMap { $0["type"] as? String }, ["subscribe"])
        let subscribe = try XCTUnwrap(h.socket.sent(type: "subscribe").last)
        XCTAssertEqual(subscribe["zone_id"] as? String, "z1")
        XCTAssertEqual(subscribe["include_queue"] as? Bool, true)

        // Later zone broadcasts that still include it must not resubscribe.
        let afterResubscribe = h.socket.sent.count
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office"), ("z3", "Den")]))
        XCTAssertEqual(h.socket.sent.count, afterResubscribe)

        h.socket.receive(h.nowPlaying(title: "Fresh"))
        XCTAssertEqual(h.session.track?.title, "Fresh")
    }

    func testVanishedZoneClearsPlaybackSoTheStaleTrackIsNotShownOnReturn() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(title: "Before"))
        h.socket.receive(h.zones([("z2", "Office")]))
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        XCTAssertNil(h.session.track, "stays empty until the fresh snapshot arrives")
    }

    func testSavedZoneMissingFromFirstZonesListIsResubscribedOnceWhenItAppears() {
        let h = Harness()
        h.session.select(zoneID: "z1")
        h.connectOpen()
        h.socket.receive(h.zones([("z2", "Office"), ("z3", "Den")]))
        XCTAssertEqual(h.socket.sent(type: "subscribe").count, 1)
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        XCTAssertEqual(h.socket.sent(type: "subscribe").count, 2)
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        XCTAssertEqual(h.socket.sent(type: "subscribe").count, 2)
    }

    func testVanishedStateDoesNotSurviveAReconnect() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.zones([("z2", "Office")]))
        h.socket.serverClose()
        h.fire(.reconnect)
        h.socket.open()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        XCTAssertEqual(h.socket.sent(type: "subscribe").count, 1, "the open already subscribed; zone is present")
    }

    // MARK: Now playing, seek, queue, history

    func testNowPlayingPopulatesTrackStateAndPosition() throws {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(state: "paused", title: "Song", seek: 42, duration: 321.5, artwork: "k1"))
        let track = try XCTUnwrap(h.session.track)
        XCTAssertEqual(track.title, "Song")
        XCTAssertEqual(track.artist, "Artist")
        XCTAssertEqual(track.album, "Album")
        XCTAssertEqual(track.duration, 321.5)
        XCTAssertEqual(track.artworkKey, "k1")
        XCTAssertEqual(h.session.state, "paused")
        XCTAssertEqual(h.session.position, 42)
    }

    func testNowPlayingWithNullTrackAndArtwork() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(artwork: nil))
        XCTAssertNil(h.session.track?.artworkKey)
        h.socket.receive(["type": "now_playing", "zone_id": "z1", "state": "stopped",
                          "track": NSNull(), "seek_position": 0])
        XCTAssertNil(h.session.track)
        XCTAssertEqual(h.session.state, "stopped")
    }

    func testMessagesForOtherZonesAreIgnored() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(zone: "z1", title: "Mine"))
        h.socket.receive(h.nowPlaying(zone: "z2", title: "Theirs", seek: 99))
        h.socket.receive(["type": "seek", "zone_id": "z2", "seek_position": 150])
        h.socket.receive(["type": "queue", "zone_id": "z2", "tracks": [["title": "Q", "artist": "A"]]])
        h.socket.receive(["type": "album_history", "zone_id": "z2",
                          "albums": [["id": "x", "artist": "A", "album": "B", "artwork_key": NSNull(), "last_played_at": 1]]])
        XCTAssertEqual(h.session.track?.title, "Mine")
        XCTAssertEqual(h.session.position, 10)
        XCTAssertTrue(h.session.queue.isEmpty)
        XCTAssertTrue(h.session.albums.isEmpty)
    }

    func testNowPlayingIgnoredWhenNoZoneSelected() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.nowPlaying())
        XCTAssertNil(h.session.track)
    }

    func testSeekUpdatesPosition() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(seek: 10))
        h.socket.receive(["type": "seek", "zone_id": "z1", "seek_position": 77])
        XCTAssertEqual(h.session.position, 77)
    }

    func testQueueMapsTracksAndUnavailableBecomesEmpty() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(["type": "queue", "zone_id": "z1",
                          "tracks": [["title": "A", "artist": "X", "duration_seconds": 10],
                                     ["title": "A", "artist": "X"]]])
        XCTAssertEqual(h.session.queue.map(\.title), ["A", "A"])
        XCTAssertEqual(h.session.queue.map(\.artist), ["X", "X"])
        XCTAssertEqual(Set(h.session.queue.map(\.id)).count, 2, "duplicate tracks need distinct ids")

        h.socket.receive(["type": "queue", "zone_id": "z1", "tracks": NSNull()])
        XCTAssertTrue(h.session.queue.isEmpty)
    }

    func testAlbumHistoryMapsAlbums() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(["type": "album_history", "zone_id": "z1", "albums": [
            ["id": "a1", "artist": "Ar", "album": "Al", "artwork_key": "k", "last_played_at": 5],
            ["id": "a2", "artist": "Br", "album": "Bl", "artwork_key": NSNull(), "last_played_at": 4],
        ]])
        XCTAssertEqual(h.session.albums.map(\.id), ["a1", "a2"])
        XCTAssertEqual(h.session.albums.map(\.artist), ["Ar", "Br"])
        XCTAssertEqual(h.session.albums.map(\.album), ["Al", "Bl"])
        XCTAssertEqual(h.session.albums.map(\.artworkKey), ["k", nil])
    }

    func testPositionInterpolatesWhilePlayingOnly() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(state: "playing", seek: 10, duration: 200))
        XCTAssertNotNil(h.pending(.progress))

        h.clock = h.clock.addingTimeInterval(3)
        h.fire(.progress)
        XCTAssertEqual(h.session.position, 13, accuracy: 0.001)
        XCTAssertNotNil(h.pending(.progress), "keeps ticking while playing")

        h.clock = h.clock.addingTimeInterval(1000)
        h.fire(.progress)
        XCTAssertEqual(h.session.position, 200, "never passes the duration")

        h.socket.receive(h.nowPlaying(state: "paused", seek: 50, duration: 200))
        XCTAssertNil(h.pending(.progress))
        XCTAssertEqual(h.session.position, 50)
    }

    // MARK: Progress anchoring (mirrors useNowPlaying.ts)

    /// Connected, zone z1 selected, playing "Song" at `seek`.
    private func playingHarness(seek: Double = 10, duration: Double = 200) -> Harness {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(seek: seek, duration: duration))
        return h
    }

    private func advance(_ h: Harness, _ seconds: TimeInterval) {
        h.clock = h.clock.addingTimeInterval(seconds)
        h.session.tick()
    }

    private func progressTimers(_ h: Harness) -> Int { h.timers.filter { $0.kind == .progress }.count }

    func testRepeatedIdenticalSeekDoesNotResetTheAnchor() {
        let h = playingHarness(seek: 10)
        advance(h, 3)
        XCTAssertEqual(h.session.position, 13, accuracy: 0.001)

        let timers = progressTimers(h)
        h.socket.receive(["type": "seek", "zone_id": "z1", "seek_position": 10])
        XCTAssertEqual(h.session.position, 13, accuracy: 0.001, "must not jump back to the stale server value")
        advance(h, 1)
        XCTAssertEqual(h.session.position, 14, accuracy: 0.001, "still counting from the original anchor")
        XCTAssertEqual(progressTimers(h), timers, "no timer churn either")
    }

    func testSameTrackNowPlayingAtUnchangedPositionKeepsTheAnchorEvenWithNewArtwork() {
        let h = playingHarness(seek: 10)
        advance(h, 3)
        h.socket.receive(h.nowPlaying(seek: 10, artwork: "art2"))
        XCTAssertEqual(h.session.track?.artworkKey, "art2", "the metadata still updates")
        XCTAssertEqual(h.session.position, 13, accuracy: 0.001)
        advance(h, 2)
        XCTAssertEqual(h.session.position, 15, accuracy: 0.001)
        XCTAssertEqual(h.session.state, "playing")
    }

    func testSeeksToDifferentPositionsReanchorForwardAndBackward() {
        let h = playingHarness(seek: 10)
        advance(h, 3)
        h.socket.receive(["type": "seek", "zone_id": "z1", "seek_position": 100])
        XCTAssertEqual(h.session.position, 100)
        advance(h, 2)
        XCTAssertEqual(h.session.position, 102, accuracy: 0.001)

        h.socket.receive(["type": "seek", "zone_id": "z1", "seek_position": 20])
        XCTAssertEqual(h.session.position, 20)
        advance(h, 1)
        XCTAssertEqual(h.session.position, 21, accuracy: 0.001)

        h.socket.receive(h.nowPlaying(seek: 150))
        XCTAssertEqual(h.session.position, 150)
        advance(h, 1)
        XCTAssertEqual(h.session.position, 151, accuracy: 0.001)
    }

    func testTrackSwitchReanchorsEvenWhenTheServerPositionIsTheSame() {
        for change in ["title", "artist", "album", "duration"] {
            let h = playingHarness(seek: 0, duration: 200)
            advance(h, 5)
            XCTAssertEqual(h.session.position, 5, accuracy: 0.001, change)

            var next = h.nowPlaying(seek: 0, duration: change == "duration" ? 300 : 200)
            var track = next["track"] as! [String: Any]
            if change == "title" { track["title"] = "Other" }
            if change == "artist" { track["artist"] = "Other" }
            if change == "album" { track["album"] = "Other" }
            next["track"] = track
            h.socket.receive(next)

            XCTAssertEqual(h.session.position, 0, change)
            advance(h, 2)
            XCTAssertEqual(h.session.position, 2, accuracy: 0.001, change)
        }
    }

    func testPauseAndResumeReanchorEvenAtTheSamePosition() {
        let h = playingHarness(seek: 10)
        advance(h, 3)
        h.socket.receive(h.nowPlaying(state: "paused", seek: 10))
        XCTAssertEqual(h.session.position, 10, "paused shows the server's position")
        XCTAssertNil(h.pending(.progress))

        h.clock = h.clock.addingTimeInterval(100) // paused for a long while
        h.socket.receive(h.nowPlaying(state: "playing", seek: 10))
        XCTAssertEqual(h.session.position, 10)
        XCTAssertNotNil(h.pending(.progress))
        advance(h, 2)
        XCTAssertEqual(h.session.position, 12, accuracy: 0.001, "not 112")
    }

    func testFirstSnapshotAfterReconnectReanchorsEvenAtTheSamePosition() {
        let h = playingHarness(seek: 10)
        advance(h, 3)
        h.socket.serverClose()
        h.fire(.reconnect)
        h.socket.open()
        h.clock = h.clock.addingTimeInterval(50)
        h.socket.receive(h.nowPlaying(seek: 10))
        XCTAssertEqual(h.session.position, 10)
        advance(h, 1)
        XCTAssertEqual(h.session.position, 11, accuracy: 0.001)
    }

    func testSnapshotAfterResubscribingToAZoneReanchors() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(seek: 10))
        advance(h, 3)
        h.socket.receive(h.zones([("z2", "Office")]))
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.clock = h.clock.addingTimeInterval(20)
        h.socket.receive(h.nowPlaying(seek: 10))
        XCTAssertEqual(h.session.position, 10)
        advance(h, 1)
        XCTAssertEqual(h.session.position, 11, accuracy: 0.001)
    }

    func testPositionsAreClampedToTheTrackBounds() {
        let h = playingHarness(seek: 10, duration: 200)
        h.socket.receive(["type": "seek", "zone_id": "z1", "seek_position": 5000])
        XCTAssertEqual(h.session.position, 200)
        h.socket.receive(["type": "seek", "zone_id": "z1", "seek_position": -30])
        XCTAssertEqual(h.session.position, 0)
        h.socket.receive(h.nowPlaying(seek: 9999, duration: 200))
        XCTAssertEqual(h.session.position, 200)
        advance(h, 60)
        XCTAssertEqual(h.session.position, 200, "never beyond the duration")
    }

    func testNonFiniteOrMalformedPositionsAreIgnoredSafely() {
        let h = playingHarness(seek: 10)
        advance(h, 3)
        for raw in ["1e999", "-1e999", "\"12\"", "null", "true"] {
            h.socket.onMessage?("{\"type\":\"seek\",\"zone_id\":\"z1\",\"seek_position\":\(raw)}")
            XCTAssertTrue(h.session.position.isFinite, raw)
            XCTAssertEqual(h.session.position, 13, accuracy: 0.001, raw)
        }
        // A track with a bogus duration is treated as having none rather than poisoning the clamp.
        h.socket.onMessage?("{\"type\":\"now_playing\",\"zone_id\":\"z1\",\"state\":\"playing\",\"seek_position\":7,"
            + "\"track\":{\"title\":\"T\",\"artist\":\"A\",\"album\":\"B\",\"duration_seconds\":-5,\"artwork_key\":null}}")
        XCTAssertEqual(h.session.track?.duration, 0)
        XCTAssertEqual(h.session.position, 7)
        XCTAssertTrue(h.session.position.isFinite)
    }

    func testRepeatedIdenticalTrackRestartsFromZeroAfterReachingTheEnd() {
        let h = playingHarness(seek: 0, duration: 200)
        advance(h, 250)
        XCTAssertEqual(h.session.position, 200, "interpolation stopped at the end")

        // Repeat-one: same track, server position is zero again — the same value as its last report.
        h.socket.receive(h.nowPlaying(seek: 0, duration: 200))
        XCTAssertEqual(h.session.position, 0, "must restart, not stay pinned at the end")
        XCTAssertEqual(h.session.state, "playing")
        XCTAssertNotNil(h.pending(.progress))
        advance(h, 2)
        XCTAssertEqual(h.session.position, 2, accuracy: 0.001)

        // The next repeat after another full play-through restarts again.
        advance(h, 500)
        XCTAssertEqual(h.session.position, 200)
        h.socket.receive(h.nowPlaying(seek: 0, duration: 200))
        XCTAssertEqual(h.session.position, 0)
    }

    func testEndOfTrackRestartBoundaryIsNarrow() {
        // Mid-track duplicates are still suppressed.
        let h = playingHarness(seek: 0, duration: 200)
        advance(h, 50)
        h.socket.receive(h.nowPlaying(seek: 0, duration: 200))
        XCTAssertEqual(h.session.position, 50, accuracy: 0.001)

        // At the end, a report that is itself at the end is not a restart.
        advance(h, 500)
        h.socket.receive(h.nowPlaying(seek: 200, duration: 200))
        XCTAssertEqual(h.session.position, 200)
        advance(h, 5)
        XCTAssertEqual(h.session.position, 200)

        // Paused at the end is not a restart either.
        h.socket.receive(h.nowPlaying(state: "paused", seek: 200, duration: 200))
        XCTAssertEqual(h.session.position, 200)
        XCTAssertNil(h.pending(.progress))
    }

    func testTickDoesNotDropBelowTheCurrentPositionWhenTheClockRewindsBetweenTicks() {
        let h = playingHarness(seek: 10)
        advance(h, 3)
        XCTAssertEqual(h.session.position, 13, accuracy: 0.001)

        advance(h, -5) // wall clock stepped back past the anchor
        XCTAssertEqual(h.session.position, 13, accuracy: 0.001, "no drop after positive elapsed")
        advance(h, 4) // still behind where we already showed
        XCTAssertEqual(h.session.position, 13, accuracy: 0.001)
        advance(h, 3) // clock has caught up and moves on: 5s since the anchor
        XCTAssertEqual(h.session.position, 15, accuracy: 0.001)
    }

    func testTickNeverMovesBackwardsOrBelowTheAnchorWhenTheClockJumpsBack() {
        let h = playingHarness(seek: 10)
        advance(h, -30)
        XCTAssertEqual(h.session.position, 10, accuracy: 0.001)
    }

    func testProgressTimerStillTicksAtHalfASecond() {
        let h = playingHarness()
        XCTAssertEqual(h.pending(.progress)?.delay, 0.5)
    }

    // MARK: Layout

    func testSetLayoutPersistsAndReportsMetadata() throws {
        let h = Harness()
        h.connectOpen()
        h.session.setLayout("cover")
        XCTAssertEqual(h.session.layout, "cover")
        XCTAssertEqual(h.socket.sent(type: "client_metadata").last?["layout"] as? String, "cover")
        XCTAssertEqual(h.makeSession().layout, "cover")
    }

    func testSetLayoutRejectsUnknownNames() {
        let h = Harness()
        h.connectOpen()
        let before = h.socket.sent.count
        h.session.setLayout("nonsense")
        h.session.setLayout("")
        XCTAssertEqual(h.session.layout, "detailed")
        XCTAssertEqual(h.socket.sent.count, before)
    }

    func testAllSharedLayoutsAreAccepted() {
        let h = Harness()
        for name in ["detailed", "minimal", "fullscreen", "ambient", "cover", "facts-columns", "facts-overlay",
                     "facts-carousel", "basic", "album-wall", "album-gallery", "vu", "spectrum", "visualizer"] {
            h.session.setLayout(name)
            XCTAssertEqual(h.session.layout, name)
        }
    }

    func testAudioSignalRequestedOnlyForSignalLayouts() {
        let h = Harness()
        h.connectOpen()
        for name in ["vu", "spectrum", "visualizer"] {
            h.session.setLayout(name)
            XCTAssertEqual(h.socket.sent(type: "client_metadata").last?["audioSignal"] as? Bool, true, name)
        }
        for name in ["facts-columns", "cover", "detailed", "facts-carousel"] {
            h.session.setLayout(name)
            XCTAssertNil(h.socket.sent(type: "client_metadata").last?["audioSignal"], name)
        }
    }

    func testAudioSignalFlagIsSentOnOpenWhenPersistedLayoutNeedsIt() {
        let h = Harness()
        h.session.setLayout("spectrum")
        h.connectOpen()
        XCTAssertEqual(h.socket.sent(type: "client_metadata").first?["audioSignal"] as? Bool, true)
    }

    // MARK: Audio signal

    private func signalMessage(zone: String = "z1") -> [String: Any] {
        ["type": "audio_signal", "zone_id": zone, "signal": [
            "sample_rate": 96000, "format": "S32_LE",
            "peak_dbfs": [-3.5, -4.0], "rms_dbfs": [-12.0, -13.5],
            "spectrum_dbfs": [-40.0, -30.0, -20.0],
        ] as [String: Any]]
    }

    func testSignalPublishedForSignalLayoutPlayingSelectedZone() throws {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.session.setLayout("vu")
        h.socket.receive(h.nowPlaying(state: "playing"))
        h.socket.receive(signalMessage())
        let signal = try XCTUnwrap(h.session.signal)
        XCTAssertEqual(signal.peaks, [-3.5, -4.0])
        XCTAssertEqual(signal.rms, [-12.0, -13.5])
        XCTAssertEqual(signal.bands, [-40.0, -30.0, -20.0])
    }

    func testSignalBandsEmptyWhenAbsent() throws {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.session.setLayout("vu")
        h.socket.receive(h.nowPlaying())
        h.socket.receive(["type": "audio_signal", "zone_id": "z1", "signal": [
            "sample_rate": 44100, "format": "S32_LE", "peak_dbfs": [-1.0, -2.0], "rms_dbfs": [-9.0, -10.0],
        ] as [String: Any]])
        XCTAssertEqual(try XCTUnwrap(h.session.signal).bands, [])
    }

    func testSignalIgnoredForNonSignalLayoutOtherZoneOrNotPlaying() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying(state: "playing"))

        h.socket.receive(signalMessage())
        XCTAssertNil(h.session.signal, "cover layout does not use the signal")

        h.session.setLayout("spectrum")
        h.socket.receive(signalMessage(zone: "z2"))
        XCTAssertNil(h.session.signal, "other zone")

        h.socket.receive(h.nowPlaying(state: "paused"))
        h.socket.receive(signalMessage())
        XCTAssertNil(h.session.signal, "paused")
    }

    func testSignalExpiresAfterOneSecondAndEachFrameRefreshesIt() throws {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.session.setLayout("visualizer")
        h.socket.receive(h.nowPlaying())
        h.socket.receive(signalMessage())
        let first = try XCTUnwrap(h.pending(.signalExpiry))
        XCTAssertEqual(first.delay, 1.0)

        h.socket.receive(signalMessage())
        XCTAssertTrue(first.cancelled, "a new frame restarts the expiry")
        XCTAssertNotNil(h.session.signal)

        h.fire(.signalExpiry)
        XCTAssertNil(h.session.signal)
    }

    func testSignalClearedWhenPlaybackStopsOrLayoutLeavesSignalViews() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.session.setLayout("vu")
        h.socket.receive(h.nowPlaying())
        h.socket.receive(signalMessage())
        h.socket.receive(h.nowPlaying(state: "paused"))
        XCTAssertNil(h.session.signal)

        h.socket.receive(h.nowPlaying(state: "playing"))
        h.socket.receive(signalMessage())
        XCTAssertNotNil(h.session.signal)
        h.session.setLayout("cover")
        XCTAssertNil(h.session.signal)
        XCTAssertNil(h.pending(.signalExpiry))
    }

    func testSignalClearedOnZoneChangeAndDisconnect() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "A"), ("z2", "B")]))
        h.session.select(zoneID: "z1")
        h.session.setLayout("vu")
        h.socket.receive(h.nowPlaying())
        h.socket.receive(signalMessage())
        h.session.select(zoneID: "z2")
        XCTAssertNil(h.session.signal)

        h.socket.receive(h.nowPlaying(zone: "z2"))
        h.socket.receive(signalMessage(zone: "z2"))
        XCTAssertNotNil(h.session.signal)
        h.socket.serverClose()
        XCTAssertNil(h.session.signal)
    }

    // MARK: Admin replay, display settings, reset

    func testRemoteSettingsReplayAppliesAndPersistsEverything() throws {
        let h = Harness()
        h.connectOpen()
        h.socket.receive([
            "type": "remote_settings", "layout": "minimal", "background": "blur-heavy",
            "fontScaleOverride": 1.5, "artworkScaleOverride": 80,
            "enabledLayouts": ["minimal", "cover", "bogus"], "lockInteractions": true,
            "zoneId": "z7", "zoneName": "Den",
        ])
        let s = h.session!
        XCTAssertEqual(s.layout, "minimal")
        XCTAssertEqual(s.background, "blur-heavy")
        XCTAssertEqual(s.fontScale, 1.5)
        XCTAssertEqual(s.artworkScale, 0.8, accuracy: 0.0001)
        XCTAssertEqual(s.enabledLayouts, ["minimal", "cover"])
        XCTAssertTrue(s.locked)
        XCTAssertEqual(s.zoneID, "z7")
        XCTAssertEqual(h.socket.sent(type: "subscribe").last?["zone_id"] as? String, "z7")
        XCTAssertEqual(h.socket.sent(type: "client_metadata").last?["zoneName"] as? String, "Den")

        let reloaded = h.makeSession()
        XCTAssertEqual(reloaded.layout, "minimal")
        XCTAssertEqual(reloaded.background, "blur-heavy")
        XCTAssertEqual(reloaded.enabledLayouts, ["minimal", "cover"])
        XCTAssertTrue(reloaded.locked)
        XCTAssertEqual(reloaded.zoneID, "z7")
    }

    func testRemoteSettingsAreIdempotentForSameZone() {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        let subscribes = h.socket.sent(type: "subscribe").count
        h.socket.receive(["type": "remote_settings", "zoneId": "z1", "zoneName": "Kitchen", "layout": "cover"])
        XCTAssertEqual(h.socket.sent(type: "subscribe").count, subscribes)
        XCTAssertEqual(h.session.layout, "cover")
        XCTAssertEqual(h.socket.sent(type: "client_metadata").last?["layout"] as? String, "cover")
    }

    func testRemoteSettingsLayoutOnlyReportsAudioSignalNeed() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "remote_settings", "layout": "vu"])
        XCTAssertEqual(h.socket.sent(type: "client_metadata").last?["audioSignal"] as? Bool, true)
    }

    func testRemoteSettingsIgnoreUnknownValuesAndKeepAbsentFields() {
        let h = Harness()
        h.connectOpen()
        h.session.setLayout("cover")
        h.socket.receive(["type": "remote_settings", "layout": "nope", "background": "nope"])
        XCTAssertEqual(h.session.layout, "cover")
        XCTAssertEqual(h.session.background, "black")
        h.socket.receive(["type": "remote_settings", "lockInteractions": true])
        XCTAssertEqual(h.session.layout, "cover", "absent keys leave other settings alone")
        XCTAssertTrue(h.session.locked)
        h.socket.receive(["type": "remote_settings", "lockInteractions": false])
        XCTAssertFalse(h.session.locked)
    }

    func testNullOverridesFallBackToGlobalDisplaySettings() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "display_settings_update", "settings": [
            "fontScale": 1.2, "artworkScale": 90, "idleMode": "off",
        ] as [String: Any]])
        XCTAssertEqual(h.session.fontScale, 1.2, accuracy: 0.0001)
        XCTAssertEqual(h.session.artworkScale, 0.9, accuracy: 0.0001)

        h.socket.receive(["type": "remote_settings", "fontScaleOverride": 2.0, "artworkScaleOverride": 50,
                          "enabledLayouts": ["cover"]])
        XCTAssertEqual(h.session.fontScale, 2.0)
        XCTAssertEqual(h.session.artworkScale, 0.5, accuracy: 0.0001)

        // A later global change must not beat an override.
        h.socket.receive(["type": "display_settings_update", "settings": ["fontScale": 1.1, "artworkScale": 110] as [String: Any]])
        XCTAssertEqual(h.session.fontScale, 2.0)

        h.socket.receive(["type": "remote_settings", "fontScaleOverride": NSNull(),
                          "artworkScaleOverride": NSNull(), "enabledLayouts": NSNull()])
        XCTAssertEqual(h.session.fontScale, 1.1, accuracy: 0.0001)
        XCTAssertEqual(h.session.artworkScale, 1.1, accuracy: 0.0001)
        XCTAssertNil(h.session.enabledLayouts)
    }

    func testDisplaySettingsDefaultsMatchSharedDefaults() {
        let d = DisplaySettings()
        XCTAssertEqual(d.fontScale, 1.0)
        XCTAssertEqual(d.artworkScale, 100)
        XCTAssertEqual(d.idleMode, "off")
        XCTAssertEqual(d.idleLayout, "cover")
        XCTAssertEqual(d.idleDelayMinutes, 5)
        XCTAssertFalse(d.nightDimmingEnabled)
        XCTAssertEqual(d.nightDimmingStart, "22:00")
        XCTAssertEqual(d.nightDimmingEnd, "07:00")
        XCTAssertEqual(d.nightBrightness, 30)
    }

    func testDisplaySettingsUpdateIsExposedAndToleratesMissingFields() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "display_settings_update", "settings": [
            "fontScale": 1.25, "artworkScale": 120, "idleMode": "clock", "idleLayout": "ambient",
            "idleDelayMinutes": 10, "nightDimmingEnabled": true, "nightDimmingStart": "21:30",
            "nightDimmingEnd": "06:45", "nightBrightness": 15,
        ] as [String: Any]])
        XCTAssertEqual(h.session.displaySettings, {
            var s = DisplaySettings()
            s.fontScale = 1.25; s.artworkScale = 120; s.idleMode = "clock"; s.idleLayout = "ambient"
            s.idleDelayMinutes = 10; s.nightDimmingEnabled = true; s.nightDimmingStart = "21:30"
            s.nightDimmingEnd = "06:45"; s.nightBrightness = 15
            return s
        }())

        // An older server omits newer fields; they fall back to defaults instead of dropping the update.
        h.socket.receive(["type": "display_settings_update", "settings": ["idleMode": "black"] as [String: Any]])
        XCTAssertEqual(h.session.displaySettings.idleMode, "black")
        XCTAssertEqual(h.session.displaySettings.nightBrightness, 30)
        XCTAssertEqual(h.session.displaySettings.fontScale, 1.0)
    }

    func testDisplaySettingsRoundTripThroughCodable() throws {
        var s = DisplaySettings()
        s.idleMode = "layout"; s.nightBrightness = 5
        let decoded = try JSONDecoder().decode(DisplaySettings.self, from: JSONEncoder().encode(s))
        XCTAssertEqual(decoded, s)
    }

    func testDisplaySettingsResetWhenSwitchingServers() {
        let h = Harness()
        h.connectOpen("host:3000")
        h.socket.receive(["type": "display_settings_update", "settings": ["idleMode": "clock", "fontScale": 2.0] as [String: Any]])
        h.session.connect("other:3000")
        XCTAssertEqual(h.session.displaySettings, DisplaySettings())
        XCTAssertEqual(h.session.fontScale, 1.0)
    }

    // MARK: Visualizer scene and render scale

    private static let sharedScenes = [
        "echo-bloom", "kaleidoscope", "liquid", "horizon", "analog-vu", "halo",
        "led-ladder", "aurora", "vfd", "vfd-amber", "terrain", "milkdrop",
    ]

    private func lastMetadata(_ h: Harness) throws -> [String: Any] {
        try XCTUnwrap(h.socket.sent(type: "client_metadata").last)
    }

    func testKnownScenesMatchTheTwelveSharedIDs() {
        XCTAssertEqual(Session.knownScenes, Self.sharedScenes)
        XCTAssertEqual(Session.knownScenes.count, 12)
        XCTAssertEqual(Session.defaultScene, "echo-bloom")
        XCTAssertEqual(Session.knownRenderScales, [0.5, 0.75, 1])
    }

    func testSceneDefaultsAndIsReportedInMetadata() throws {
        let h = Harness()
        XCTAssertEqual(h.session.scene, "echo-bloom")
        XCTAssertNil(h.session.visualizerRenderScale)
        h.connectOpen()
        let metadata = try lastMetadata(h)
        XCTAssertEqual(metadata["scene"] as? String, "echo-bloom")
        XCTAssertTrue(metadata["visualizerRenderScale"] is NSNull, "nil means the server/default scale")
    }

    func testEveryRemoteSceneIsAcceptedAndPersisted() {
        let h = Harness()
        h.connectOpen()
        for scene in Self.sharedScenes {
            h.socket.receive(["type": "remote_settings", "scene": scene])
            XCTAssertEqual(h.session.scene, scene)
            XCTAssertEqual(h.makeSession().scene, scene, scene)
        }
    }

    func testRemoteRenderScalesAreAcceptedPersistedAndNullClearsThem() {
        let h = Harness()
        h.connectOpen()
        for scale in [0.5, 0.75, 1.0] {
            h.socket.receive(["type": "remote_settings", "visualizerRenderScale": scale])
            XCTAssertEqual(h.session.visualizerRenderScale, scale)
            XCTAssertEqual(h.makeSession().visualizerRenderScale, scale)
        }
        h.socket.receive(["type": "remote_settings", "visualizerRenderScale": NSNull()])
        XCTAssertNil(h.session.visualizerRenderScale)
        XCTAssertNil(h.makeSession().visualizerRenderScale)
    }

    func testRemoteSceneAndRenderScaleAreIgnoredWhenInvalid() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "remote_settings", "scene": "terrain", "visualizerRenderScale": 0.75])
        for bad: Any in ["nope", "", 3, NSNull()] {
            h.socket.receive(["type": "remote_settings", "scene": bad])
        }
        for bad: Any in [0.6, 2, "0.5", true] {
            h.socket.receive(["type": "remote_settings", "visualizerRenderScale": bad])
        }
        XCTAssertEqual(h.session.scene, "terrain")
        XCTAssertEqual(h.session.visualizerRenderScale, 0.75)
    }

    func testPartialRemoteSettingsLeaveTheOtherVisualizerSettingUntouched() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "remote_settings", "scene": "aurora", "visualizerRenderScale": 0.5])
        h.socket.receive(["type": "remote_settings", "scene": "halo"])
        XCTAssertEqual(h.session.scene, "halo")
        XCTAssertEqual(h.session.visualizerRenderScale, 0.5)
        h.socket.receive(["type": "remote_settings", "visualizerRenderScale": 1.0])
        XCTAssertEqual(h.session.scene, "halo")
        XCTAssertEqual(h.session.visualizerRenderScale, 1.0)
        h.socket.receive(["type": "remote_settings", "layout": "cover"])
        XCTAssertEqual(h.session.scene, "halo")
        XCTAssertEqual(h.session.visualizerRenderScale, 1.0)
    }

    func testFullServerReplayWinsOverLocalVisualizerChoicesAndSurvivesReconnect() throws {
        let h = Harness(seed: ["NowPlaying.scene": "kaleidoscope", "NowPlaying.visualizerRenderScale": 0.5])
        h.connectOpen()
        // The first metadata still tells the server what we have; it decides which wins.
        XCTAssertEqual(try lastMetadata(h)["scene"] as? String, "kaleidoscope")
        XCTAssertEqual(try lastMetadata(h)["visualizerRenderScale"] as? Double, 0.5)

        h.socket.receive(["type": "remote_settings", "layout": "visualizer", "background": "blur-heavy",
                          "scene": "milkdrop", "visualizerRenderScale": 0.75,
                          "lockInteractions": true, "zoneId": "z1", "zoneName": "Kitchen"])
        XCTAssertEqual(h.session.scene, "milkdrop")
        XCTAssertEqual(h.session.visualizerRenderScale, 0.75)
        XCTAssertEqual(h.session.layout, "visualizer")

        // Only the layout's audio-signal need is reported back (once); scene is not echoed as a change.
        let reports = h.socket.sent(type: "client_metadata")
        XCTAssertEqual(reports.count, 2)
        XCTAssertEqual(reports.last?["scene"] as? String, "milkdrop")
        XCTAssertEqual(reports.last?["visualizerRenderScale"] as? Double, 0.75)
        XCTAssertEqual(reports.last?["audioSignal"] as? Bool, true)

        // Reconnect: the saved (server-chosen) values go out, and an identical replay changes nothing.
        h.socket.serverClose()
        h.fire(.reconnect)
        h.socket.open()
        let reopened = try lastMetadata(h)
        XCTAssertEqual(reopened["scene"] as? String, "milkdrop")
        XCTAssertEqual(reopened["visualizerRenderScale"] as? Double, 0.75)
        let sent = h.socket.sent.count
        h.socket.receive(["type": "remote_settings", "layout": "visualizer", "scene": "milkdrop",
                          "visualizerRenderScale": 0.75])
        XCTAssertEqual(h.socket.sent.count, sent)

        let relaunched = h.makeSession()
        XCTAssertEqual(relaunched.scene, "milkdrop")
        XCTAssertEqual(relaunched.visualizerRenderScale, 0.75)
    }

    func testSceneOnlyRemoteChangeSendsNothing() {
        let h = Harness()
        h.connectOpen()
        let sent = h.socket.sent.count
        h.socket.receive(["type": "remote_settings", "scene": "vfd", "visualizerRenderScale": 1.0])
        XCTAssertEqual(h.socket.sent.count, sent)
    }

    func testPersistedInvalidSceneFallsBackToDefault() {
        let h = Harness()
        h.defaults.set("not-a-scene", forKey: "NowPlaying.scene")
        h.defaults.set(0.6, forKey: "NowPlaying.visualizerRenderScale")
        let s = h.makeSession()
        XCTAssertEqual(s.scene, "echo-bloom")
        XCTAssertNil(s.visualizerRenderScale)
    }

    func testClientResetRestoresVisualizerDefaults() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "remote_settings", "scene": "terrain", "visualizerRenderScale": 0.5])
        h.socket.receive(["type": "client_reset"])
        XCTAssertEqual(h.session.scene, "echo-bloom")
        XCTAssertNil(h.session.visualizerRenderScale)
        let relaunched = h.makeSession()
        XCTAssertEqual(relaunched.scene, "echo-bloom")
        XCTAssertNil(relaunched.visualizerRenderScale)
        h.socket.open()
        XCTAssertEqual(h.socket.sent(type: "client_metadata").first?["scene"] as? String, "echo-bloom")
    }

    func testSwitchingServerRestoresVisualizerDefaults() {
        let h = Harness()
        h.connectOpen("a.local:3000")
        h.socket.receive(["type": "remote_settings", "scene": "terrain", "visualizerRenderScale": 0.5])
        h.session.connect("a.local:3000")
        XCTAssertEqual(h.session.scene, "terrain", "same server keeps it")

        h.session.connect("b.local:3000")
        XCTAssertEqual(h.session.scene, "echo-bloom")
        XCTAssertNil(h.session.visualizerRenderScale)
        XCTAssertEqual(h.makeSession().scene, "echo-bloom")
        XCTAssertNil(h.makeSession().visualizerRenderScale)
        h.socket.open()
        let metadata = h.socket.sent(type: "client_metadata").first
        XCTAssertEqual(metadata?["scene"] as? String, "echo-bloom")
        XCTAssertTrue(metadata?["visualizerRenderScale"] is NSNull)
    }

    func testFirstConnectKeepsVisualizerChoicesMadeBeforeConnecting() {
        let h = Harness(seed: ["NowPlaying.scene": "horizon", "NowPlaying.visualizerRenderScale": 1.0])
        h.session.connect("a.local:3000")
        XCTAssertEqual(h.session.scene, "horizon")
        XCTAssertEqual(h.session.visualizerRenderScale, 1.0)
    }

    // MARK: Signal sample rate

    func testSignalCarriesSampleRateFromTheFrame() throws {
        let h = Harness()
        h.connectOpen()
        h.session.select(zoneID: "z1")
        h.session.setLayout("vu")
        h.socket.receive(h.nowPlaying())
        h.socket.receive(signalMessage()) // sample_rate 96000
        XCTAssertEqual(h.session.signal?.sampleRate, 96000)

        func frame(_ rate: Any?) -> [String: Any] {
            var signal: [String: Any] = ["format": "S32_LE", "peak_dbfs": [-1.0, -2.0], "rms_dbfs": [-9.0, -10.0]]
            if let rate { signal["sample_rate"] = rate }
            return ["type": "audio_signal", "zone_id": "z1", "signal": signal]
        }
        h.socket.receive(frame(44100.0))
        XCTAssertEqual(h.session.signal?.sampleRate, 44100)
        h.socket.receive(frame(nil))
        XCTAssertNotNil(h.session.signal)
        XCTAssertNil(h.session.signal?.sampleRate)
        for bad: Any in ["96000", -1, 0, NSNull(), true] {
            h.socket.receive(frame(bad))
            XCTAssertNil(h.session.signal?.sampleRate, "\(bad)")
        }
        XCTAssertEqual(Signal(peaks: [], rms: [], bands: []).sampleRate, nil, "defaults to nil")
    }

    func testEmptyEnabledLayoutsMeansDefaultCycle() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "remote_settings", "enabledLayouts": ["cover"]])
        h.socket.receive(["type": "remote_settings", "enabledLayouts": [String]()])
        XCTAssertNil(h.session.enabledLayouts)
    }

    func testClientResetWipesIdentityAndSettingsButKeepsAddress() throws {
        let h = Harness()
        h.connectOpen()
        let oldId = try XCTUnwrap(h.socket.sent(type: "client_metadata").first?["clientId"] as? String)
        h.socket.receive(["type": "remote_settings", "layout": "cover", "background": "white",
                          "lockInteractions": true, "zoneId": "z1", "zoneName": "Kitchen",
                          "fontScaleOverride": 2, "enabledLayouts": ["cover"]])
        h.socket.receive(h.nowPlaying())
        let socketsBefore = h.sockets.count

        h.socket.receive(["type": "client_reset"])
        let s = h.session!
        XCTAssertEqual(s.address, "http://192.168.1.20:3000")
        XCTAssertEqual(s.layout, "detailed")
        XCTAssertEqual(s.background, "black")
        XCTAssertFalse(s.locked)
        XCTAssertNil(s.zoneID)
        XCTAssertNil(s.enabledLayouts)
        XCTAssertNil(s.track)
        XCTAssertEqual(s.fontScale, 1.0)

        let relaunched = h.makeSession()
        XCTAssertEqual(relaunched.address, "http://192.168.1.20:3000")
        XCTAssertEqual(relaunched.layout, "detailed")
        XCTAssertNil(relaunched.zoneID)

        XCTAssertEqual(h.sockets.count, socketsBefore + 1, "reset reconnects immediately with the new identity")
        h.socket.open()
        let newId = try XCTUnwrap(h.socket.sent(type: "client_metadata").first?["clientId"] as? String)
        XCTAssertNotEqual(oldId.split(separator: ":")[0], newId.split(separator: ":")[0], "new device identity")
        XCTAssertEqual(h.socket.sent(type: "client_metadata").first?["layout"] as? String, "detailed")
    }

    func testServerErrorMessageIsSurfaced() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(["type": "error", "message": "Invalid message format"])
        XCTAssertEqual(h.session.error, "Invalid message format")
    }

    func testMalformedMessagesAreIgnored() {
        let h = Harness()
        h.connectOpen()
        h.socket.onMessage?("not json")
        h.socket.onMessage?("[1,2]")
        h.socket.receive(["type": "unknown_future_message"])
        XCTAssertTrue(h.session.connected)
        XCTAssertNil(h.session.error)
    }

    // MARK: Reconnect and disconnect

    func testUnexpectedCloseSchedulesBackoffReconnectAndResubscribes() throws {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(["type": "queue", "zone_id": "z1", "tracks": [["title": "Next", "artist": "A"]]])
        h.socket.receive(h.nowPlaying())

        h.socket.serverClose()
        XCTAssertFalse(h.session.connected)
        XCTAssertNotNil(h.session.error)
        XCTAssertTrue(h.session.queue.isEmpty)
        XCTAssertNotNil(h.session.track, "keep showing the last track while reconnecting")
        XCTAssertEqual(try XCTUnwrap(h.pending(.reconnect)).delay, 1)

        h.fire(.reconnect)
        XCTAssertEqual(h.sockets.count, 2)
        // Failing again backs off.
        h.socket.serverClose()
        XCTAssertEqual(try XCTUnwrap(h.pending(.reconnect)).delay, 2)
        h.fire(.reconnect)
        h.socket.serverClose()
        XCTAssertEqual(try XCTUnwrap(h.pending(.reconnect)).delay, 4)
        h.fire(.reconnect)

        h.socket.open()
        XCTAssertTrue(h.session.connected)
        XCTAssertNil(h.session.error)
        XCTAssertEqual(h.socket.sentTypes, ["client_metadata", "subscribe"])
        XCTAssertEqual(h.socket.sent(type: "subscribe").first?["zone_id"] as? String, "z1")

        // A successful open resets the backoff.
        h.socket.serverClose()
        XCTAssertEqual(try XCTUnwrap(h.pending(.reconnect)).delay, 1)
    }

    func testBackoffCapsAtThirtySeconds() throws {
        let h = Harness()
        h.session.connect("host:3000")
        var delays: [TimeInterval] = []
        for _ in 0..<8 {
            h.socket.serverClose()
            delays.append(try XCTUnwrap(h.pending(.reconnect)).delay)
            h.fire(.reconnect)
        }
        XCTAssertEqual(delays, [1, 2, 4, 8, 16, 30, 30, 30])
    }

    func testFailedConnectionAttemptSurfacesErrorAndRetries() {
        let h = Harness()
        h.session.connect("host:3000")
        h.socket.serverClose() // never opened
        XCTAssertFalse(h.session.connected)
        XCTAssertNotNil(h.session.error)
        XCTAssertNotNil(h.pending(.reconnect))
    }

    func testMessageBeforeOpenCallbackStillCompletesHandshake() {
        let h = Harness()
        h.session.connect("host:3000")
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        XCTAssertTrue(h.session.connected)
        XCTAssertEqual(h.socket.sent(type: "client_metadata").count, 1)
        h.socket.open()
        XCTAssertEqual(h.socket.sent(type: "client_metadata").count, 1, "handshake runs once")
    }

    func testDisconnectStopsReconnectingAndClosesSocket() {
        let h = Harness()
        h.connectOpen()
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying())
        let socket = h.socket

        h.session.disconnect()
        XCTAssertTrue(socket.closed)
        XCTAssertFalse(h.session.connected)
        XCTAssertNil(h.session.error)
        XCTAssertNil(h.session.track)
        XCTAssertTrue(h.session.zones.isEmpty)
        XCTAssertEqual(h.session.zoneID, "z1", "the zone choice survives for the next connection")
        XCTAssertNil(h.pending(.reconnect))
        XCTAssertNil(h.pending(.progress))

        socket.serverClose() // a late close callback must not resurrect the connection
        XCTAssertNil(h.pending(.reconnect))
        XCTAssertEqual(h.sockets.count, 1)
    }

    func testDisconnectCancelsPendingReconnect() {
        let h = Harness()
        h.connectOpen()
        h.socket.serverClose()
        let timer = h.pending(.reconnect)
        XCTAssertNotNil(timer)
        h.session.disconnect()
        XCTAssertTrue(timer?.cancelled ?? false)
    }

    func testStaleSocketCallbacksAreIgnoredAfterReconnecting() {
        let h = Harness()
        h.connectOpen("host:3000")
        let old = h.socket
        h.session.connect("other:3000")
        XCTAssertTrue(old.closed)
        XCTAssertEqual(h.sockets.count, 2)

        h.session.select(zoneID: "z1")
        old.receive(h.nowPlaying(title: "Stale"))
        old.serverClose()
        XCTAssertNil(h.session.track)
        XCTAssertNil(h.pending(.reconnect))
        XCTAssertEqual(h.socket.url.absoluteString, "ws://other:3000/ws")
    }

    func testConnectingToDifferentServerClearsServerState() {
        let h = Harness()
        h.connectOpen("host:3000")
        h.socket.receive(h.zones([("z1", "Kitchen")]))
        h.socket.receive(h.nowPlaying())
        h.session.connect("other:3000")
        XCTAssertTrue(h.session.zones.isEmpty)
        XCTAssertNil(h.session.track)
        XCTAssertFalse(h.session.connected)
        XCTAssertEqual(h.session.address, "http://other:3000")
    }

    /// Configures a display against server A: zone, layout, background, lock, cycle list and scale overrides.
    private func configuredHarness() throws -> (Harness, deviceID: String) {
        let h = Harness()
        h.connectOpen("a.local:3000")
        h.socket.receive(h.zones([("z1", "Kitchen"), ("z2", "Office")]))
        h.socket.receive(["type": "remote_settings", "layout": "cover", "background": "white",
                          "lockInteractions": true, "zoneId": "z1", "zoneName": "Kitchen",
                          "fontScaleOverride": 2.0, "artworkScaleOverride": 50, "enabledLayouts": ["cover", "vu"]])
        h.socket.receive(h.nowPlaying())
        let clientId = try XCTUnwrap(h.socket.sent(type: "client_metadata").first?["clientId"] as? String)
        return (h, String(clientId.split(separator: ":")[0]))
    }

    func testSwitchingServerResetsSavedPreferencesButKeepsDeviceIdentity() throws {
        let (h, deviceID) = try configuredHarness()

        h.session.connect("b.local:3000")
        let s = h.session!
        XCTAssertNil(s.zoneID)
        XCTAssertEqual(s.layout, "detailed")
        XCTAssertEqual(s.background, "black")
        XCTAssertFalse(s.locked)
        XCTAssertNil(s.enabledLayouts)
        XCTAssertEqual(s.fontScale, 1.0)
        XCTAssertEqual(s.artworkScale, 1.0)
        XCTAssertNil(s.track)
        XCTAssertTrue(s.zones.isEmpty)
        XCTAssertEqual(s.address, "http://b.local:3000")

        // Persisted too: a relaunch must not resurrect server A's choices.
        let relaunched = h.makeSession()
        XCTAssertEqual(relaunched.address, "http://b.local:3000")
        XCTAssertNil(relaunched.zoneID)
        XCTAssertEqual(relaunched.layout, "detailed")
        XCTAssertEqual(relaunched.background, "black")
        XCTAssertFalse(relaunched.locked)
        XCTAssertNil(relaunched.enabledLayouts)

        // The new server sees a clean display under the same device.
        h.socket.open()
        XCTAssertEqual(h.socket.sentTypes, ["client_metadata"], "no zone to subscribe to")
        let metadata = try XCTUnwrap(h.socket.sent(type: "client_metadata").first)
        XCTAssertTrue(metadata["zoneId"] is NSNull)
        XCTAssertTrue(metadata["zoneName"] is NSNull)
        XCTAssertEqual(metadata["layout"] as? String, "detailed")
        XCTAssertEqual(metadata["background"] as? String, "black")
        XCTAssertNil(metadata["audioSignal"])
        XCTAssertTrue((metadata["clientId"] as? String ?? "").hasPrefix(deviceID + ":"))
    }

    func testSwitchingServerDoesNotLeakOldSocketTrafficOrSignal() throws {
        let (h, _) = try configuredHarness()
        h.session.setLayout("vu")
        h.socket.receive(["type": "audio_signal", "zone_id": "z1", "signal": [
            "sample_rate": 44100, "format": "S32_LE", "peak_dbfs": [-1.0, -2.0], "rms_dbfs": [-9.0, -10.0],
        ] as [String: Any]])
        XCTAssertNotNil(h.session.signal)
        let old = h.socket

        h.session.connect("b.local:3000")
        XCTAssertNil(h.session.signal)
        XCTAssertTrue(old.closed)
        old.receive(h.nowPlaying(title: "Old server"))
        XCTAssertNil(h.session.track)
        XCTAssertFalse(h.session.locked)
    }

    func testReconnectingToSameNormalizedServerKeepsPreferences() throws {
        let (h, _) = try configuredHarness()
        h.session.connect("http://A.local:3000/")
        XCTAssertEqual(h.session.zoneID, "z1")
        XCTAssertEqual(h.session.layout, "cover")
        XCTAssertEqual(h.session.background, "white")
        XCTAssertTrue(h.session.locked)
        XCTAssertEqual(h.session.enabledLayouts, ["cover", "vu"])
        XCTAssertEqual(h.session.fontScale, 2.0)
    }

    func testFirstEverConnectKeepsPreferencesChosenBeforeConnecting() {
        let h = Harness()
        h.session.select(zoneID: "z9")
        h.session.setLayout("cover")
        h.session.connect("a.local:3000")
        XCTAssertEqual(h.session.zoneID, "z9")
        XCTAssertEqual(h.session.layout, "cover")
    }

    func testServerSwitchIsJudgedAgainstTheLastConnectedAddressNotAnEditedField() throws {
        let (h, _) = try configuredHarness()
        // UI text fields bind to `address`; editing it must not count as having switched.
        h.session.address = "http://b.local:3000"
        h.session.connect("a.local:3000")
        XCTAssertEqual(h.session.zoneID, "z1", "same server as last connected")

        h.session.address = "http://a.local:3000"
        h.session.connect("b.local:3000")
        XCTAssertNil(h.session.zoneID, "different server than last connected")
    }

    func testDisconnectThenConnectingElsewhereResetsPreferences() throws {
        let (h, _) = try configuredHarness()
        h.session.disconnect()
        XCTAssertEqual(h.session.zoneID, "z1", "disconnect alone keeps the choice")
        h.session.connect("b.local:3000")
        XCTAssertNil(h.session.zoneID)
        XCTAssertFalse(h.session.locked)
    }

    func testReconnectingToSameServerKeepsDisplayedTrack() {
        let h = Harness()
        h.connectOpen("host:3000")
        h.session.select(zoneID: "z1")
        h.socket.receive(h.nowPlaying())
        h.session.connect("host:3000")
        XCTAssertNotNil(h.session.track)
    }
}
