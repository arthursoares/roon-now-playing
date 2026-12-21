import Foundation

/// A Now Playing server found on the local network. Shown to the user, never auto-connected.
struct DiscoveredServer: Identifiable, Equatable, Hashable, Sendable {
    let id: String
    let name: String
    /// HTTP(S) base URL built from the resolved host and port.
    let address: String
}

/// Browses `_roon-nowplay._tcp` over Bonjour and publishes resolved servers.
@MainActor
final class ServerDiscovery: ObservableObject {
    static let serviceType = "_roon-nowplay._tcp."
    static let resolveTimeout: TimeInterval = 5

    @Published private(set) var servers: [DiscoveredServer] = []

    private var browser: NetServiceBrowser?
    private var pending: [String: NetService] = [:]
    private var resolved: [String: DiscoveredServer] = [:]
    private let bridge = Bridge()

    init() {
        bridge.owner = self
    }

    deinit {
        // Delegates are weak; the browser and services are released with us.
        browser?.stop()
    }

    func start() {
        guard browser == nil else { return }
        let browser = NetServiceBrowser()
        browser.delegate = bridge
        self.browser = browser
        browser.searchForServices(ofType: Self.serviceType, inDomain: "local.")
    }

    func stop() {
        browser?.stop()
        browser?.delegate = nil
        browser = nil
        for service in pending.values {
            service.stop()
            service.delegate = nil
        }
        pending.removeAll()
        resolved.removeAll()
        servers = []
    }

    // MARK: - Address building (pure, unit-tested)

    /// Builds the base URL from the *resolved* host and port. A host advertised in TXT is
    /// ignored on purpose because it is untrusted; only `scheme` is read from TXT.
    nonisolated static func address(host: String?, port: Int, txt: [String: Data]?) -> String? {
        guard var host = host?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        while host.hasSuffix(".") { host.removeLast() }
        guard !host.isEmpty, (1...65535).contains(port) else { return nil }
        // Reject anything that could smuggle URL syntax into the authority.
        let forbidden = CharacterSet(charactersIn: "/?#@\\ %[]")
        guard host.rangeOfCharacter(from: forbidden) == nil else { return nil }
        if host.contains(":") { host = "[\(host)]" }
        return "\(scheme(from: txt))://\(host):\(port)"
    }

    nonisolated static func scheme(from txt: [String: Data]?) -> String {
        guard let data = txt?["scheme"],
              let value = String(data: data, encoding: .utf8)?.lowercased(),
              value == "http" || value == "https" else { return "http" }
        return value
    }

    /// First IPv4 address from resolved socket addresses; used when no host name is available.
    nonisolated static func ipv4Host(from addresses: [Data]?) -> String? {
        for data in addresses ?? [] {
            let text: String? = data.withUnsafeBytes { raw -> String? in
                guard raw.count >= MemoryLayout<sockaddr_in>.size,
                      let base = raw.baseAddress else { return nil }
                let sin = base.loadUnaligned(as: sockaddr_in.self)
                guard Int32(sin.sin_family) == AF_INET else { return nil }
                var addr = sin.sin_addr
                var buffer = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
                guard inet_ntop(AF_INET, &addr, &buffer, socklen_t(INET_ADDRSTRLEN)) != nil else { return nil }
                return String(cString: buffer)
            }
            if let text { return text }
        }
        return nil
    }

    // MARK: - Delegate handling

    private static func key(_ service: NetService) -> String {
        "\(service.name).\(service.type)\(service.domain)"
    }

    fileprivate func found(_ service: NetService) {
        guard browser != nil else { return }
        let key = Self.key(service)
        pending[key]?.stop()
        pending[key] = service
        service.delegate = bridge
        service.resolve(withTimeout: Self.resolveTimeout)
    }

    fileprivate func removed(_ service: NetService) {
        let key = Self.key(service)
        if let tracked = pending.removeValue(forKey: key) {
            tracked.stop()
            tracked.delegate = nil
        }
        service.stop()
        service.delegate = nil
        if resolved.removeValue(forKey: key) != nil { publish() }
    }

    fileprivate func didResolve(_ service: NetService) {
        let key = Self.key(service)
        // Ignore results from a service that was removed or replaced meanwhile.
        guard pending[key] === service else { return }
        pending.removeValue(forKey: key)
        let txt = service.txtRecordData().map { NetService.dictionary(fromTXTRecord: $0) }
        let host = service.hostName ?? Self.ipv4Host(from: service.addresses)
        guard let address = Self.address(host: host, port: service.port, txt: txt) else {
            service.delegate = nil
            return
        }
        service.delegate = nil
        resolved[key] = DiscoveredServer(id: key, name: service.name, address: address)
        publish()
    }

    fileprivate func didFail(_ service: NetService) {
        let key = Self.key(service)
        guard pending[key] === service else { return }
        pending.removeValue(forKey: key)
        service.delegate = nil
    }

    fileprivate func searchFailed() {
        browser?.stop()
        browser = nil
    }

    private func publish() {
        servers = resolved.values.sorted {
            $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
        }
    }

    // MARK: - NSObject bridge

    /// Bonjour callbacks arrive on the run loop that started the browser (main).
    private final class Bridge: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
        weak var owner: ServerDiscovery?

        func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
            MainActor.assumeIsolated { owner?.found(service) }
        }

        func netServiceBrowser(_ browser: NetServiceBrowser, didRemove service: NetService, moreComing: Bool) {
            MainActor.assumeIsolated { owner?.removed(service) }
        }

        func netServiceBrowser(_ browser: NetServiceBrowser, didNotSearch errorDict: [String: NSNumber]) {
            MainActor.assumeIsolated { owner?.searchFailed() }
        }

        func netServiceDidResolveAddress(_ sender: NetService) {
            MainActor.assumeIsolated { owner?.didResolve(sender) }
        }

        func netService(_ sender: NetService, didNotResolve errorDict: [String: NSNumber]) {
            MainActor.assumeIsolated { owner?.didFail(sender) }
        }
    }
}
