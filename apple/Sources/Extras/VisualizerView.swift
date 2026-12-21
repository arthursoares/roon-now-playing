import SwiftUI

/// Scene geometry and overlay families follow visualizer/scenes.ts and VisualizerLayout.vue.
struct VisualizerView: View {
    @ObservedObject var session: Session
    @State private var artwork: UIImage?
    @State private var levels = VisualizerLevels()
    @State private var time = 0.0
    @State private var presets: PresetCycle?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase

    private var zone: String {
        session.zones.first { $0.id == session.zoneID }?.name ?? ""
    }

    var body: some View {
        let url = session.artworkURL(session.track?.artworkKey)
        GeometryReader { proxy in
            let size = proxy.size
            let unit = min(size.width, size.height)
            let scene = session.scene
            let motion = reduceMotion ? 0 : time
            ZStack(alignment: .bottom) {
                Color.black
                if CoverScenes.sceneIDs.contains(scene) {
                    // The ladder meters sit 0.62 short sides either side of center.
                    // Fit both meters and their labels even in portrait and Split View.
                    let stage = CGSize(width: size.width, height: scene == "led-ladder"
                                       ? min(size.height, size.width / 1.4) : size.height)
                    CoverScenes(scene: scene, artwork: artwork, levels: levels, time: motion,
                                renderScale: session.visualizerRenderScale ?? 0.5)
                        .frame(width: stage.width, height: stage.height)
                        .frame(maxHeight: .infinity)
                    underCover(min(unit, stage.height))
                        .frame(maxHeight: .infinity, alignment: .top)
                        .padding(.top, (size.height - stage.height) / 2 + CoverScenes.captionTop(in: stage))
                } else {
                    if scene == "milkdrop" {
                        milkdrop(size)
                    } else {
                        InstrumentScenes(scene: scene, artwork: artwork, levels: levels, time: motion,
                                         track: session.track, position: session.position,
                                         sampleRate: session.signal?.sampleRate, playing: session.state == "playing")
                    }
                    if scene != "vfd" && scene != "vfd-amber" { strip(size) }
                }
            }
            .foregroundStyle(.white)
            .clipped()
        }
        .task(id: url) {
            artwork = nil
            levels.palette = VisualizerLevels().palette
            guard let url, let cover = await VisualizerArtwork.load(url), !Task.isCancelled,
                  url == session.artworkURL(session.track?.artworkKey) else { return }
            artwork = cover.image
            levels.palette = cover.palette
        }
        .task(id: phase) {
            guard phase == .active else { return }
            let start = CACurrentMediaTime() - time
            while !Task.isCancelled {
                time = CACurrentMediaTime() - start
                let signal = session.signal
                levels.step(signal: signal, time: time)
                // The rotation starts when MilkDrop is shown and is dropped when another scene is,
                // so track, queue and settings updates leave it running.
                if session.scene != "milkdrop" {
                    if presets != nil { presets = nil }
                } else if presets == nil {
                    presets = PresetCycle(count: Self.milkdropPresets, start: time)
                } else {
                    presets?.advance(to: time)
                }
                // Continue decaying to silence, without driving a full-speed idle display.
                do { try await Task.sleep(for: .milliseconds(signal == nil ? 90 : 33)) }
                catch { break }
            }
        }
    }

    /// Compositions in PresetField.metal.
    private static let milkdropPresets = 8

    /// Native stand-in for the web-only Butterchurn pool. With Reduce Motion each preset is a still frame
    /// that follows the smoothed spectrum, and presets still change every 20 seconds by dissolving.
    @ViewBuilder private func milkdrop(_ size: CGSize) -> some View {
        if let presets {
            let still = 7.0
            let bands = reduceMotion ? levels.slow : levels.levels
            let average = { (range: Range<Int>) in range.reduce(0) { $0 + bands[$1] } / Double(range.count) }
            let loudness = reduceMotion ? average(0..<24) : (levels.needle[0] + levels.needle[1]) / 2
            Color.black.colorEffect(ShaderLibrary.presetField(
                .float2(size),
                .float3(Float(presets.current), Float(presets.previous ?? -1), Float(presets.blend(at: time))),
                .float2(Float(reduceMotion ? still : presets.localTime(at: time)),
                        Float(reduceMotion ? still : presets.outgoingTime(at: time))),
                .float4(Float(loudness), Float(average(0..<5)), Float(average(7..<14)), Float(average(15..<24)))))
        } else {
            Color.black
        }
    }

    private func underCover(_ unit: CGFloat) -> some View {
        VStack(spacing: unit * 0.0075) {
            Text(session.track?.title ?? "Nothing playing")
                .font(.system(size: unit * 0.036, weight: .bold))
            Text(session.track?.artist ?? zone)
                .font(.system(size: unit * 0.025)).opacity(0.92)
            if session.track != nil {
                progress(unit, times: false).padding(.top, unit * 0.0085)
            }
        }
        .lineLimit(1)
        .frame(width: unit * CoverScenes.coverSize)
        .shadow(color: .black.opacity(0.65), radius: 6, y: 1)
    }

    private func strip(_ size: CGSize) -> some View {
        let width = size.width
        let side = max(52, width * 0.063)
        let wide = width > size.height
        return VStack(spacing: width * 0.012) {
            Rectangle().fill(.white.opacity(0.2)).frame(height: 1)
            HStack(spacing: width * 0.015) {
                if let artwork {
                    Image(uiImage: artwork).resizable().scaledToFill()
                        .frame(width: side, height: side)
                        .clipShape(RoundedRectangle(cornerRadius: width * 0.005))
                }
                VStack(alignment: .leading, spacing: width * 0.004) {
                    Text(session.track?.title ?? "Nothing playing")
                        .font(.system(size: max(19, width * 0.0205), weight: .semibold))
                    if let track = session.track {
                        Text([track.artist, track.album].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.system(size: max(15, width * 0.014))).opacity(0.77)
                    }
                    if let next = session.queue.first {
                        Text("UP NEXT  \(next.title)").font(.system(size: max(12, width * 0.01))).opacity(0.65)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if wide { progress(size.height, times: true).frame(width: width * 0.26) }
                VStack(alignment: .trailing) {
                    Text(zone)
                    if let rate = session.signal?.sampleRate {
                        Text("\(Double(rate) / 1000, specifier: "%g") kHz").opacity(0.7)
                    }
                }
                .font(.system(size: max(14, width * 0.013))).frame(maxWidth: width * 0.18, alignment: .trailing)
            }
            if !wide { progress(width, times: true) }
        }
        .lineLimit(1)
        .padding(.horizontal, width * 0.038)
        .padding(.top, width * 0.07)
        .padding(.bottom, width * 0.028)
        .background(LinearGradient(colors: [.clear, .black.opacity(0.55), .black.opacity(0.85)],
                                   startPoint: .top, endPoint: .bottom))
    }

    private func progress(_ unit: CGFloat, times: Bool) -> some View {
        ProgressBlock(session: session, theme: .resolve("black"), barHeight: max(2, unit * 0.0045),
                      timeSize: max(12, unit * 0.018), showTime: times)
    }
}
