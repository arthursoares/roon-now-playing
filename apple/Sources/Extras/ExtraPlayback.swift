import Foundation
import SwiftUI

@MainActor
struct ExtraPlayback: View {
    @ObservedObject var session: Session
    private let layoutOverride: String?
    private var layout: String { layoutOverride ?? session.layout }

    init(session: Session, layoutOverride: String? = nil) {
        self.session = session
        self.layoutOverride = layoutOverride
    }

    private struct FactKey: Equatable {
        let url: URL
        let zone, artwork: String?
        let metadata: [String: String]
    }

    private struct Facts: Decodable { let facts: [String] }
    @State private var page: (key: FactKey, text: String, index: Int, count: Int)?

    private var factKey: FactKey? {
        guard ["facts-columns", "facts-overlay", "facts-carousel"].contains(layout),
              let track = session.track, let url = session.factsURL else { return nil }
        let metadata = ["artist": track.artist, "album": track.album, "title": track.title]
        guard metadata.values.allSatisfy({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
        else { return nil }
        return FactKey(url: url, zone: session.zoneID, artwork: track.artworkKey, metadata: metadata)
    }

    var body: some View {
        let key = factKey
        ZStack {
            if let track = session.track, let page, page.key == key {
                GeometryReader { proxy in
                    facts(track, page.text, page.index, page.count, proxy.size)
                }
            } else if let track = session.track, ["vu", "spectrum", "visualizer"].contains(layout) {
                GeometryReader { proxy in
                    let unit = min(proxy.size.width, proxy.size.height)
                    VStack(spacing: unit * 0.05) {
                        signalStage
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                        HStack(spacing: unit * 0.025) {
                            artwork(track).frame(width: unit * 0.12, height: unit * 0.12).clipped()
                            caption(track, unit * 0.04)
                            Spacer(minLength: 0)
                        }
                    }
                    .padding(unit * 0.06)
                }
            } else {
                PlaybackView(session: session)
            }
        }
        .foregroundStyle(.white)
        .background(Color.black.ignoresSafeArea())
        .task(id: key) { await rotateFacts(key) }
    }

    private func rotateFacts(_ key: FactKey?) async {
        guard !Task.isCancelled, key == factKey else { return }
        page = nil
        guard let key else { return }
        do {
            try await Task.sleep(for: .milliseconds(500))
            guard key == factKey else { return }
            var request = URLRequest(url: key.url)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(key.metadata)
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return }
            let facts = try JSONDecoder().decode(Facts.self, from: data).facts
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
            var index = 0
            while !facts.isEmpty, !Task.isCancelled, key == factKey {
                page = (key, facts[index], index, facts.count)
                guard facts.count > 1 else { return }
                try await Task.sleep(for: .seconds(25))
                index = (index + 1) % facts.count
            }
        } catch {
            // Loading and failed requests leave the detailed player visible.
        }
    }

    private func artwork(_ track: Track) -> some View {
        let url = session.artworkURL(track.artworkKey)
        return AsyncImage(url: url) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                Color.white.opacity(0.08).overlay { Image(systemName: "music.note").font(.largeTitle) }
            }
        }
        .id(url)
        .accessibilityHidden(true)
    }

    private func caption(_ track: Track, _ size: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: size * 0.15) {
            Text(track.title).fontWeight(.semibold)
            Text([track.artist, track.album].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.system(size: size * session.fontScale * 0.76)).opacity(0.76)
        }
        .font(.system(size: size * session.fontScale))
        .lineLimit(1)
        .minimumScaleFactor(0.65)
    }

    private func facts(_ track: Track, _ text: String, _ index: Int, _ count: Int, _ size: CGSize) -> some View {
        let unit = min(size.width, size.height)
        let columns = layout == "facts-columns"
        let centered = layout == "facts-carousel"
        let wide = size.width > size.height
        let stack = columns && wide ? AnyLayout(HStackLayout(spacing: unit * 0.06))
                                    : AnyLayout(VStackLayout(spacing: unit * 0.04))
        let side = wide ? min(size.width * 0.4, unit * 0.78) : min(size.height * 0.36, unit * 0.68)
        return stack {
            if columns {
                artwork(track).frame(width: side, height: side).clipped()
            }
            VStack(alignment: centered ? .center : .leading, spacing: unit * 0.035) {
                Text(text)
                    .font(.system(size: unit * (columns ? 0.047 : 0.066) * session.fontScale,
                                  weight: .medium, design: .serif))
                    .multilineTextAlignment(centered ? .center : .leading)
                    .minimumScaleFactor(0.46)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: centered ? .center : .bottomLeading)
                    .contentTransition(.opacity)
                    .animation(.easeInOut(duration: 0.35), value: index)
                if count > 1 {
                    HStack(spacing: unit * 0.009) {
                        ForEach(0..<count, id: \.self) { i in
                            Circle().fill(.white.opacity(i == index ? 1 : 0.32))
                                .frame(width: unit * 0.01, height: unit * 0.01)
                        }
                    }
                    .accessibilityHidden(true)
                }
                caption(track, unit * 0.043)
            }
            .frame(maxHeight: columns && wide ? side : .infinity)
        }
        .padding(unit * 0.07)
        .frame(width: size.width, height: size.height)
        .background {
            if !columns {
                Color.black.overlay { artwork(track).blur(radius: centered ? unit * 0.05 : 0) }
                    .clipped()
                    .overlay(LinearGradient(colors: [.black.opacity(centered ? 0.64 : 0.38), .black.opacity(0.9)],
                                            startPoint: .top, endPoint: .bottom))
                    .ignoresSafeArea()
            }
        }
    }

    @ViewBuilder private var signalStage: some View {
        if let signal = session.signal, layout == "spectrum", !signal.bands.isEmpty {
            spectrum(signal.bands)
        } else if let signal = session.signal, signal.rms.count == 2, layout == "vu" {
            GeometryReader { proxy in
                let stack = proxy.size.width > proxy.size.height ? AnyLayout(HStackLayout()) : AnyLayout(VStackLayout())
                stack {
                    meter("L", signal.rms[0])
                    meter("R", signal.rms[1])
                }
            }
        } else if let signal = session.signal, !signal.rms.isEmpty, layout == "visualizer" {
            visualizer(signal)
        } else {
            Text("Waiting for live audio").font(.title2).opacity(0.72)
        }
    }

    private func meter(_ channel: String, _ rms: Double) -> some View {
        Canvas { context, size in
            let radius = min(size.width * 0.5, size.height * 0.75)
            let pivot = CGPoint(x: size.width / 2, y: size.height / 2 + radius * 0.52)
            func point(_ vu: Double, _ distance: CGFloat) -> CGPoint {
                let angle = CGFloat((min(1, pow(10, (vu - 3) / 20)) - 0.5) * 1.8)
                return CGPoint(x: pivot.x + radius * distance * sin(angle),
                               y: pivot.y - radius * distance * cos(angle))
            }
            for tick in -20...3 {
                let value = Double(tick)
                let major = [-20, -10, -6, -3, 0, 3].contains(tick)
                var mark = Path()
                mark.move(to: point(value, major ? 0.89 : 0.95))
                mark.addLine(to: point(value, 1))
                context.stroke(mark, with: .color(tick > 0 ? .red : .white), lineWidth: radius * 0.006)
                if major {
                    let label = Text(tick == 3 ? "+3" : "\(tick)").font(.system(size: radius * 0.08))
                    context.draw(label, at: point(value, 1.1))
                }
            }
            var needle = Path()
            needle.move(to: pivot)
            needle.addLine(to: point(rms + 18, 0.98))
            context.stroke(needle, with: .color(.orange), lineWidth: radius * 0.014)
            let title = Text("\(channel)    0 VU = −18 dBFS").font(.system(size: radius * 0.072, design: .monospaced))
            context.draw(title, at: CGPoint(x: pivot.x, y: pivot.y + radius * 0.11))
        }
        .accessibilityLabel("\(channel) VU")
    }

    private nonisolated static func level(_ db: Double) -> CGFloat { min(1, max(0, (db + 60) / 60)) }

    private func spectrum(_ bands: [Double]) -> some View {
        VStack {
            Canvas { context, size in
                let step = size.width / CGFloat(bands.count)
                let ink = GraphicsContext.Shading.linearGradient(Gradient(colors: [.orange, .mint, .teal]),
                    startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height))
                for (i, db) in bands.enumerated() {
                    let height = size.height * Self.level(db)
                    let bar = CGRect(x: (CGFloat(i) + 0.1) * step, y: size.height - height,
                                     width: step * 0.8, height: height)
                    context.fill(Path(bar), with: ink)
                }
            }
            HStack {
                Text("60 Hz")
                Spacer()
                Text("1 kHz")
                Spacer()
                Text("16 kHz")
            }
            .font(.system(.body, design: .monospaced)).opacity(0.7)
        }
    }

    private func visualizer(_ signal: Signal) -> some View {
        let energy = Self.level(signal.rms.max() ?? -60)
        let crest = Self.level(signal.peaks.max() ?? -60)
        let levels = signal.bands.isEmpty ? signal.rms : signal.bands
        return Canvas { context, size in
            let radius = min(size.width, size.height) * 0.48
            context.translateBy(x: size.width / 2, y: size.height / 2)
            context.blendMode = .plusLighter
            for i in 0..<48 {
                let band = Self.level(levels[i * levels.count / 48])
                let x = radius * (energy * 0.52 + band * 0.48)
                let y = radius * (crest * 0.38 + band * 0.16)
                let ring = Path(ellipseIn: CGRect(x: -x, y: -y, width: 2 * x, height: 2 * y))
                let tint = Color(hue: 0.46 + band * 0.34, saturation: 0.78, brightness: 1)
                context.stroke(ring, with: .color(tint.opacity(0.36)), lineWidth: radius * 0.005)
                context.rotate(by: .degrees(180 / 48.0))
            }
        }
        .accessibilityLabel("Audio visualizer")
    }
}
