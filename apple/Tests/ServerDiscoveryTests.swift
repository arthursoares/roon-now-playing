import XCTest
@testable import NowPlaying

final class ServerDiscoveryTests: XCTestCase {
    private func txt(_ pairs: [String: String]) -> [String: Data] {
        pairs.mapValues { Data($0.utf8) }
    }

    func testBuildsHttpAddressFromResolvedHostAndPort() {
        XCTAssertEqual(ServerDiscovery.address(host: "studio.local.", port: 3000, txt: nil),
                       "http://studio.local:3000")
    }

    func testTxtSchemeHonoredButInvalidSchemeFallsBackToHttp() {
        XCTAssertEqual(ServerDiscovery.address(host: "a.local.", port: 443, txt: txt(["scheme": "HTTPS"])),
                       "https://a.local:443")
        XCTAssertEqual(ServerDiscovery.address(host: "a.local.", port: 80, txt: txt(["scheme": "javascript"])),
                       "http://a.local:80")
    }

    func testTxtHostIsIgnored() {
        let record = txt(["host": "evil.example", "scheme": "http"])
        XCTAssertEqual(ServerDiscovery.address(host: "real.local.", port: 3000, txt: record),
                       "http://real.local:3000")
    }

    func testRejectsInvalidHostOrPort() {
        XCTAssertNil(ServerDiscovery.address(host: nil, port: 3000, txt: nil))
        XCTAssertNil(ServerDiscovery.address(host: "", port: 3000, txt: nil))
        XCTAssertNil(ServerDiscovery.address(host: ".", port: 3000, txt: nil))
        XCTAssertNil(ServerDiscovery.address(host: "a.local.", port: -1, txt: nil))
        XCTAssertNil(ServerDiscovery.address(host: "a.local.", port: 0, txt: nil))
        XCTAssertNil(ServerDiscovery.address(host: "a.local.", port: 70000, txt: nil))
        XCTAssertNil(ServerDiscovery.address(host: "a.local/evil@x", port: 3000, txt: nil))
    }

    func testIPv6HostIsBracketed() {
        XCTAssertEqual(ServerDiscovery.address(host: "2001:db8::1", port: 3000, txt: nil),
                       "http://[2001:db8::1]:3000")
    }

    func testIPv4HostFromSocketAddresses() {
        var sin = sockaddr_in()
        sin.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        sin.sin_family = sa_family_t(AF_INET)
        sin.sin_port = UInt16(3000).bigEndian
        inet_pton(AF_INET, "192.168.1.20", &sin.sin_addr)
        let data = withUnsafeBytes(of: &sin) { Data($0) }
        XCTAssertEqual(ServerDiscovery.ipv4Host(from: [Data([1, 2]), data]), "192.168.1.20")
        XCTAssertNil(ServerDiscovery.ipv4Host(from: nil))
    }

    @MainActor
    func testStartStopIsIdempotentAndClearsServers() {
        let discovery = ServerDiscovery()
        discovery.start()
        discovery.start()
        discovery.stop()
        discovery.stop()
        XCTAssertTrue(discovery.servers.isEmpty)
    }
}
