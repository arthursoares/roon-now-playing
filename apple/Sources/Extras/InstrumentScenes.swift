import CoreText
import SwiftUI
import UIKit
import simd

struct InstrumentScenes: View {
    let scene: String
    let artwork: UIImage?
    let levels: VisualizerLevels
    let time: Double
    let track: Track?
    let position: Double
    let sampleRate: Int?
    let playing: Bool

    @State private var history = SpectrumHistory()
    @State private var marquee: DotMatrix?

    private var title: String? {
        guard scene == "vfd" || scene == "vfd-amber" else { return nil }
        return track.map { "\($0.artist) - \($0.title)" } ?? "NOW PLAYING"
    }

    var body: some View {
        Canvas(opaque: true) { context, size in
            guard size.width > 0, size.height > 0 else { return }
            let screen = Path(CGRect(origin: .zero, size: size))
            context.fill(screen, with: .color(.black))
            switch scene {
            case "horizon":
                horizon(&context, size)
            case "analog-vu":
                analog(&context, size)
            case "vfd", "vfd-amber":
                vfd(&context, size)
            case "terrain":
                terrain(&context, size)
            default:
                break
            }
        }
        .ignoresSafeArea()
        .onChange(of: title, initial: true) { _, text in
            marquee = text.map(DotMatrix.init)
        }
        .onChange(of: time, initial: true) { _, now in
            // The parent freezes the motion clock at zero for Reduce Motion.
            if now > 0 && (scene == "terrain" || scene == "horizon") {
                history.push(scene == "terrain" ? levels.levels : levels.slow, at: now, scene: scene)
            } else if !history.rows.isEmpty {
                history = SpectrumHistory()
            }
        }
        .accessibilityLabel(Text(title ?? "Audio visualizer"))
    }
}

// Keep the newest sample first. Use the caller's clock, not the device's refresh rate.
private struct SpectrumHistory {
    var rows: [[Double]] = []
    private var frame = 0
    private var scene = ""

    mutating func push(_ bands: [Double], at time: Double, scene: String) {
        let next = Int(floor(time * 30))
        let count = next - frame
        if self.scene != scene || count < 0 || count > 15 {
            rows = [bands]
        } else if count > 0 {
            rows.insert(contentsOf: repeatElement(bands, count: count), at: 0)
            if rows.count > 128 { rows.removeLast(rows.count - 128) }
        } else {
            return
        }
        self.scene = scene
        frame = next
    }
}

private typealias RGB = SIMD3<Double>

private func vivid(_ color: Color, minimum: Double = 0) -> RGB {
    let c = color.resolve(in: EnvironmentValues())
    let rgb = RGB(Double(c.red), Double(c.green), Double(c.blue))
    let peak = rgb.max()
    if peak < 0.007 { return RGB(repeating: minimum) }
    return rgb * max(1 / max(0.35, peak), minimum / peak)
}

private func ink(_ rgb: RGB) -> Color {
    Color(red: rgb.x, green: rgb.y, blue: rgb.z)
}

// MARK: - Horizon

private extension InstrumentScenes {
    func horizon(_ context: inout GraphicsContext, _ size: CGSize) {
        let pitch = size.width * 0.84 / 24
        let baseline = size.height * 0.66
        let span = size.height * 0.48
        let rows = history.rows
        let screen = Path(CGRect(origin: .zero, size: size))
        context.fill(screen, with: .color(Color(white: 0.012)))
        context.blendMode = .plusLighter
        for i in 0..<24 {
            let x = size.width * 0.08 + (Double(i) + 0.14) * pitch
            let width = pitch * 0.72
            let height = levels.slow[i] * span
            let peak = levels.peaks[i] * span
            let color = ink(vivid(levels.palette[i]))
            // Rising, exponentially fading impressions of the actual slow bars.
            for age in stride(from: 2, to: min(rows.count, 38), by: 3) {
                let old = rows[age][i] * span
                guard old > 0.5 else { continue }
                let top = baseline - old - Double(age) * size.height * 0.006
                let trail = CGRect(x: x, y: top, width: width, height: old)
                context.fill(Path(trail), with: .color(color.opacity(0.43 * exp(-0.15 * Double(age)))))
            }
            if height > 0.5 {
                let bar = CGRect(x: x, y: baseline - height, width: width, height: height)
                context.fill(Path(bar), with: .linearGradient(Gradient(colors: [color, color.opacity(0.5)]),
                    startPoint: CGPoint(x: x, y: bar.minY), endPoint: CGPoint(x: x, y: baseline)))
                let reflection = CGRect(x: x, y: baseline, width: width, height: height * 0.6)
                context.fill(Path(reflection), with: .linearGradient(Gradient(colors: [color.opacity(0.3), .clear]),
                    startPoint: CGPoint(x: x, y: baseline), endPoint: CGPoint(x: x, y: reflection.maxY)))
            }
            if peak > 0.5 {
                let cap = CGRect(x: x, y: baseline - peak - size.height * 0.014,
                                 width: width, height: size.height * 0.008)
                context.fill(Path(cap), with: .color(.white.opacity(0.9)))
            }
        }
        context.blendMode = .normal
        let unit = min(size.width, size.height)
        context.fill(screen, with: .radialGradient(Gradient(colors: [.clear, .black]),
            center: CGPoint(x: size.width / 2, y: size.height / 2), startRadius: unit * 0.35, endRadius: unit * 1.3))
    }
}

// MARK: - Twin analog

private extension InstrumentScenes {
    func analog(_ context: inout GraphicsContext, _ size: CGSize) {
        let unit = min(size.width, size.height)
        let scale = min(unit, (size.width - 0.08 * unit) / 1.525)
        let panel = Path(CGRect(origin: .zero, size: size))
        context.fill(panel, with: .linearGradient(Gradient(colors: [Color(white: 0.022), Color(white: 0.013)]),
            startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))
        for channel in 0..<2 {
            var meter = context
            let center = size.width / 2 + (channel == 0 ? -0.385 : 0.385) * scale
            meter.translateBy(x: center - 0.34 * scale, y: size.height / 2 - 0.08 * unit - 0.17 * scale)
            meter.scaleBy(x: scale * 0.34 / 300, y: scale * 0.34 / 300)
            drawMeter(&meter, channel: channel)
        }
    }

    func drawMeter(_ context: inout GraphicsContext, channel: Int) {
        // Work in the same 600 × 300 paper coordinates as the web meter face.
        let face = CGRect(x: 0, y: 0, width: 600, height: 300)
        let ink = Color(red: 0.11, green: 0.075, blue: 0.04)
        let red = Color(red: 0.8, green: 0.15, blue: 0.04)
        let warm = Color(red: 1, green: 0.55, blue: 0.13)
        let housing = Path(face.insetBy(dx: -33, dy: -33))
        var glow = context
        glow.addFilter(.shadow(color: warm.opacity(0.23), radius: 48))
        glow.fill(housing, with: .color(Color(white: 0.072)))
        var lip = context
        lip.addFilter(.shadow(color: warm.opacity(0.72), radius: 14))
        lip.fill(Path(face), with: .color(warm))
        context.clip(to: Path(face))
        var lamp = context
        lamp.scaleBy(x: 1, y: 1 / 1.7)
        lamp.fill(Path(CGRect(x: 0, y: 0, width: 600, height: 510)), with: .radialGradient(
            Gradient(colors: [Color(red: 1, green: 1, blue: 0.88), Color(red: 1, green: 0.93, blue: 0.55),
                              Color(red: 1, green: 0.75, blue: 0.21), Color(red: 0.98, green: 0.43, blue: 0.08)]),
            center: CGPoint(x: 300, y: 459), startRadius: 30, endRadius: 610))
        context.fill(Path(face), with: .linearGradient(Gradient(colors: [.black.opacity(0.55), .clear]),
            startPoint: .zero, endPoint: CGPoint(x: 0, y: 27)))
        for edge in [0.0, 600.0] {
            context.fill(Path(face), with: .linearGradient(Gradient(colors: [.black.opacity(0.25), .clear]),
                startPoint: CGPoint(x: edge, y: 0), endPoint: CGPoint(x: edge == 0 ? 18 : 582, y: 0)))
        }

        let pivot = CGPoint(x: 300, y: 390)
        func scale(_ vu: Double) -> Double {
            if vu <= -10 { return (vu + 20) / 10 * 0.24 }
            if vu <= -3 { return 0.24 + (vu + 10) / 7 * 0.29 }
            return 0.53 + (vu + 3) / 6 * 0.47
        }
        func point(_ position: Double, _ radius: Double) -> CGPoint {
            let angle = (position * 96 - 48) * .pi / 180
            return CGPoint(x: pivot.x + radius * sin(angle), y: pivot.y - radius * cos(angle))
        }
        func label(_ value: String, _ at: CGPoint, _ size: CGFloat, _ weight: Font.Weight,
                   _ color: Color, anchor: UnitPoint = .center) {
            let text = Text(verbatim: value).font(.system(size: size, weight: weight)).foregroundColor(color)
            context.draw(text, at: at, anchor: anchor)
        }
        var zone = Path()
        zone.addArc(center: pivot, radius: 296, startAngle: .degrees(scale(0) * 96 - 138),
                    endAngle: .degrees(-42), clockwise: false)
        context.stroke(zone, with: .color(red), lineWidth: 10)
        for vu in [-20, -15, -10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3] {
            let minor = [-15, -9, -8, -6, -4].contains(vu)
            let pos = scale(Double(vu))
            let color = vu > 0 ? red : ink
            var tick = Path()
            tick.move(to: point(pos, minor ? 302 : 300))
            tick.addLine(to: point(pos, minor ? 316 : 324))
            context.stroke(tick, with: .color(color), lineWidth: minor ? 2 : 3.5)
            if !minor { label(String(abs(vu)), point(pos, 350), 30, .semibold, color) }
        }
        for percent in stride(from: 0, through: 100, by: 20) {
            let pos = percent == 0 ? 0 : scale(20 * log10(Double(percent) / 100))
            let dot = point(pos, 276)
            context.fill(Path(ellipseIn: CGRect(x: dot.x - 4.5, y: dot.y - 4.5, width: 9, height: 9)), with: .color(ink))
            label(String(percent), point(pos, 252), 17, .medium, ink)
        }
        label("−", CGPoint(x: 40, y: 30), 38, .bold, ink)
        label("+", CGPoint(x: 560, y: 30), 38, .bold, red)
        label("vu", CGPoint(x: 570, y: 258), 54, .heavy, ink, anchor: .trailing)
        label(channel == 0 ? "L" : "R", CGPoint(x: 24, y: 270), 20, .semibold, ink.opacity(0.64), anchor: .leading)

        var needle = Path()
        needle.move(to: pivot)
        needle.addLine(to: point(levels.needle[channel], 294 * 1.04))
        var hand = context
        hand.addFilter(.shadow(color: .black.opacity(0.42), radius: 3.5, x: 10.6, y: -3.5))
        hand.stroke(needle, with: .color(Color(white: 0.04)), style: StrokeStyle(lineWidth: 3.4, lineCap: .round))
        context.fill(Path(face), with: .linearGradient(Gradient(colors: [.white.opacity(0.085), .clear]),
            startPoint: .zero, endPoint: CGPoint(x: 80, y: 160)))
    }
}

// MARK: - Vacuum fluorescent display

/// Rasterize the title once per change, at one pixel per phosphor dot. Core Text
/// provides fallback glyphs for artist names outside the monospaced font.
private struct DotMatrix {
    private let width: Int
    private let pixels: [UInt8]
    private static let pitch = 720 * 0.11 / 12
    private static let columns = Int(1300 * 0.69 / pitch)
    private static func dot(_ x: Int, _ y: Int) -> CGRect {
        CGRect(x: 65 + (Double(x) + 0.12) * pitch, y: 36 + (Double(y) + 0.08) * pitch,
               width: pitch * 0.76, height: pitch * 0.84)
    }
    private static let grid: Path = {
        var path = Path()
        for x in 0..<columns {
            for y in 0..<12 { path.addEllipse(in: dot(x, y)) }
        }
        return path
    }()

    init(_ text: String) {
        let label = NSAttributedString(string: text.uppercased(), attributes: [
            .font: UIFont(name: "CourierNewPS-BoldMT", size: 11) ?? UIFont.monospacedSystemFont(ofSize: 11, weight: .bold),
            .foregroundColor: UIColor.white,
        ])
        let line = CTLineCreateWithAttributedString(label)
        let stride = min(16384, Int(ceil(CTLineGetTypographicBounds(line, nil, nil, nil))) + 40)
        var bytes = [UInt8](repeating: 0, count: stride * 12)
        bytes.withUnsafeMutableBytes { data in
            guard let g = CGContext(data: data.baseAddress, width: stride, height: 12, bitsPerComponent: 8,
                                    bytesPerRow: stride, space: CGColorSpaceCreateDeviceGray(),
                                    bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
            g.textPosition = CGPoint(x: 2, y: 2)
            CTLineDraw(line, g)
        }
        pixels = bytes
        width = stride
    }

    func draw(_ context: inout GraphicsContext, _ color: Color, time: Double) {
        let scroll = width >= Self.columns
        let start = scroll ? Int(floor(time * 12)) % width : -(Self.columns - (width - 36)) / 2
        var lit = Path()
        for x in 0..<Self.columns {
            let column = scroll ? (x + start + width) % width : x + start
            guard column >= 0, column < width else { continue }
            for y in 0..<12 where pixels[y * width + column] >= 128 {
                lit.addEllipse(in: Self.dot(x, y))
            }
        }
        context.fill(Self.grid, with: .color(color.opacity(0.042)))
        context.fill(lit, with: .color(color))
    }
}

private extension InstrumentScenes {
    func vfd(_ context: inout GraphicsContext, _ size: CGSize) {
        let amber = scene == "vfd-amber"
        let phos = amber ? Color(red: 1, green: 0.66, blue: 0.2) : Color(red: 0.32, green: 1, blue: 0.84)
        let accent = Color(red: 1, green: amber ? 0.35 : 0.62, blue: 0.18)
        let red = Color(red: 1, green: 0.28, blue: 0.16)
        let bezel = Path(CGRect(origin: .zero, size: size))
        context.fill(bezel, with: .linearGradient(Gradient(colors: [Color(white: 0.027), Color(white: 0.035)]),
            startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))

        // All of the legends, segments and dot pitches share a 1300 × 720 window.
        let scale = min(size.height / 1000, size.width * 0.95 / 1300)
        context.translateBy(x: (size.width - 1300 * scale) / 2, y: (size.height - 720 * scale) / 2)
        context.scaleBy(x: scale, y: scale)
        let window = Path(CGRect(x: 0, y: 0, width: 1300, height: 720))
        let glass = Color(red: 0.012, green: 0.016, blue: 0.018)
        context.fill(window, with: .linearGradient(Gradient(colors: [glass, Color(white: 0.046), glass]),
            startPoint: CGPoint(x: 42, y: -205), endPoint: CGPoint(x: -52, y: 280)))
        var display = context
        display.addFilter(.shadow(color: phos.opacity(0.48), radius: 6 * scale, blendMode: .plusLighter))
        display.addFilter(.shadow(color: phos.opacity(0.28), radius: 19 * scale, blendMode: .plusLighter))
        display.drawLayer { layer in
            marquee?.draw(&layer, phos, time: time)
            clock(&layer, phos)
            equalizer(&layer, phos, accent, red)
        }
        // Fine screen mesh and the three horizontal heater filaments.
        var mesh = Path()
        for x in stride(from: 0, to: 1300, by: 3) {
            mesh.move(to: CGPoint(x: x, y: 0))
            mesh.addLine(to: CGPoint(x: x, y: 720))
        }
        for y in stride(from: 0, to: 720, by: 3) {
            mesh.move(to: CGPoint(x: 0, y: y))
            mesh.addLine(to: CGPoint(x: 1300, y: y))
        }
        context.stroke(mesh, with: .color(.black.opacity(0.24)), lineWidth: 0.9)
        for y in [0.19, 0.5, 0.86] {
            context.fill(Path(CGRect(x: 0, y: y * 720 - 1, width: 1300, height: 2)), with: .color(.black.opacity(0.3)))
        }
    }

    func equalizer(_ context: inout GraphicsContext, _ phos: Color, _ accent: Color, _ red: Color) {
        func label(_ value: String, _ x: Double, _ y: Double, _ color: Color, _ size: CGFloat,
                   _ anchor: UnitPoint = .center) {
            let text = Text(verbatim: value).font(.system(size: size, weight: .bold)).foregroundColor(color)
            context.draw(text, at: CGPoint(x: x * 1300, y: y * 720), anchor: anchor)
        }
        func lit(_ index: Int, of count: Int, level: Double, peak: Double) -> Bool {
            let center = (Double(index) + 0.5) / Double(count)
            // Suppress sub-byte release tails so silence never lights the first segment.
            return center <= level || (peak >= 0.5 / 255 && abs(center - peak) <= 0.5 / Double(count))
        }
        let frequencies = ["75", "120", "190", "300", "500", "800", "1.2K", "2K", "3.2K", "5K", "8K", "12K"]
        label("SPECTRUM", 0.08, 0.2, accent, 16, .leading)
        for (k, frequency) in frequencies.enumerated() {
            let i = k * 2
            let level = max(levels.levels[i], levels.levels[i + 1])
            let peak = max(levels.peaks[i], levels.peaks[i + 1])
            let x = 0.08 + Double(k) * 0.06
            label(frequency, x + 0.03, 0.835, phos, 15)
            for row in 0..<16 {
                let on = lit(row, of: 16, level: level, peak: peak)
                let color = row >= 13 ? accent : phos
                let rect = CGRect(x: x * 1300 + 9.36, y: 576 - (Double(row) + 0.8) * 26.1,
                                  width: 59.28, height: 15.66)
                context.fill(Path(rect), with: .color(color.opacity(on ? 1 : 0.06)))
            }
        }
        for channel in 0..<2 {
            let y = 0.875 + Double(channel) * 0.055
            label(channel == 0 ? "L" : "R", 0.09, y + 0.0175, phos, 18)
            for i in 0..<24 {
                let on = lit(i, of: 24, level: levels.needle[channel], peak: levels.needleMax[channel])
                let color = i >= 20 ? red : phos
                let pitch = 1300 * 0.68 / 24
                let rect = CGRect(x: 156 + (Double(i) + 0.15) * pitch, y: y * 720, width: pitch * 0.7, height: 25.2)
                context.fill(Path(rect), with: .color(color.opacity(on ? 1 : 0.06)))
            }
        }
        label("0", 0.815, 0.24, phos, 15, .leading)
        label("-20", 0.815, 0.51, phos, 15, .leading)
        label("-40", 0.815, 0.78, phos, 15, .leading)
        label("STEREO", 0.905, 0.3, accent, 18)
        label("PCM", 0.905, 0.4, phos, 18)
        if let sampleRate, sampleRate > 0 {
            let rate = String(format: "%.1f", Double(sampleRate) / 1000)
            label((rate.hasSuffix(".0") ? String(rate.dropLast(2)) : rate) + " kHz", 0.905, 0.48, phos, 16)
        }
        let clipped = max(levels.clip[0], levels.clip[1]) >= 0.5
        label("PEAK", 0.905, 0.92, red.opacity(clipped ? 1 : 0.07), 18)
    }

    func clock(_ context: inout GraphicsContext, _ color: Color) {
        let duration = track?.duration ?? 0
        let elapsed = track != nil && position.isFinite ? max(0, position) : 0
        let seconds = floor(duration > 0 ? min(elapsed, duration) : elapsed)
        let m = Int(min(99, seconds / 60))
        let s = Int(seconds.truncatingRemainder(dividingBy: 60))
        let digits = [m < 10 ? -1 : m / 10, m % 10, s / 10, s % 10]
        let bright = playing || time == 0 || (time * 0.8).truncatingRemainder(dividingBy: 1) >= 0.5
        let bits = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111]
        let strokes = [
            (0.28, 0.10, 0.72, 0.10), (0.84, 0.17, 0.84, 0.43), (0.84, 0.57, 0.84, 0.83),
            (0.28, 0.90, 0.72, 0.90), (0.16, 0.57, 0.16, 0.83), (0.16, 0.17, 0.16, 0.43),
            (0.28, 0.50, 0.72, 0.50),
        ]
        let width = 39.6
        let origin = 1235 - width * 4.45
        for (index, digit) in digits.enumerated() {
            let mask = track != nil && digit >= 0 ? bits[digit] : 0
            let x = origin + (Double(index) + (index < 2 ? 0 : 0.45)) * width
            var cell = context
            cell.translateBy(x: x + width * (1.0 / 6 - 0.06), y: 39.6)
            cell.concatenate(CGAffineTransform(a: width / 1.5, b: 0, c: width * 0.12, d: 72, tx: 0, ty: 0))
            for (i, stroke) in strokes.enumerated() {
                let on = (mask & (1 << i)) != 0
                var segment = Path()
                segment.move(to: CGPoint(x: stroke.0, y: stroke.1))
                segment.addLine(to: CGPoint(x: stroke.2, y: stroke.3))
                let opacity = on ? (bright ? 1.0 : 0.55) : 0.06
                cell.stroke(segment, with: .color(color.opacity(opacity)), style: StrokeStyle(lineWidth: 0.14, lineCap: .round))
            }
        }
        for y in [0.33, 0.67] {
            let dot = CGRect(x: origin + width * 2.225 - 5, y: 39.6 + y * 72 - 5, width: 10, height: 10)
            context.fill(Path(ellipseIn: dot), with: .color(color.opacity(track != nil && bright ? 1 : 0.06)))
        }
        let progress = duration > 0 ? min(1, elapsed / duration) : 0
        for i in 0..<60 {
            let segment = CGRect(x: 65 + (Double(i) + 0.18) * 19.5, y: 118.8, width: 12.48, height: 10.8)
            let on = (Double(i) + 0.5) / 60 <= progress
            context.fill(Path(segment), with: .color(color.opacity(on ? 0.9 : 0.06)))
        }
    }
}

// MARK: - Terrain

/// Only height and camera position vary per frame. Precompute the polar
/// coordinates and falloff of the 110 × 84 mesh, including its fixed roughness.
private struct TerrainVertex {
    static let columns = 110
    static let rows = 84
    static let grid: [Self] = (0..<(columns * rows)).map { i in
        Self(u: Double(i % columns) / Double(columns - 1), v: Double(i / columns) / Double(rows - 1))
    }

    let x, z, center, falloff: Double
    let band, age: Int
    let bandMix, ageMix: Double

    init(u: Double, v: Double) {
        x = u * 9 - 4.5
        z = v * 8 - 1
        let r = hypot(x, z - 2.4)
        let delay = min(1, r / 3.6)
        let frequency = abs(atan2(x, 2.4 - z)) / .pi * 23
        band = min(22, Int(frequency))
        bandMix = frequency - Double(band)
        age = Int(delay * 127)
        ageMix = delay * 127 - Double(age)
        let hash = sin((u * 127.1 + v * 311.7) * 97) * 43758.5453
        falloff = (1 - delay) * (1 - delay) * 0.75 * (0.75 + 0.5 * (hash - floor(hash)))
        center = 0.7 * exp(-6 * r * r)
    }

    func height(_ history: [[Double]], _ level: Double) -> Double {
        let pulse = center * level
        guard falloff > 0, age < history.count else { return pulse }
        func sample(_ row: [Double]) -> Double {
            row[band] + (row[band + 1] - row[band]) * bandMix
        }
        let a = sample(history[age])
        let b = age + 1 < history.count ? sample(history[age + 1]) : 0
        return pulse + pow(a + (b - a) * ageMix, 2.6) * falloff
    }
}

private extension InstrumentScenes {
    func terrain(_ context: inout GraphicsContext, _ size: CGSize) {
        let eye = SIMD3(sin(time / 9) * 0.25, 1.35, -1.3)
        let back = simd_normalize(eye - SIMD3(0, -0.45, 3))
        let right = simd_normalize(simd_cross(SIMD3(0, 1, 0), back))
        let up = simd_cross(back, right)
        let focal = size.height / (2 * tan(25 * Double.pi / 180))
        let pulse = pow((levels.needle[0] + levels.needle[1]) / 2, 1.5)
        let rows = history.rows
        let columns = TerrainVertex.columns
        let grid = TerrainVertex.grid
        let ramp = terrainRamp()
        // Batch edges by height and depth instead of issuing 27,000 strokes.
        let fogSteps = 14
        let paths = (0..<(ramp.count * fogSteps)).map { _ in CGMutablePath() }
        var points = [CGPoint](repeating: .zero, count: columns + 1)
        var heights = [Double](repeating: 0, count: columns + 1)
        for (i, vertex) in grid.enumerated() {
            let h = vertex.height(rows, pulse)
            let delta = SIMD3(vertex.x, h * 1.15, vertex.z) - eye
            let perspective = focal / -simd_dot(delta, back)
            let point = CGPoint(x: size.width / 2 + simd_dot(delta, right) * perspective,
                                y: size.height / 2 - simd_dot(delta, up) * perspective)
            let fog = (i / columns) * fogSteps / TerrainVertex.rows
            let slot = i % points.count
            func edge(to previous: Int) {
                let index = previous % points.count
                let t = min(1, (h + heights[index]) * 0.9)
                let path = paths[fog * ramp.count + Int((t * Double(ramp.count - 1)).rounded())]
                path.move(to: point)
                path.addLine(to: points[index])
            }
            if i % columns > 0 {
                edge(to: i - 1)
                if i >= columns { edge(to: i - columns - 1) }
            }
            if i >= columns { edge(to: i - columns) }
            points[slot] = point
            heights[slot] = h
        }
        context.blendMode = .plusLighter
        for (i, path) in paths.enumerated() where !path.isEmpty {
            let fog = Double(i / ramp.count) / Double(fogSteps - 1)
            let color = ink(ramp[i % ramp.count] * ((1 - fog * 0.8) * 0.85))
            context.stroke(Path(path), with: .color(color), lineWidth: max(0.65, size.height / 1080))
        }
    }

    func terrainRamp() -> [RGB] {
        let stops = [0, 4, 9, 14, 19, 23].map { vivid(levels.palette[$0], minimum: 0.7) }
        return (0...20).map { step in
            let t = Double(step) / 20
            if artwork == nil {
                return RGB(0.42, 0.26, 1) * (1 - t) + RGB(0.35, 0.95, 1) * t
            }
            let index = min(4, step / 4)
            let fraction = t * 5 - Double(index)
            return stops[index] * (1 - fraction) + stops[index + 1] * fraction
        }
    }
}
