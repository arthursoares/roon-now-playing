import Foundation
import Combine

// MARK: - Models

struct Zone: Identifiable, Equatable {
    let id: String
    var name: String
}

struct Track: Equatable {
    var title: String
    var artist: String
    var album: String
    var duration: Double
    var artworkKey: String?
}

struct QueueItem: Identifiable, Equatable {
    /// Position in the queue. Titles repeat, so they cannot identify a row.
    var id: Int = 0
    var title: String
    var artist: String
}

struct Album: Identifiable, Equatable {
    var id: String
    var artist: String
    var album: String
    var artworkKey: String?

    init(id: String? = nil, artist: String, album: String, artworkKey: String? = nil) {
        self.id = id ?? "\(artist)\u{0}\(album)"
        self.artist = artist
        self.album = album
        self.artworkKey = artworkKey
    }
}

/// Latest audio meter frame, in raw dBFS. Absent measurements are empty arrays.
struct Signal: Equatable {
    var peaks: [Double]
    var rms: [Double]
    var bands: [Double]
    /// Sample rate in Hz as reported by the frame, if it carried a valid one.
    var sampleRate: Int? = nil
}

/// Server-wide display settings (`display_settings_update`). Defaults match
/// `DEFAULT_DISPLAY_SETTINGS` in the shared package. `artworkScale` is a
/// percentage here; `Session.artworkScale` is the resolved 1 = 100% factor.
struct DisplaySettings: Codable, Equatable {
    var fontScale: Double = 1.0
    var artworkScale: Double = 100
    var idleMode: String = "off"
    var idleLayout: String = "cover"
    var idleDelayMinutes: Int = 5
    var nightDimmingEnabled: Bool = false
    var nightDimmingStart: String = "22:00"
    var nightDimmingEnd: String = "07:00"
    var nightBrightness: Int = 30

    init() {}

    /// Tolerant of missing or mistyped fields so older servers keep working.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = DisplaySettings()
        fontScale = (try? c.decodeIfPresent(Double.self, forKey: .fontScale)) ?? d.fontScale
        artworkScale = (try? c.decodeIfPresent(Double.self, forKey: .artworkScale)) ?? d.artworkScale
        idleMode = (try? c.decodeIfPresent(String.self, forKey: .idleMode)) ?? d.idleMode
        idleLayout = (try? c.decodeIfPresent(String.self, forKey: .idleLayout)) ?? d.idleLayout
        idleDelayMinutes = (try? c.decodeIfPresent(Int.self, forKey: .idleDelayMinutes)) ?? d.idleDelayMinutes
        nightDimmingEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .nightDimmingEnabled)) ?? d.nightDimmingEnabled
        nightDimmingStart = (try? c.decodeIfPresent(String.self, forKey: .nightDimmingStart)) ?? d.nightDimmingStart
        nightDimmingEnd = (try? c.decodeIfPresent(String.self, forKey: .nightDimmingEnd)) ?? d.nightDimmingEnd
        nightBrightness = (try? c.decodeIfPresent(Int.self, forKey: .nightBrightness)) ?? d.nightBrightness
    }
}

// MARK: - Seams (transport and time), injectable for tests

/// A WebSocket. Callbacks must be delivered on the main thread, in order.
protocol SessionSocket: AnyObject {
    var onOpen: (@MainActor () -> Void)? { get set }
    var onMessage: (@MainActor (String) -> Void)? { get set }
    var onClose: (@MainActor () -> Void)? { get set }
    func resume()
    func send(_ text: String)
    func close()
}

enum SessionTimer: Hashable {
    case reconnect
    case signalExpiry
    case progress
}

/// Runs `work` once after `delay`. The returned closure cancels it.
typealias SessionScheduler = @MainActor (SessionTimer, TimeInterval, @escaping @MainActor () -> Void) -> () -> Void
typealias SessionSocketFactory = @MainActor (URL) -> SessionSocket

/// `URLSessionWebSocketTask` transport. Delegate callbacks run on the main queue.
final class URLSessionSocket: NSObject, SessionSocket, URLSessionWebSocketDelegate {
    var onOpen: (@MainActor () -> Void)?
    var onMessage: (@MainActor (String) -> Void)?
    var onClose: (@MainActor () -> Void)?

    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var finished = false

    init(url: URL) {
        super.init()
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: .main)
        self.session = session
        task = session.webSocketTask(with: url)
    }

    func resume() {
        task?.resume()
        receiveNext()
    }

    func send(_ text: String) {
        task?.send(.string(text)) { _ in }
    }

    func close() {
        guard !finished else { return }
        finished = true
        task?.cancel(with: .goingAway, reason: nil)
        session?.invalidateAndCancel()
        task = nil
        session = nil
    }

    private func receiveNext() {
        task?.receive { [weak self] result in
            DispatchQueue.main.async {
                guard let self, !self.finished else { return }
                switch result {
                case .success(let message):
                    switch message {
                    case .string(let text): MainActor.assumeIsolated { self.onMessage?(text) }
                    case .data(let data): MainActor.assumeIsolated { self.onMessage?(String(decoding: data, as: UTF8.self)) }
                    @unknown default: break
                    }
                    self.receiveNext()
                case .failure:
                    self.finish()
                }
            }
        }
    }

    private func finish() {
        guard !finished else { return }
        close()
        MainActor.assumeIsolated { self.onClose?() }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                    didOpenWithProtocol protocol: String?) {
        guard !finished else { return }
        MainActor.assumeIsolated { self.onOpen?() }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        finish()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        finish()
    }
}

// MARK: - Session

/// One display's connection to the Roon Now Playing server: the same wire
/// protocol and per-device identity as the web display, minus any UI.
@MainActor
final class Session: ObservableObject {
    // Saved
    @Published var address: String = ""

    // Connection
    @Published private(set) var connected = false
    @Published var error: String?

    // Zones
    @Published private(set) var zones: [Zone] = []
    @Published private(set) var zoneID: String?

    // Playback for the selected zone
    @Published private(set) var track: Track?
    @Published private(set) var state: String = "stopped"
    @Published private(set) var position: Double = 0
    @Published private(set) var queue: [QueueItem] = []
    @Published private(set) var albums: [Album] = []
    @Published private(set) var signal: Signal?

    // Display configuration (server-authoritative, replayed on connect)
    @Published private(set) var layout: String = "detailed"
    @Published var background: String = "black"
    /// Visualizer scene id, one of `knownScenes`. Server-authoritative, like `layout`.
    @Published private(set) var scene: String = Session.defaultScene
    /// Visualizer render scale (0.5, 0.75 or 1); nil lets the visualizer pick its own.
    @Published private(set) var visualizerRenderScale: Double?
    @Published private(set) var locked = false
    @Published private(set) var enabledLayouts: [String]?
    /// Effective font scale: this display's override, else the global setting.
    @Published private(set) var fontScale: Double = 1.0
    /// Effective artwork scale, 1 = 100%: this display's override, else the global setting.
    @Published private(set) var artworkScale: Double = 1.0
    @Published private(set) var displaySettings = DisplaySettings()

    // Mirrors `LAYOUTS`, `BACKGROUNDS` and the signal views in packages/shared.
    static let knownLayouts: [String] = [
        "detailed", "minimal", "fullscreen", "ambient", "cover", "facts-columns", "facts-overlay",
        "facts-carousel", "basic", "album-wall", "album-gallery", "vu", "spectrum", "visualizer",
    ]
    static let signalLayouts: Set<String> = ["vu", "spectrum", "visualizer"]
    static let knownBackgrounds: [String] = [
        "black", "white", "dominant", "gradient-radial", "gradient-linear", "gradient-linear-multi",
        "gradient-radial-corner", "gradient-mesh", "blur-subtle", "blur-heavy", "duotone", "posterized",
        "gradient-noise", "blur-grain",
    ]
    // Mirrors `VISUALIZER_SCENES` and `VISUALIZER_RENDER_SCALES` in packages/shared.
    static let knownScenes: [String] = [
        "echo-bloom", "kaleidoscope", "liquid", "horizon", "analog-vu", "halo",
        "led-ladder", "aurora", "vfd", "vfd-amber", "terrain", "milkdrop",
    ]
    static let defaultScene = "echo-bloom"
    static let knownRenderScales: [Double] = [0.5, 0.75, 1]
    static let defaultPort = 3000
    static let reconnectDelays: [TimeInterval] = [1, 2, 4, 8, 16, 30]
    static let signalLifetime: TimeInterval = 1
    static let progressInterval: TimeInterval = 0.5

    private enum Key {
        static let address = "NowPlaying.address"
        static let deviceID = "NowPlaying.deviceID"
        static let zoneID = "NowPlaying.zoneID"
        static let zoneName = "NowPlaying.zoneName"
        static let layout = "NowPlaying.layout"
        static let background = "NowPlaying.background"
        static let locked = "NowPlaying.locked"
        static let enabledLayouts = "NowPlaying.enabledLayouts"
        static let scene = "NowPlaying.scene"
        static let renderScale = "NowPlaying.visualizerRenderScale"
        /// Everything the server decides about a display; the device id is deliberately absent.
        static let preferences = [zoneID, zoneName, layout, background, locked, enabledLayouts, scene, renderScale]
    }

    private let defaults: UserDefaults
    private let socketFactory: SessionSocketFactory
    private let scheduler: SessionScheduler
    private let now: () -> Date
    private let sessionSuffix = String(UUID().uuidString.prefix(8)).lowercased()

    private var socket: SessionSocket?
    private var generation = 0
    private var opened = false
    private var wantsConnection = false
    private var reconnectAttempt = 0
    private var subscribedZone: String?
    private var autoSelectSuppressed = false
    /// The selected zone is missing from the server's zone list (Roon offline, regrouped).
    private var zoneVanished = false
    private var metadataSerial = 0
    private var cancels: [SessionTimer: () -> Void] = [:]
    private var progressAnchor: (position: Double, at: Date)?
    /// The last position the server reported; nil until the first report on this connection/zone.
    private var lastServerPosition: Double?
    private var fontScaleOverride: Double?
    private var artworkScaleOverride: Double?

    init(defaults: UserDefaults? = nil,
         socketFactory: SessionSocketFactory? = nil,
         scheduler: SessionScheduler? = nil,
         now: (() -> Date)? = nil) {
        let defaults = defaults ?? .standard
        self.defaults = defaults
        self.socketFactory = socketFactory ?? { URLSessionSocket(url: $0) }
        self.scheduler = scheduler ?? { _, delay, work in
            let task = Task { @MainActor in
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
                guard !Task.isCancelled else { return }
                work()
            }
            return { task.cancel() }
        }
        self.now = now ?? { Date() }

        address = defaults.string(forKey: Key.address) ?? ""
        zoneID = defaults.string(forKey: Key.zoneID)
        if let saved = defaults.string(forKey: Key.layout), Self.knownLayouts.contains(saved) { layout = saved }
        if let saved = defaults.string(forKey: Key.background), Self.knownBackgrounds.contains(saved) { background = saved }
        if let saved = defaults.string(forKey: Key.scene), Self.knownScenes.contains(saved) { scene = saved }
        if defaults.object(forKey: Key.renderScale) != nil,
           Self.knownRenderScales.contains(defaults.double(forKey: Key.renderScale)) {
            visualizerRenderScale = defaults.double(forKey: Key.renderScale)
        }
        locked = defaults.bool(forKey: Key.locked)
        enabledLayouts = Self.normalizedLayouts(defaults.stringArray(forKey: Key.enabledLayouts))
    }

    // MARK: Derived

    /// Server origin derived from the saved address, e.g. `http://192.168.1.20:3000`.
    var serverURL: URL? { address.isEmpty ? nil : URL(string: address) }

    /// `POST` endpoint for generated facts.
    var factsURL: URL? { serverURL?.appendingPathComponent("api/facts") }

    func artworkURL(_ key: String?) -> URL? {
        guard let key, !key.isEmpty, let base = serverURL else { return nil }
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/")
        guard let encoded = key.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        return URL(string: "\(base.absoluteString)/api/artwork/\(encoded)")
    }

    /// Turns user input into `scheme://host[:port]`. A bare host gets the
    /// server's default port; a full URL is taken as written. Paths are dropped.
    static func normalizeAddress(_ raw: String) -> String? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        let hasScheme = text.contains("://")
        if !hasScheme { text = "http://" + text }
        guard let parts = URLComponents(string: text),
              let scheme = parts.scheme?.lowercased(),
              let host = parts.host?.lowercased(), !host.isEmpty else { return nil }
        let secure: Bool
        switch scheme {
        case "http", "ws": secure = false
        case "https", "wss": secure = true
        default: return nil
        }
        let port = parts.port ?? (hasScheme ? nil : defaultPort)
        let hostText = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
        return "\(secure ? "https" : "http")://\(hostText)\(port.map { ":\($0)" } ?? "")"
    }

    // MARK: Commands

    func connect(_ address: String) {
        guard let normalized = Self.normalizeAddress(address) else {
            error = "Enter a server address such as 192.168.1.20:3000"
            return
        }
        // Judge "switched servers" against the last address we connected to, not the
        // `address` property, which UI text fields edit freely before connect().
        let previous = defaults.string(forKey: Key.address) ?? ""
        if normalized != previous {
            closeSocket() // nothing from the old server may land after the reset
            resetServerState()
            // A display's zone, layout and lock belong to the server that assigned them.
            // The very first connect keeps whatever was chosen before connecting.
            if !previous.isEmpty { resetPreferences() }
        }
        self.address = normalized
        defaults.set(normalized, forKey: Key.address)
        error = nil
        wantsConnection = true
        autoSelectSuppressed = false
        reconnectAttempt = 0
        openSocket()
    }

    func disconnect() {
        wantsConnection = false
        error = nil
        closeSocket()
        resetServerState()
    }

    func select(zoneID id: String?) {
        guard let id else {
            autoSelectSuppressed = true
            guard zoneID != nil else { return }
            zoneID = nil
            zoneVanished = false
            defaults.removeObject(forKey: Key.zoneID)
            defaults.removeObject(forKey: Key.zoneName)
            clearPlayback()
            if opened {
                send(["type": "unsubscribe"])
                subscribedZone = nil
                sendMetadata()
            }
            return
        }
        selectZone(id, name: nil)
    }

    func setLayout(_ name: String) {
        guard Self.knownLayouts.contains(name) else { return }
        applyLayout(name)
        sendMetadata()
    }


    // MARK: Connection lifecycle

    private func openSocket() {
        closeSocket()
        guard let url = webSocketURL() else { return }
        generation += 1
        let token = generation
        let socket = socketFactory(url)
        self.socket = socket
        socket.onOpen = { [weak self] in self?.handleOpen(token) }
        socket.onMessage = { [weak self] text in self?.handleMessage(text, token) }
        socket.onClose = { [weak self] in self?.handleClose(token) }
        socket.resume()
    }

    private func closeSocket() {
        generation += 1 // late callbacks from the old socket are now stale
        cancel(.reconnect)
        socket?.onOpen = nil
        socket?.onMessage = nil
        socket?.onClose = nil
        socket?.close()
        socket = nil
        opened = false
        subscribedZone = nil
        zoneVanished = false
        lastServerPosition = nil // the first snapshot of the next connection re-anchors
        connected = false
        queue = []
        clearSignal()
    }

    private func webSocketURL() -> URL? {
        guard var parts = URLComponents(string: address) else { return nil }
        parts.scheme = parts.scheme == "https" ? "wss" : "ws"
        parts.path = "/ws"
        return parts.url
    }

    private func handleOpen(_ token: Int) {
        guard token == generation, !opened else { return }
        opened = true
        connected = true
        error = nil
        reconnectAttempt = 0
        sendMetadata()
        // The server may answer that metadata with a replay of its saved settings. Subscribing
        // does not persist anything server-side, so don't follow it with another (stale) metadata.
        if let zoneID { subscribe(zoneID, reportMetadata: false) }
    }

    private func handleClose(_ token: Int) {
        guard token == generation else { return }
        socket?.close()
        socket = nil
        opened = false
        subscribedZone = nil
        zoneVanished = false
        lastServerPosition = nil // the first snapshot of the next connection re-anchors
        connected = false
        queue = []
        clearSignal()
        guard wantsConnection else { return }
        error = "Connection lost. Reconnecting…"
        let delay = Self.reconnectDelays[min(reconnectAttempt, Self.reconnectDelays.count - 1)]
        arm(.reconnect, after: delay) { [weak self] in
            guard let self, self.wantsConnection else { return }
            self.reconnectAttempt += 1
            self.openSocket()
        }
    }

    // MARK: Outgoing

    private func send(_ object: [String: Any]) {
        guard opened, let socket,
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return }
        socket.send(String(decoding: data, as: UTF8.self))
    }

    private func sendMetadata() {
        guard opened else { return }
        metadataSerial += 1
        var zoneName: Any = NSNull()
        if let id = zoneID, let name = zones.first(where: { $0.id == id })?.name ?? defaults.string(forKey: Key.zoneName) {
            zoneName = name
        }
        var metadata: [String: Any] = [
            "type": "client_metadata",
            "clientId": "\(deviceID()):\(sessionSuffix)",
            "layout": layout,
            "font": "system",
            "background": background,
            "scene": scene,
            "visualizerRenderScale": visualizerRenderScale ?? NSNull(),
            "zoneId": zoneID ?? NSNull(),
            "zoneName": zoneName,
            "userAgent": Self.userAgent,
        ]
        if wantsAudioSignal { metadata["audioSignal"] = true }
        send(metadata)
    }

    /// `reportMetadata` is for local choices the server should learn (it persists metadata).
    /// Server-driven changes and the initial subscription pass `false`.
    private func subscribe(_ zone: String, reportMetadata: Bool) {
        send(["type": "subscribe", "zone_id": zone, "include_queue": true])
        subscribedZone = zone
        if reportMetadata { sendMetadata() }
    }

    private static var userAgent: String {
        #if os(tvOS)
        return "RoonNowPlaying/tvOS"
        #elseif os(iOS)
        return "RoonNowPlaying/iOS"
        #else
        return "RoonNowPlaying/macOS"
        #endif
    }

    private func deviceID() -> String {
        if let saved = defaults.string(forKey: Key.deviceID), !saved.isEmpty { return saved }
        let created = UUID().uuidString.lowercased()
        defaults.set(created, forKey: Key.deviceID)
        return created
    }

    // MARK: Incoming

    private func handleMessage(_ text: String, _ token: Int) {
        guard token == generation else { return }
        // A frame proves the socket is open even if the delegate callback lags.
        handleOpen(token)
        guard let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let type = object["type"] as? String else { return }

        switch type {
        case "zones": handleZones(object)
        case "now_playing": handleNowPlaying(object)
        case "seek": handleSeek(object)
        case "queue": handleQueue(object)
        case "album_history": handleAlbumHistory(object)
        case "audio_signal": handleAudioSignal(object)
        case "remote_settings": handleRemoteSettings(object)
        case "display_settings_update": handleDisplaySettings(object)
        case "client_reset": handleReset()
        case "error": if let message = object["message"] as? String { error = message }
        default: break // connection, admin-only and future messages
        }
    }

    private func handleZones(_ object: [String: Any]) {
        let list = (object["zones"] as? [[String: Any]] ?? []).compactMap { entry -> Zone? in
            guard let id = entry["id"] as? String else { return nil }
            return Zone(id: id, name: entry["display_name"] as? String ?? id)
        }
        zones = list

        guard let current = zoneID else {
            if !autoSelectSuppressed, list.count == 1 {
                selectZone(list[0].id, name: list[0].name, reportMetadata: true)
            }
            return
        }
        if let match = list.first(where: { $0.id == current }) {
            defaults.set(match.name, forKey: Key.zoneName)
            if zoneVanished {
                // The server only sends a snapshot on subscribe, so ask again — once.
                zoneVanished = false
                clearPlayback()
                if opened { subscribe(current, reportMetadata: false) }
            }
        } else if let name = defaults.string(forKey: Key.zoneName),
                  let renamed = list.first(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }) {
            // Roon can reissue zone ids (for example after regrouping); the saved name survives.
            selectZone(renamed.id, name: renamed.name, reportMetadata: true)
        } else if !zoneVanished {
            // Whatever we were showing came from a zone that no longer exists.
            zoneVanished = true
            clearPlayback()
        }
    }

    private func handleNowPlaying(_ object: [String: Any]) {
        guard object["zone_id"] as? String == zoneID, zoneID != nil else { return }
        let newState = object["state"] as? String ?? "stopped"
        let newTrack = (object["track"] as? [String: Any]).map(Self.parseTrack)
        let trackChanged = !Self.sameTrack(track, newTrack)
        let stateChanged = newState != state
        track = newTrack // artwork and other metadata always update
        state = newState
        // A new track with no usable position starts from zero.
        let reported = Self.number(object["seek_position"]) ?? (trackChanged ? 0 : nil)
        // Repeating the same track looks identical on the wire (zero again). If we have
        // already played to the end, that report is a restart, not a duplicate.
        var restarted = false
        if newState == "playing", let duration = newTrack?.duration, duration > 0, position >= duration,
           let target = reported.flatMap(clampPosition), target < duration {
            restarted = true
        }
        applyServerPosition(reported, reanchor: trackChanged || stateChanged || restarted)
        if newState != "playing" { clearSignal() }
    }

    private func handleSeek(_ object: [String: Any]) {
        guard object["zone_id"] as? String == zoneID, zoneID != nil else { return }
        applyServerPosition(Self.number(object["seek_position"]), reanchor: false)
    }

    private func handleQueue(_ object: [String: Any]) {
        guard object["zone_id"] as? String == zoneID, zoneID != nil else { return }
        // null means the queue is unavailable; show nothing rather than stale rows.
        let tracks = object["tracks"] as? [[String: Any]] ?? []
        queue = tracks.enumerated().map { index, entry in
            QueueItem(id: index, title: entry["title"] as? String ?? "", artist: entry["artist"] as? String ?? "")
        }
    }

    private func handleAlbumHistory(_ object: [String: Any]) {
        guard object["zone_id"] as? String == zoneID, zoneID != nil else { return }
        albums = (object["albums"] as? [[String: Any]] ?? []).map { entry in
            let artist = entry["artist"] as? String ?? ""
            let album = entry["album"] as? String ?? ""
            return Album(id: entry["id"] as? String, artist: artist, album: album,
                         artworkKey: entry["artwork_key"] as? String)
        }
    }

    private func handleAudioSignal(_ object: [String: Any]) {
        guard wantsAudioSignal, zoneID != nil, object["zone_id"] as? String == zoneID,
              state == "playing", let frame = object["signal"] as? [String: Any] else { return }
        signal = Signal(peaks: Self.numbers(frame["peak_dbfs"]),
                        rms: Self.numbers(frame["rms_dbfs"]),
                        bands: Self.numbers(frame["spectrum_dbfs"]),
                        sampleRate: Self.number(frame["sample_rate"]).flatMap { rate in
                            rate.isFinite && rate >= 1 && rate < Double(Int.max) ? Int(rate.rounded()) : nil
                        })
        // Meter frames stop when playback stops; don't leave the last one on screen.
        arm(.signalExpiry, after: Self.signalLifetime) { [weak self] in self?.signal = nil }
    }

    private func handleRemoteSettings(_ object: [String: Any]) {
        let serial = metadataSerial
        var layoutChanged = false

        if let name = object["layout"] as? String, Self.knownLayouts.contains(name) {
            layoutChanged = name != layout
            applyLayout(name)
        }
        if let name = object["background"] as? String, Self.knownBackgrounds.contains(name) {
            background = name
            defaults.set(name, forKey: Key.background)
        }
        // Absent keys leave a setting alone; an explicit null clears the render scale.
        if let id = object["scene"] as? String, Self.knownScenes.contains(id) { applyScene(id) }
        if let raw = object["visualizerRenderScale"] {
            if raw is NSNull { applyRenderScale(nil) }
            else if let scale = Self.number(raw), Self.knownRenderScales.contains(scale) { applyRenderScale(scale) }
        }
        if object.keys.contains("fontScaleOverride") { fontScaleOverride = Self.number(object["fontScaleOverride"]) }
        if object.keys.contains("artworkScaleOverride") { artworkScaleOverride = Self.number(object["artworkScaleOverride"]) }
        if object.keys.contains("enabledLayouts") {
            enabledLayouts = Self.normalizedLayouts(object["enabledLayouts"] as? [String])
            if let enabledLayouts { defaults.set(enabledLayouts, forKey: Key.enabledLayouts) }
            else { defaults.removeObject(forKey: Key.enabledLayouts) }
        }
        if let lock = object["lockInteractions"] as? Bool {
            locked = lock
            defaults.set(lock, forKey: Key.locked)
        }
        recomputeScales()

        if let id = object["zoneId"] as? String, !id.isEmpty {
            // The server already holds this zone; don't echo local state back at it.
            selectZone(id, name: object["zoneName"] as? String, reportMetadata: false)
        }
        // The one thing the server cannot infer is a layout change's audio-signal need.
        if layoutChanged, metadataSerial == serial { sendMetadata() }
    }

    private func handleDisplaySettings(_ object: [String: Any]) {
        guard let raw = object["settings"],
              JSONSerialization.isValidJSONObject(raw),
              let data = try? JSONSerialization.data(withJSONObject: raw),
              let decoded = try? JSONDecoder().decode(DisplaySettings.self, from: data) else { return }
        displaySettings = decoded
        recomputeScales()
    }

    /// The server deleted this display. Forget the identity and start over.
    private func handleReset() {
        defaults.removeObject(forKey: Key.deviceID)
        resetPreferences()
        clearPlayback()
        guard wantsConnection else { return }
        reconnectAttempt = 0
        openSocket()
    }

    // MARK: State helpers

    private var wantsAudioSignal: Bool { Self.signalLayouts.contains(layout) }

    private func applyScene(_ id: String) {
        scene = id
        defaults.set(id, forKey: Key.scene)
    }

    private func applyRenderScale(_ scale: Double?) {
        visualizerRenderScale = scale
        if let scale { defaults.set(scale, forKey: Key.renderScale) }
        else { defaults.removeObject(forKey: Key.renderScale) }
    }

    private func applyLayout(_ name: String) {
        layout = name
        defaults.set(name, forKey: Key.layout)
        if !wantsAudioSignal { clearSignal() }
    }

    /// Forgets everything saved about how this display is configured, except its device identity.
    private func resetPreferences() {
        for key in Key.preferences { defaults.removeObject(forKey: key) }
        layout = "detailed"
        background = "black"
        scene = Self.defaultScene
        visualizerRenderScale = nil
        locked = false
        enabledLayouts = nil
        zoneID = nil
        zoneVanished = false
        fontScaleOverride = nil
        artworkScaleOverride = nil
        autoSelectSuppressed = false
        recomputeScales()
    }

    private func selectZone(_ id: String, name: String?, reportMetadata: Bool = true) {
        let changed = id != zoneID
        let resolved = name ?? zones.first(where: { $0.id == id })?.name
        if changed { clearPlayback() }
        zoneVanished = false
        zoneID = id
        defaults.set(id, forKey: Key.zoneID)
        if let resolved { defaults.set(resolved, forKey: Key.zoneName) }
        else if changed { defaults.removeObject(forKey: Key.zoneName) }
        autoSelectSuppressed = false
        if opened, subscribedZone != id { subscribe(id, reportMetadata: reportMetadata) }
    }

    private func clearPlayback() {
        track = nil
        state = "stopped"
        position = 0
        progressAnchor = nil
        lastServerPosition = nil
        queue = []
        albums = []
        clearSignal()
        cancel(.progress)
    }

    /// Clears everything the server told us (a different server, or an explicit disconnect).
    private func resetServerState() {
        zones = []
        clearPlayback()
        displaySettings = DisplaySettings()
        fontScaleOverride = nil
        artworkScaleOverride = nil
        recomputeScales()
    }

    private func recomputeScales() {
        let font = fontScaleOverride ?? displaySettings.fontScale
        let artwork = artworkScaleOverride ?? displaySettings.artworkScale
        fontScale = font > 0 ? font : 1
        artworkScale = (artwork > 0 ? artwork : 100) / 100
    }

    private func clearSignal() {
        signal = nil
        cancel(.signalExpiry)
    }

    // MARK: Progress

    /// Same rule as `useNowPlaying.ts`: a repeated report of the position we already hold
    /// (a duplicate seek, or a same-track update that only changes artwork) must not restart
    /// interpolation, or the bar would snap back to a stale value. Re-anchor when the position
    /// differs, or when `reanchor` says the context changed (track switch, pause/resume).
    private func applyServerPosition(_ reported: Double?, reanchor: Bool) {
        let clamped = reported.flatMap(clampPosition)
        if let target = clamped ?? (reanchor ? clampPosition(position) : nil),
           reanchor || target != lastServerPosition || progressAnchor == nil {
            lastServerPosition = target
            position = target
            progressAnchor = (target, now())
        }
        if state == "playing", (track?.duration ?? 0) > 0 {
            if cancels[.progress] == nil { armProgress() }
        } else {
            cancel(.progress)
        }
    }

    /// Finite, non-negative, and no further than the current track's end. `nil` for NaN/∞.
    private func clampPosition(_ value: Double) -> Double? {
        guard value.isFinite else { return nil }
        let floor = max(0, value)
        guard let duration = track?.duration, duration > 0 else { return floor }
        return min(floor, duration)
    }

    private static func sameTrack(_ a: Track?, _ b: Track?) -> Bool {
        switch (a, b) {
        case (nil, nil): return true
        case let (a?, b?): return a.title == b.title && a.artist == b.artist
            && a.album == b.album && a.duration == b.duration
        default: return false
        }
    }

    private func armProgress() {
        arm(.progress, after: Self.progressInterval) { [weak self] in
            guard let self else { return }
            self.cancels[.progress] = nil
            self.tick()
            if self.state == "playing" { self.armProgress() }
        }
    }

    /// Advances `position` from the last server report; the server only sends seeks sporadically.
    func tick() {
        guard state == "playing", let anchor = progressAnchor, let duration = track?.duration, duration > 0 else { return }
        // Only ever advance: a wall-clock step back (after time had already elapsed) must
        // not rewind the bar. Real rewinds arrive as seeks and re-anchor in applyServerPosition.
        let elapsed = max(0, now().timeIntervalSince(anchor.at))
        let value = min(max(anchor.position + elapsed, position), duration)
        if value.isFinite, value > position { position = value }
    }

    // MARK: Timers

    private func arm(_ kind: SessionTimer, after delay: TimeInterval, _ work: @escaping @MainActor () -> Void) {
        cancel(kind)
        cancels[kind] = scheduler(kind, delay, work)
    }

    private func cancel(_ kind: SessionTimer) {
        cancels.removeValue(forKey: kind)?()
    }

    // MARK: Parsing

    private static func parseTrack(_ entry: [String: Any]) -> Track {
        Track(title: entry["title"] as? String ?? "",
              artist: entry["artist"] as? String ?? "",
              album: entry["album"] as? String ?? "",
              duration: number(entry["duration_seconds"]).flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? 0,
              artworkKey: entry["artwork_key"] as? String)
    }

    private static func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        return n.doubleValue
    }

    private static func numbers(_ value: Any?) -> [Double] {
        (value as? [Any])?.compactMap { number($0) } ?? []
    }

    private static func normalizedLayouts(_ layouts: [String]?) -> [String]? {
        let known = layouts?.filter { knownLayouts.contains($0) } ?? []
        return known.isEmpty ? nil : known
    }
}
