import SwiftUI
import simd

struct VisualizerArtwork {
    let image: UIImage
    let palette: [Color]

    static func load(_ url: URL) async -> Self? {
        guard let (data, response) = try? await URLSession.shared.data(from: url),
              (response as? HTTPURLResponse)?.statusCode == 200,
              !Task.isCancelled, let source = UIImage(data: data),
              let image = source.preparingThumbnail(of: CGSize(width: 512, height: 512)),
              let cg = image.cgImage else { return nil }
        return Self(image: image, palette: palette(from: cg))
    }

    // Same 48px / seven-cluster, warm-to-cool mapping as visualizer/palette.ts.
    private static func palette(from image: CGImage) -> [Color] {
        typealias RGB = SIMD3<Double>
        let neutral = VisualizerLevels().palette
        let side = 48
        guard let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8,
                                      bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
              let bytes = context.data?.assumingMemoryBound(to: UInt8.self) else { return neutral }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        var pixels: [RGB] = []
        for i in stride(from: 0, to: side * side * 4, by: 4) {
            pixels.append(RGB(Double(bytes[i]), Double(bytes[i + 1]), Double(bytes[i + 2])) / 255)
        }
        let weights = RGB(0.299, 0.587, 0.114)
        pixels.sort { dot($0, weights) < dot($1, weights) }
        var centers = (0..<7).map { pixels[(2 * $0 + 1) * pixels.count / 14] }
        var counts: [Int] = []
        for _ in 0..<10 {
            var sums = Array(repeating: RGB.zero, count: 7)
            counts = Array(repeating: 0, count: 7)
            for pixel in pixels {
                var best = 0
                var distance = Double.infinity
                for i in centers.indices {
                    let d = simd_distance_squared(pixel, centers[i])
                    if d < distance { best = i; distance = d }
                }
                sums[best] += pixel
                counts[best] += 1
            }
            for i in centers.indices where counts[i] > 0 { centers[i] = sums[i] / Double(counts[i]) }
        }
        func lightness(_ c: RGB) -> Double { (c.max() + c.min()) / 2 }
        func hue(_ c: RGB) -> Double {
            let span = c.max() - c.min()
            let h: Double
            if c.max() == c.x { h = (c.y - c.z) / span }
            else if c.max() == c.y { h = 2 + (c.z - c.x) / span }
            else { h = 4 + (c.x - c.y) / span }
            return (h + 6.5).truncatingRemainder(dividingBy: 6)
        }
        let clusters = centers.indices.filter { counts[$0] * 40 > pixels.count }.map { centers[$0] }
        let colorful = clusters.filter { c in
            let l = lightness(c)
            return l > 0.12 && l < 0.92 && c.max() - c.min() > 0.2 * (1 - abs(2 * l - 1))
        }
        let stops = colorful.count >= 2 ? colorful.sorted { hue($0) < hue($1) }
                                         : clusters.sorted { lightness($0) < lightness($1) }
        guard !stops.isEmpty else { return neutral }
        return (0..<24).map { band in
            let t = Double(band * (stops.count - 1)) / 23
            let a = stops[Int(t)], b = stops[min(Int(t) + 1, stops.count - 1)]
            let rgb = a + (b - a) * (t - floor(t))
            return Color(red: rgb.x, green: rgb.y, blue: rgb.z)
        }
    }
}
