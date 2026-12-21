import MetalKit
import QuartzCore
import SwiftUI
import UIKit

/// The six Cover scenes from visualizer/presets/cover.ts, drawn with the Metal port in CoverEffects.metal.
///
/// Fills its whole frame. The album cover sits at the web default geometry (tuning.ts): `coverSize` of the
/// short side, centred horizontally, its centre `coverOffset` short sides above the middle. Title, artist and
/// progress are not drawn here; anchor them at `captionTop(in:)`, `coverSize` short sides wide, as the web's
/// `.visualizer-under` overlay does. Everything animates from `time` and `levels`; silence leaves the meters at
/// rest while the slow motion keeps going, as on the web. A `time` that stops advancing freezes the motion.
struct CoverScenes: View {
    let scene: String
    let artwork: UIImage?
    let levels: VisualizerLevels
    let time: Double
    var renderScale: Double = 1

    static let sceneIDs: Set<String> = ["echo-bloom", "kaleidoscope", "liquid", "halo", "led-ladder", "aurora"]
    /// Cover side as a fraction of the canvas's short side.
    nonisolated static let coverSize = 0.7
    /// Cover centre below the canvas centre, in short sides (negative raises it).
    nonisolated static let coverOffset = -0.06

    /// The cover square for a canvas of `size`.
    static func coverFrame(in size: CGSize) -> CGRect {
        let unit = min(size.width, size.height)
        let side = unit * coverSize
        return CGRect(x: (size.width - side) / 2, y: size.height / 2 + unit * coverOffset - side / 2,
                      width: side, height: side)
    }

    /// Top of the caption block under the cover: centre + (offset + size / 2 + 0.026) short sides.
    static func captionTop(in size: CGSize) -> CGFloat {
        size.height / 2 + min(size.width, size.height) * (coverOffset + coverSize / 2 + 0.026)
    }

    var body: some View {
        ZStack {
            if let gpu = CoverSceneGPU.shared {
                CoverSceneSurface(gpu: gpu, scene: Self.sceneIDs.contains(scene) ? scene : "echo-bloom",
                                  artwork: artwork, levels: levels, time: time, renderScale: renderScale)
            } else {
                // No Metal: keep the cover in place on black rather than show nothing.
                GeometryReader { proxy in
                    let frame = Self.coverFrame(in: proxy.size)
                    Color.black
                    if let artwork {
                        Image(uiImage: artwork).resizable()
                            .frame(width: frame.width, height: frame.height)
                            .position(x: frame.midX, y: frame.midY)
                    }
                }
            }
            if scene == "led-ladder" {
                LadderScale()
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: - LED ladder legends (textures.ts drawLadderLabels, in shader `sq` space)

private struct LadderScale: View, Equatable {
    var body: some View {
        Canvas { context, size in
            let unit = min(size.width, size.height)
            func point(_ x: Double, _ y: Double) -> CGPoint {
                CGPoint(x: size.width / 2 + x * unit, y: size.height / 2 + y * unit)
            }
            func label(_ text: String, _ size: Double, _ weight: Font.Weight) -> Text {
                Text(text).font(.system(size: unit * size, weight: weight).monospacedDigit())
                    .foregroundStyle(Color(white: 0.82))
            }
            for (side, x) in [(-1.0, -0.62), (1.0, 0.62)] {
                let inner = x - side * 0.075
                for vu in [-20, -10, -7, -5, -3, -1, 0, 1, 3] {
                    let y = 0.4 - CoverSignal.vuScale(Double(vu)) * 0.8
                    context.draw(label(vu > 0 ? "+\(vu)" : "\(vu)", vu == 0 ? 0.026 : 0.022, .semibold),
                                 at: point(inner, y), anchor: side < 0 ? .leading : .trailing)
                }
                context.draw(label(side < 0 ? "L" : "R", 0.024, .bold), at: point(x, 0.44))
                context.draw(label("VU", 0.018, .semibold), at: point(x, -0.44))
            }
        }
        .allowsHitTesting(false)
    }
}

// MARK: - Metal surface

private struct CoverSceneSurface: UIViewRepresentable {
    let gpu: CoverSceneGPU
    let scene: String
    let artwork: UIImage?
    let levels: VisualizerLevels
    let time: Double
    let renderScale: Double

    func makeCoordinator() -> CoverSceneRenderer { CoverSceneRenderer(gpu: gpu) }

    func makeUIView(context: Context) -> MTKView {
        let view = MTKView(frame: .zero, device: gpu.device)
        view.colorPixelFormat = .bgra8Unorm
        view.framebufferOnly = true
        view.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        view.backgroundColor = .black
        view.isOpaque = true
        view.isUserInteractionEnabled = false
        view.autoResizeDrawable = true
        view.preferredFramesPerSecond = 60
        view.isPaused = true
        view.enableSetNeedsDisplay = true
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ view: MTKView, context: Context) {
        // Matches the web renderer's device pixel ratio cap of 2.
        let scale = min(max(context.environment.displayScale, 1), 2)
        if view.contentScaleFactor != scale { view.contentScaleFactor = scale }
        context.coordinator.update(scene: scene, artwork: artwork, levels: levels, time: time,
                                   renderScale: renderScale, view: view)
    }

    static func dismantleUIView(_ view: MTKView, coordinator: CoverSceneRenderer) {
        view.isPaused = true
        view.delegate = nil
    }
}

/// Device-wide resources: queue, shader library, pipeline cache and Butterchurn's `sampler_noise_lq`.
@MainActor
private final class CoverSceneGPU {
    static let shared: CoverSceneGPU? = CoverSceneGPU()

    let device: MTLDevice
    let queue: MTLCommandQueue
    let noise: MTLTexture
    private let library: MTLLibrary
    private var pipelines: [String: MTLRenderPipelineState] = [:]

    private init?() {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
              let library = device.makeDefaultLibrary(), library.functionNames.contains("cover_vertex")
        else { return nil }
        self.device = device
        self.queue = queue
        self.library = library
        // 256×256 uniformly random RGBA texels, mipmapped and repeating, like Butterchurn's low-quality noise.
        var seed: UInt64 = 0x9E37_79B9_7F4A_7C15
        let bytes = (0..<(256 * 256 * 4)).map { _ -> UInt8 in
            seed &+= 0x9E37_79B9_7F4A_7C15
            var z = seed
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return UInt8(truncatingIfNeeded: z ^ (z >> 31))
        }
        guard let noise = Self.texture(device, queue, side: 256, bytes: bytes) else { return nil }
        self.noise = noise
    }

    /// A mipmapped RGBA8 texture filled from `bytes` (rows top to bottom).
    static func texture(_ device: MTLDevice, _ queue: MTLCommandQueue, side: Int, bytes: [UInt8]) -> MTLTexture? {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: side,
                                                                  height: side, mipmapped: true)
        descriptor.usage = .shaderRead
        guard let texture = device.makeTexture(descriptor: descriptor) else { return nil }
        bytes.withUnsafeBytes { raw in
            texture.replace(region: MTLRegionMake2D(0, 0, side, side), mipmapLevel: 0,
                            withBytes: raw.baseAddress!, bytesPerRow: side * 4)
        }
        if let buffer = queue.makeCommandBuffer(), let blit = buffer.makeBlitCommandEncoder() {
            blit.generateMipmaps(for: texture)
            blit.endEncoding()
            buffer.commit()
        }
        return texture
    }

    func pipeline(_ fragment: String, _ format: MTLPixelFormat, additive: Bool = false) -> MTLRenderPipelineState? {
        let key = "\(fragment) \(format.rawValue) \(additive)"
        if let pipeline = pipelines[key] { return pipeline }
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = library.makeFunction(name: "cover_vertex")
        descriptor.fragmentFunction = library.makeFunction(name: fragment)
        let attachment = descriptor.colorAttachments[0]!
        attachment.pixelFormat = format
        if additive {
            attachment.isBlendingEnabled = true
            attachment.rgbBlendOperation = .add
            attachment.sourceRGBBlendFactor = .one
            attachment.destinationRGBBlendFactor = .one
            attachment.alphaBlendOperation = .add
            attachment.sourceAlphaBlendFactor = .zero
            attachment.destinationAlphaBlendFactor = .one
        }
        guard descriptor.fragmentFunction != nil,
              let pipeline = try? device.makeRenderPipelineState(descriptor: descriptor) else { return nil }
        pipelines[key] = pipeline
        return pipeline
    }
}

/// Layout shared with `CoverUniforms` in CoverEffects.metal (seven float4s).
private struct CoverUniforms {
    var aspect = SIMD4<Float>(1, 1, 1, 1)
    var cover = SIMD4<Float>(Float(CoverScenes.coverOffset), Float(CoverScenes.coverSize), 0, 0)
    var audio = SIMD4<Float>(1, 1, 1, 0)
    var warp = SIMD4<Float>(1, 0, 0.5, 0.5)
    var shift = SIMD4<Float>(0, 0, 1, 0)
    var vu = SIMD4<Float>(0, 0, 0, 0)
    var wave = SIMD4<Float>(1, 1, 1, 0)
}

/// Signal conversions shared by the renderer and the ladder legends.
private enum CoverSignal {
    /// Centre frequencies of the 24 log-spaced bands, 60 Hz – 16 kHz (waveform.ts).
    static let bandFrequencies: [Double] = (0..<24).map { 60 * pow(16_000.0 / 60, (Double($0) + 0.5) / 24) }
    static let waveSamples = 512
    /// Butterchurn's waveform smoothing (0.9 one-pole at 44.1 kHz) times wave_scale 1.1, per band.
    static let waveGain: [Double] = bandFrequencies.map { f in
        let w = 2 * Double.pi * f / 44_100
        let re = 1 - 0.9 * cos(w)
        let im = 0.9 * sin(w)
        return 1.1 * 0.1 / (re * re + im * im).squareRoot()
    }

    static func value(_ values: [Double], _ index: Int) -> Double {
        guard values.indices.contains(index), values[index].isFinite else { return 0 }
        return min(1, max(0, values[index]))
    }

    /// Needle position (0…1) for a VU reading, as signalModel.ts `vuScale`.
    static func vuScale(_ vuIn: Double) -> Double {
        let vu = min(3, max(-20, vuIn))
        if vu <= -10 { return ((vu + 20) / 10) * 0.24 }
        if vu <= -3 { return 0.24 + ((vu + 10) / 7) * 0.29 }
        return 0.53 + ((vu + 3) / 6) * 0.47
    }

    /// Linear RMS behind a needle position (0 VU = -14 dBFS); a needle at rest is silence.
    static func rms(_ position: Double) -> Double {
        guard position > 0.002 else { return 0 }
        let p = min(1, position)
        let vu = p <= 0.24 ? p / 0.24 * 10 - 20 : p <= 0.53 ? (p - 0.24) / 0.29 * 7 - 10 : (p - 0.53) / 0.47 * 6 - 3
        return pow(10, (vu - 14) / 20)
    }

    /// Linear band amplitude relative to the loudest band, from the 40 dB auto-ranged level; zero at rest.
    static func amplitude(_ level: Double) -> Double {
        guard level.isFinite, level > 0 else { return 0 }
        return max(0, pow(10, 2 * min(level, 1) - 2) - 0.01) / 0.99
    }
}

/// Butterchurn's bass / mid / treb and their `_att` averages, fed from the 24 band levels instead of an FFT.
private struct CoverAudioLevels {
    private(set) var value = SIMD3<Double>(repeating: 1)
    private(set) var attenuated = SIMD3<Double>(repeating: 1)
    private var average = SIMD3<Double>(repeating: 1)
    private var longAverage = SIMD3<Double>(repeating: 1)
    private var frame = 0

    /// Band → 0 bass (20–320 Hz), 1 mid (to 2.8 kHz), 2 treble (to 11 kHz), -1 outside Butterchurn's ranges.
    private static let groups: [Int] = CoverSignal.bandFrequencies.map { f in
        f < 320 ? 0 : f < 2_800 ? 1 : f < 11_025 ? 2 : -1
    }

    mutating func update(levels: [Double], dt: Double) {
        let fps = min(144, max(15, dt > 0 ? 1 / dt : 60))
        var immediate = SIMD3<Double>.zero
        for (band, level) in levels.prefix(Self.groups.count).enumerated() where Self.groups[band] >= 0 {
            immediate[Self.groups[band]] += CoverSignal.amplitude(level)
        }
        for i in 0..<3 {
            let rate = pow(immediate[i] > average[i] ? 0.2 : 0.5, 30 / fps)
            average[i] = average[i] * rate + immediate[i] * (1 - rate)
            let longRate = pow(frame < 50 ? 0.9 : 0.992, 30 / fps)
            longAverage[i] = longAverage[i] * longRate + immediate[i] * (1 - longRate)
            if longAverage[i] < 0.001 {
                value[i] = 1
                attenuated[i] = 1
            } else {
                value[i] = immediate[i] / longAverage[i]
                attenuated[i] = average[i] / longAverage[i]
            }
        }
        frame += 1
    }
}

/// Per-view state: the feedback frames, blur pyramid, cover texture and the inputs SwiftUI last handed over.
@MainActor
private final class CoverSceneRenderer: NSObject, MTKViewDelegate {
    private enum Scene: String {
        case echoBloom = "echo-bloom", kaleidoscope, liquid, halo, ledLadder = "led-ladder", aurora

        var fragment: String {
            switch self {
            case .echoBloom: "echo"
            case .ledLadder: "ladder"
            default: rawValue
            }
        }
        var hasFeedback: Bool { self != .halo && self != .ledLadder }
        var blurLevels: Int {
            switch self {
            case .echoBloom, .liquid: 1
            case .aurora: 2
            default: 0
            }
        }
    }

    private let gpu: CoverSceneGPU
    private var scene = Scene.echoBloom
    private var levels = VisualizerLevels()
    private var renderScale = 1.0
    private var artwork: UIImage?
    private var cover: MTLTexture?
    private var paletteSource: [Color] = []
    private var palette = [SIMD4<Float>](repeating: SIMD4(0.6, 0.6, 0.6, 1), count: 24)
    private var audio = CoverAudioLevels()

    private var inputTime = 0.0
    private var inputWall = 0.0
    private var advancing = false
    private var lastTime: Double?

    private var frames: [MTLTexture] = []   // [newest, scratch]
    private var blurs: [MTLTexture] = []    // blur1 horizontal, blur1, blur2 horizontal, blur2
    private var framesScene: Scene?
    /// Fresh frames shown while time stands still (Reduce Motion) are first run for two seconds at that instant.
    private var settled = false

    init(gpu: CoverSceneGPU) {
        self.gpu = gpu
        super.init()
        cover = makeCover(nil)
    }

    // MARK: Inputs

    func update(scene id: String, artwork: UIImage?, levels: VisualizerLevels, time: Double,
                renderScale: Double, view: MTKView) {
        scene = Scene(rawValue: id) ?? .echoBloom
        self.levels = levels
        let scale = min(1, max(0.25, renderScale.isFinite ? renderScale : 1))
        if scale != self.renderScale {
            self.renderScale = scale
            frames = []
        }
        if artwork !== self.artwork {
            self.artwork = artwork
            cover = makeCover(artwork)
        }
        if levels.palette != paletteSource {
            paletteSource = levels.palette
            palette = (0..<24).map { band in
                guard band < levels.palette.count else { return SIMD4(0.6, 0.6, 0.6, 1) }
                var r: CGFloat = 0.6, g: CGFloat = 0.6, b: CGFloat = 0.6, a: CGFloat = 1
                UIColor(levels.palette[band]).getRed(&r, green: &g, blue: &b, alpha: &a)
                return SIMD4(Float(r), Float(g), Float(b), 1)
            }
        }
        if time.isFinite, time != inputTime {
            advancing = time > inputTime
            inputTime = time
            inputWall = CACurrentMediaTime()
        } else {
            advancing = advancing && CACurrentMediaTime() - inputWall < 0.25
        }
        // Run the display loop while time advances (updates may arrive at 11–30 Hz); otherwise redraw on demand.
        if view.isPaused == advancing {
            view.enableSetNeedsDisplay = !advancing
            view.isPaused = !advancing
        }
        if !advancing { view.setNeedsDisplay() }
    }

    /// The caller's clock, carried forward between its updates for at most a quarter second.
    private func currentTime(_ view: MTKView) -> Double {
        guard advancing else { return inputTime }
        let ahead = CACurrentMediaTime() - inputWall
        if ahead > 0.25 {
            advancing = false
            view.isPaused = true
            view.enableSetNeedsDisplay = true
        }
        return inputTime + min(ahead, 0.25)
    }

    // MARK: Drawing

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {
        frames = []
    }

    func draw(in view: MTKView) {
        let time = currentTime(view)
        guard let drawable = view.currentDrawable, let output = view.currentRenderPassDescriptor,
              let buffer = render(time: time, size: view.drawableSize, output: output, format: view.colorPixelFormat)
        else { return }
        buffer.present(drawable)
        buffer.commit()
    }

    /// Encodes one frame at `time` into `output`; the caller presents and commits the returned buffer.
    func render(time input: Double, size: CGSize, output: MTLRenderPassDescriptor,
                format: MTLPixelFormat) -> MTLCommandBuffer? {
        var time = input
        if let last = lastTime, time < last, time > last - 1 { time = last }
        let dt = lastTime.map { time - $0 } ?? 0
        lastTime = time
        let step = dt > 0 && dt < 1 ? dt : 0
        audio.update(levels: levels.levels, dt: step)

        guard size.width >= 1, size.height >= 1, let cover,
              let buffer = gpu.queue.makeCommandBuffer() else { return nil }
        let width = max(16, Int((size.width * renderScale).rounded()))
        let height = max(16, Int((size.height * renderScale).rounded()))

        var u = CoverUniforms()
        let fw = Float(width), fh = Float(height)
        let ax: Float = fh > fw ? fw / fh : 1
        let ay: Float = fw > fh ? fh / fw : 1
        u.aspect = SIMD4(ax, ay, 1 / ax, 1 / ay)
        u.cover.w = Float(time)
        u.audio = SIMD4(Float(audio.value.x), Float(audio.attenuated.x), Float(audio.attenuated.y),
                        Float(min(6, step * 60)))
        u.shift.z = Float(min(width, height))
        u.vu = SIMD4(Float(CoverSignal.value(levels.needle, 0)), Float(CoverSignal.value(levels.needle, 1)),
                     Float(CoverSignal.value(levels.needleMax, 0)), Float(CoverSignal.value(levels.needleMax, 1)))
        frameEquations(&u, time: time)

        if scene.hasFeedback {
            if frames.first?.width != width || frames.first?.height != height || framesScene != scene {
                makeTargets(width, height, buffer)
                framesScene = scene
            }
            if step > 0, frames.count == 2 {
                settled = true
                feedback(buffer, &u, cover: cover, time: time)
            } else if !settled, !advancing, frames.count == 2 {
                settled = true
                u.audio.w = 1
                frameEquations(&u, time: time)
                for _ in 0..<120 { feedback(buffer, &u, cover: cover, time: time) }
            }
        }

        let comp = "cover_\(scene.fragment)_comp"
        guard let pipeline = gpu.pipeline(comp, format),
              let encoder = buffer.makeRenderCommandEncoder(descriptor: output) else { return nil }
        var textures: [Int: MTLTexture] = [1: cover]
        if scene.hasFeedback, frames.count == 2 {
            textures[0] = frames[0]
            if scene.blurLevels > 0 { textures[2] = scene.blurLevels > 1 ? blurs[3] : blurs[1] }
        }
        if scene.hasFeedback, textures[0] == nil {
            encoder.endEncoding()
        } else {
            encode(encoder, pipeline, textures, &u)
        }
        return buffer
    }

    /// The presets' per-frame (EEL) equations.
    private func frameEquations(_ u: inout CoverUniforms, time: Double) {
        switch scene {
        case .echoBloom:
            u.warp = SIMD4(Float(1.011 + 0.006 * min(audio.attenuated.x, 2)), Float(0.002 * sin(time * 0.11)), 0.5, 0.44)
            var colour = SIMD3<Float>(Float(0.7 + 0.3 * sin(time * 0.7)), Float(0.7 + 0.3 * sin(time * 0.9 + 2)), 0.8)
            colour /= max(colour.max(), 0.01)
            u.wave = SIMD4(colour, min(1, 0.3 * u.audio.w))
        case .kaleidoscope:
            u.warp = SIMD4(1.004, 0.0015, 0.5, 0.5)
        case .aurora:
            u.shift.y = -0.0025
        default:
            break
        }
    }

    private func feedback(_ buffer: MTLCommandBuffer, _ u: inout CoverUniforms, cover: MTLTexture, time: Double) {
        let previous = frames[0]
        let target = frames[1]
        let format = target.pixelFormat
        var textures: [Int: MTLTexture] = [0: previous, 1: cover]
        if scene == .aurora { textures[3] = gpu.noise }
        pass(buffer, target, "cover_\(scene.fragment)_warp", textures, &u)

        if scene.blurLevels > 0, blurs.count == 4 {
            mipmaps(buffer, target)
            blur(buffer, from: target, via: blurs[0], into: blurs[1], edgeDarken: 0.25, &u)
            if scene.blurLevels > 1 {
                mipmaps(buffer, blurs[1])
                blur(buffer, from: blurs[1], via: blurs[2], into: blurs[3], edgeDarken: 0, &u)
            }
        }

        if scene == .echoBloom, u.wave.w > 0, let pipeline = gpu.pipeline("cover_echo_wave", format, additive: true) {
            var radii = waveRadii(time: time)
            if let encoder = encoder(buffer, target, load: true) {
                encode(encoder, pipeline, [:], &u) { encoder in
                    encoder.setFragmentBytes(&radii, length: MemoryLayout<Float>.stride * radii.count, index: 2)
                }
            }
        }
        frames.swapAt(0, 1)
    }

    private func blur(_ buffer: MTLCommandBuffer, from source: MTLTexture, via middle: MTLTexture,
                      into destination: MTLTexture, edgeDarken: Float, _ u: inout CoverUniforms) {
        pass(buffer, middle, "cover_blur_h", [0: source], &u)
        mipmaps(buffer, middle)
        var darken = edgeDarken
        pass(buffer, destination, "cover_blur_v", [0: middle], &u) { encoder in
            encoder.setFragmentBytes(&darken, length: MemoryLayout<Float>.stride, index: 3)
        }
    }

    // MARK: Encoding helpers

    private func encoder(_ buffer: MTLCommandBuffer, _ target: MTLTexture, load: Bool = false,
                         clear: Bool = false) -> MTLRenderCommandEncoder? {
        let descriptor = MTLRenderPassDescriptor()
        descriptor.colorAttachments[0].texture = target
        descriptor.colorAttachments[0].loadAction = clear ? .clear : load ? .load : .dontCare
        descriptor.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        descriptor.colorAttachments[0].storeAction = .store
        return buffer.makeRenderCommandEncoder(descriptor: descriptor)
    }

    private func pass(_ buffer: MTLCommandBuffer, _ target: MTLTexture, _ fragment: String,
                      _ textures: [Int: MTLTexture], _ u: inout CoverUniforms,
                      configure: ((MTLRenderCommandEncoder) -> Void)? = nil) {
        guard let pipeline = gpu.pipeline(fragment, target.pixelFormat),
              let encoder = encoder(buffer, target) else { return }
        encode(encoder, pipeline, textures, &u, configure: configure)
    }

    private func encode(_ encoder: MTLRenderCommandEncoder, _ pipeline: MTLRenderPipelineState,
                        _ textures: [Int: MTLTexture], _ u: inout CoverUniforms,
                        configure: ((MTLRenderCommandEncoder) -> Void)? = nil) {
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentBytes(&u, length: MemoryLayout<CoverUniforms>.stride, index: 0)
        palette.withUnsafeBytes { encoder.setFragmentBytes($0.baseAddress!, length: $0.count, index: 1) }
        for (index, texture) in textures { encoder.setFragmentTexture(texture, index: index) }
        configure?(encoder)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
    }

    private func mipmaps(_ buffer: MTLCommandBuffer, _ texture: MTLTexture) {
        guard let blit = buffer.makeBlitCommandEncoder() else { return }
        blit.generateMipmaps(for: texture)
        blit.endEncoding()
    }

    // MARK: Resources

    /// Two feedback frames at the render size, and Butterchurn's blur pyramid (getTextureSize ratios).
    private func makeTargets(_ width: Int, _ height: Int, _ buffer: MTLCommandBuffer) {
        func target(_ w: Int, _ h: Int) -> MTLTexture? {
            let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w,
                                                                      height: h, mipmapped: true)
            descriptor.usage = [.renderTarget, .shaderRead]
            descriptor.storageMode = .private
            return gpu.device.makeTexture(descriptor: descriptor)
        }
        func blurSize(_ ratio: Double) -> (Int, Int) {
            let x = max(Double(width) * ratio, 16)
            let y = max(Double(height) * ratio, 16)
            return (Int(((x + 3) / 16).rounded(.down)) * 16, Int(((y + 3) / 4).rounded(.down)) * 4)
        }
        let made = [target(width, height), target(width, height)].compactMap { $0 }
        let pyramid = [0.5, 0.25, 0.125, 0.125].map(blurSize).compactMap { target($0.0, $0.1) }
        guard made.count == 2, pyramid.count == 4 else {
            frames = []
            blurs = []
            return
        }
        for texture in made + pyramid {
            encoder(buffer, texture, clear: true)?.endEncoding()
        }
        settled = false
        frames = made
        blurs = pyramid
    }

    /// The cover as the web draws it: stretched to a 512² square (an 8² placeholder without artwork).
    private func makeCover(_ image: UIImage?) -> MTLTexture? {
        let side = image == nil ? 8 : 512
        var bytes = [UInt8](repeating: 255, count: side * side * 4)
        if let image {
            bytes.withUnsafeMutableBytes { raw in
                guard let context = CGContext(data: raw.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                              bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
                context.interpolationQuality = .high
                context.translateBy(x: 0, y: CGFloat(side))
                context.scaleBy(x: 1, y: -1)
                UIGraphicsPushContext(context)
                image.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
                UIGraphicsPopContext()
            }
        } else {
            for i in stride(from: 0, to: bytes.count, by: 4) {
                bytes[i] = 0x26
                bytes[i + 1] = 0x26
                bytes[i + 2] = 0x2A
            }
        }
        return CoverSceneGPU.texture(gpu.device, gpu.queue, side: side, bytes: bytes)
    }

    /// Echo Bloom's mode-0 ring: 0.5 + 0.4 × the smoothed right channel, synthesised like waveform.ts from the
    /// band levels at the needle's loudness, cross-faded over the first tenth so the loop closes. Short-side units.
    private func waveRadii(time: Double) -> [Float] {
        let count = CoverSignal.waveSamples
        let level = CoverSignal.rms(CoverSignal.value(levels.needle, 1))
        let amplitudes = levels.levels.prefix(24).map(CoverSignal.amplitude)
        let power = amplitudes.reduce(0) { $0 + $1 * $1 / 2 }
        guard level > 0, power > 1e-9 else { return [Float](repeating: 0.25, count: count) }
        let norm = power.squareRoot()
        let vertices = count + 1
        var samples = [Double](repeating: 0, count: vertices + count / 10 + 1)
        for (band, amplitude) in amplitudes.enumerated() where amplitude > 0 {
            let f = CoverSignal.bandFrequencies[band]
            let gain = amplitude / norm * level * CoverSignal.waveGain[band]
            let phase = (time * f).truncatingRemainder(dividingBy: 1) * 2 * .pi
            let step = 2 * Double.pi * f / 44_100
            for i in samples.indices { samples[i] += gain * sin(phase + step * Double(i)) }
        }
        return (0..<count).map { i in
            var radius = 0.5 + 0.4 * min(1.1, max(-1.1, samples[i]))
            if Double(i) < Double(vertices) / 10 {
                let mix = 0.5 - 0.5 * cos(Double(i) / (Double(vertices) * 0.1) * .pi)
                let other = 0.5 + 0.4 * min(1.1, max(-1.1, samples[i + vertices]))
                radius = (1 - mix) * other + radius * mix
            }
            return Float(radius * 0.5)
        }
    }
}
