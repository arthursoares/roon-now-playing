import SwiftUI

// Native counterparts of packages/client/src/layouts. Each layout keeps the web
// proportions (type tokens, artwork limits, breakpoints) but reads its geometry
// from the safe area so tvOS overscan and iPad bars are respected, while
// backdrops and full-bleed artwork still reach the screen edges.

struct PlaybackView: View {
    @ObservedObject var session: Session
    /// Temporarily shows another layout (used for idle) without touching
    /// `session.layout`; nil follows the session.
    var layoutOverride: String? = nil

    init(session: Session, layoutOverride: String? = nil) {
        self.session = session
        self.layoutOverride = layoutOverride
    }

    private var activeLayout: String { layoutOverride ?? session.layout }

    var body: some View {
        GeometryReader { proxy in
            let metrics = DisplayMetrics(
                size: proxy.size,
                fontScale: session.fontScale,
                artworkScale: session.artworkScale
            )
            let layout = PlaybackLayoutKind(activeLayout)
            Group {
                switch layout {
                case .detailed: DetailedPlayback(session: session, metrics: metrics)
                case .minimal: MinimalPlayback(session: session, metrics: metrics)
                case .fullscreen: FullscreenPlayback(session: session, metrics: metrics)
                case .ambient: AmbientPlayback(session: session, metrics: metrics)
                case .cover: CoverPlayback(session: session, metrics: metrics)
                case .basic: BasicPlayback(session: session, metrics: metrics)
                case .albumWall, .albumGallery:
                    AlbumPlayback(session: session, metrics: metrics, gallery: layout == .albumGallery)
                        .equatable()
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
            .transition(.opacity)
        }
        .background(Color.black.ignoresSafeArea())
        .animation(.easeInOut(duration: 0.35), value: activeLayout)
    }
}

// MARK: - Layout selection

private enum PlaybackLayoutKind: String {
    case detailed, minimal, fullscreen, ambient, cover, basic
    case albumWall = "album-wall"
    case albumGallery = "album-gallery"

    /// Layouts without a native counterpart (facts, signal…) fall back to Detailed.
    init(_ raw: String) {
        self = PlaybackLayoutKind(rawValue: raw.lowercased()) ?? .detailed
    }
}

// MARK: - Metrics

/// Mirrors packages/client/src/styles/tokens.css: clamp(min, vw% of the
/// container, max) in points, multiplied by the display's font scale.
private enum TypeStep {
    case xs, sm, base, lg, xl, xl2, xl3, xl4

    var spec: (min: CGFloat, fluid: CGFloat, max: CGFloat) {
        switch self {
        case .xs: return (10.24, 0.75, 30.4)
        case .sm: return (12.8, 0.95, 38.4)
        case .base: return (16, 1.2, 48)
        case .lg: return (20, 1.6, 64)
        case .xl: return (25, 2.1, 80)
        case .xl2: return (31.25, 2.7, 104)
        case .xl3: return (39, 3.4, 136)
        case .xl4: return (48.8, 4.3, 168)
        }
    }
}

private struct DisplayMetrics: Equatable {
    let size: CGSize
    let fontScale: CGFloat
    let artworkScale: CGFloat

    init(size: CGSize, fontScale: Double, artworkScale: Double) {
        self.size = CGSize(width: max(1, size.width), height: max(1, size.height))
        self.fontScale = Self.sanitize(fontScale, range: 0.5...2.5)
        self.artworkScale = Self.sanitize(artworkScale, range: 0.3...1.5)
    }

    var width: CGFloat { size.width }
    var height: CGFloat { size.height }
    var isPortrait: Bool { size.height > size.width }

    /// A single token evaluated against `container` (defaults to the layout width).
    func type(_ step: TypeStep, container: CGFloat? = nil) -> CGFloat {
        let spec = step.spec
        let fluid = (container ?? width) * spec.fluid / 100
        return clamp(fluid, spec.min, spec.max) * fontScale
    }

    /// Container-query ladder used by the web layouts: <500, 500, 700, 1000.
    func stepped(_ steps: [TypeStep], container: CGFloat? = nil) -> CGFloat {
        let w = container ?? width
        let index = w >= 1000 ? 3 : w >= 700 ? 2 : w >= 500 ? 1 : 0
        return type(steps[min(index, steps.count - 1)], container: w)
    }

    /// `clamp(lo, vw%, hi)` against the viewport, for album-wall typography.
    func viewport(_ lo: CGFloat, _ vw: CGFloat, _ hi: CGFloat) -> CGFloat {
        clamp(width * vw / 100, lo, hi) * fontScale
    }

    private static func sanitize(_ value: Double, range: ClosedRange<CGFloat>) -> CGFloat {
        guard value.isFinite, value > 0 else { return 1 }
        return clamp(CGFloat(value), range.lowerBound, range.upperBound)
    }
}

private func clamp<T: Comparable>(_ value: T, _ lo: T, _ hi: T) -> T {
    min(max(value, lo), hi)
}

// MARK: - Theme

/// The web derives gradients from the cover's palette. Natively we get the
/// same "album-coloured room" by blurring the cover itself behind a scrim, so
/// every colour-based background stays tied to the artwork without pixel work.
struct DisplayTheme {
    enum Backdrop {
        case solid(Color)
        case artwork(blur: CGFloat, scrim: Double, saturation: Double)
    }

    var backdrop: Backdrop
    var isLight: Bool

    var primary: Color { isLight ? Color(white: 0.07) : .white }
    var secondary: Color { primary.opacity(isLight ? 0.72 : 0.8) }
    var tertiary: Color { primary.opacity(isLight ? 0.5 : 0.55) }
    var track: Color { primary.opacity(isLight ? 0.12 : 0.2) }
    var fill: Color { primary.opacity(isLight ? 0.75 : 0.9) }
    var placeholderFill: Color { isLight ? Color(white: 0.94) : Color(white: 0.1) }
    var placeholderGlyph: Color { isLight ? Color(white: 0.78) : Color(white: 0.3) }
    var shadow: Color { .black.opacity(isLight ? 0.18 : 0.45) }

    static func resolve(_ background: String, scrimBoost: Double = 0) -> DisplayTheme {
        switch background {
        case "black":
            return DisplayTheme(backdrop: .solid(.black), isLight: false)
        case "white":
            return DisplayTheme(backdrop: .solid(.white), isLight: true)
        case "blur-subtle":
            return DisplayTheme(backdrop: .artwork(blur: 28, scrim: 0.45 + scrimBoost, saturation: 1.1), isLight: false)
        case "blur-heavy", "blur-grain":
            return DisplayTheme(backdrop: .artwork(blur: 70, scrim: 0.38 + scrimBoost, saturation: 1.2), isLight: false)
        case "duotone":
            return DisplayTheme(backdrop: .artwork(blur: 60, scrim: 0.4 + scrimBoost, saturation: 0.15), isLight: false)
        case "posterized":
            return DisplayTheme(backdrop: .artwork(blur: 36, scrim: 0.42 + scrimBoost, saturation: 1.6), isLight: false)
        case "dominant", "gradient-radial", "gradient-linear", "gradient-linear-multi",
             "gradient-radial-corner", "gradient-mesh", "gradient-noise":
            return DisplayTheme(backdrop: .artwork(blur: 110, scrim: 0.3 + scrimBoost, saturation: 1.45), isLight: false)
        default:
            return DisplayTheme(backdrop: .solid(.black), isLight: false)
        }
    }

    /// Basic only offers black, white and dominant (getEffectiveBackground).
    static func resolveBasic(_ background: String) -> DisplayTheme {
        switch background {
        case "white", "dominant": return resolve(background)
        default: return resolve("black")
        }
    }
}

// MARK: - Shared pieces

private struct BackdropView: View {
    let theme: DisplayTheme
    let url: URL?

    var body: some View {
        switch theme.backdrop {
        case .solid(let color):
            color
        case .artwork(let blur, let scrim, let saturation):
            ZStack {
                Color.black
                if let url {
                    AsyncImage(url: url, transaction: Transaction(animation: .easeInOut(duration: 0.8))) { phase in
                        if let image = phase.image {
                            Color.clear
                                .overlay { image.resizable().scaledToFill() }
                                .scaleEffect(1.3)
                                .blur(radius: blur, opaque: true)
                                .saturation(saturation)
                                .transition(.opacity)
                        }
                    }
                    .id(url)
                    .transition(.opacity)
                }
                Color.black.opacity(min(scrim, 0.85))
            }
            .clipped()
            .animation(.easeInOut(duration: 0.8), value: url)
        }
    }
}

/// Artwork with a cross-fade on track change. `fill` crops into the frame the
/// caller gives it (object-fit: cover); otherwise the painted cover is fitted
/// and rounded on its own edges (object-fit: contain).
private struct ArtworkView: View {
    let url: URL?
    let theme: DisplayTheme
    var fill = false
    var cornerRadius: CGFloat = 8
    var shadowRadius: CGFloat = 0
    var shadowY: CGFloat = 0

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
    }

    var body: some View {
        ZStack {
            if let url {
                AsyncImage(url: url, transaction: Transaction(animation: .easeOut(duration: 0.45))) { phase in
                    switch phase {
                    case .success(let image):
                        rendered(image).transition(.opacity)
                    case .failure:
                        placeholder
                    default:
                        Color.clear
                    }
                }
                .id(url)
                .transition(.opacity)
            } else {
                placeholder.transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.45), value: url)
    }

    @ViewBuilder
    private func rendered(_ image: Image) -> some View {
        if fill {
            Color.clear
                .overlay { image.resizable().scaledToFill() }
                .clipShape(shape)
                .shadow(color: shadowRadius > 0 ? theme.shadow : .clear, radius: shadowRadius, y: shadowY)
        } else {
            image
                .resizable()
                .scaledToFit()
                .clipShape(shape)
                .shadow(color: shadowRadius > 0 ? theme.shadow : .clear, radius: shadowRadius, y: shadowY)
        }
    }

    @ViewBuilder
    private var placeholder: some View {
        let base = shape
            .fill(theme.placeholderFill)
            .overlay {
                GeometryReader { geo in
                    Image(systemName: "music.note")
                        .font(.system(size: max(12, min(geo.size.width, geo.size.height) * 0.28), weight: .light))
                        .foregroundStyle(theme.placeholderGlyph)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .shadow(color: shadowRadius > 0 ? theme.shadow.opacity(0.7) : .clear, radius: shadowRadius, y: shadowY)
        if fill {
            base
        } else {
            base.aspectRatio(1, contentMode: .fit)
        }
    }
}

private struct ProgressTrack: View {
    let fraction: Double
    let height: CGFloat
    let track: Color
    let fill: Color

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(track)
                Capsule()
                    .fill(fill)
                    .frame(width: max(0, geo.size.width * fraction))
            }
        }
        .frame(height: height)
        .animation(.linear(duration: 0.25), value: fraction)
    }
}

struct ProgressBlock: View {
    @ObservedObject var session: Session
    let theme: DisplayTheme
    let barHeight: CGFloat
    let timeSize: CGFloat
    var showTime = true

    var body: some View {
        let duration = session.track?.duration ?? 0
        let position = max(0, session.position)
        VStack(spacing: timeSize * 0.55) {
            if duration > 0 {
                ProgressTrack(
                    fraction: clamp(position / duration, 0, 1),
                    height: barHeight,
                    track: theme.track,
                    fill: theme.fill
                )
                .id(trackIdentity(session.track))
            }
            if showTime {
                HStack {
                    Text(clockString(position))
                    Spacer(minLength: 12)
                    if duration > 0 { Text(clockString(duration)) }
                }
                .font(.system(size: timeSize, weight: .medium).monospacedDigit())
                .foregroundStyle(theme.tertiary)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(duration > 0 ? "\(clockString(position)) of \(clockString(duration))" : clockString(position))
    }
}

private struct UpNextLine: View {
    let queue: [QueueItem]
    let theme: DisplayTheme
    let size: CGFloat
    var limit = 1
    var showArtist = true
    var centered = false

    var body: some View {
        let items = Array(queue.prefix(limit))
        if !items.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: size * 0.55) {
                Text("UP NEXT")
                    .font(.system(size: size * 0.72, weight: .semibold))
                    .tracking(size * 0.09)
                    .foregroundStyle(theme.tertiary)
                    .fixedSize()
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    HStack(alignment: .firstTextBaseline, spacing: size * 0.35) {
                        if limit > 1 {
                            Text("\(index + 1)")
                                .font(.system(size: size * 0.72, weight: .semibold).monospacedDigit())
                                .foregroundStyle(theme.tertiary)
                        }
                        Text(item.title)
                            .foregroundStyle(theme.secondary)
                            .layoutPriority(1)
                        if showArtist, !item.artist.isEmpty {
                            Text("·").foregroundStyle(theme.tertiary)
                            Text(item.artist).foregroundStyle(theme.tertiary)
                        }
                    }
                    .lineLimit(1)
                }
                if !centered { Spacer(minLength: 0) }
            }
            .font(.system(size: size))
            .accessibilityElement(children: .combine)
        }
    }
}

/// Equalizer while playing, pause glyph while paused (the web zone indicator).
private struct PlayStateIndicator: View {
    let state: String
    let color: Color
    let size: CGFloat

    var body: some View {
        switch state {
        case "playing":
            EqualizerGlyph(color: color, height: size)
                .accessibilityLabel("Playing")
        case "paused":
            Image(systemName: "pause.fill")
                .font(.system(size: size * 0.8, weight: .semibold))
                .foregroundStyle(color)
                .accessibilityLabel("Paused")
        default:
            EmptyView()
        }
    }
}

private struct EqualizerGlyph: View {
    let color: Color
    let height: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let bases: [CGFloat] = [0.4, 1, 0.6]

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            HStack(alignment: .bottom, spacing: max(2, height * 0.16)) {
                ForEach(0..<3, id: \.self) { index in
                    let wave = 0.5 - 0.5 * cos((t - Double(index) * 0.2) * 2 * .pi / 0.8)
                    let scale = reduceMotion ? 0.7 : 0.3 + 0.7 * wave
                    Capsule()
                        .fill(color)
                        .frame(width: max(3, height * 0.22), height: height * Self.bases[index] * scale)
                }
            }
            .frame(height: height, alignment: .bottom)
        }
    }
}

private struct NothingPlaying: View {
    let theme: DisplayTheme
    let size: CGFloat

    var body: some View {
        Text("Nothing playing")
            .font(.system(size: size, weight: .regular))
            .foregroundStyle(theme.tertiary)
    }
}

private struct TrackText: View {
    let track: Track
    let theme: DisplayTheme
    let titleSize: CGFloat
    let artistSize: CGFloat
    let albumSize: CGFloat
    var titleLines = 2
    var alignment: HorizontalAlignment = .leading
    var textShadow = false

    var body: some View {
        VStack(alignment: alignment, spacing: 0) {
            Text(track.title)
                .font(.system(size: titleSize, weight: .semibold))
                .lineLimit(titleLines)
                .foregroundStyle(theme.primary)
                .padding(.bottom, titleSize * 0.2)
            if !track.artist.isEmpty {
                Text(track.artist)
                    .font(.system(size: artistSize))
                    .lineLimit(1)
                    .foregroundStyle(theme.secondary)
                    .padding(.bottom, artistSize * 0.15)
            }
            if !track.album.isEmpty {
                Text(track.album)
                    .font(.system(size: albumSize))
                    .lineLimit(1)
                    .foregroundStyle(theme.tertiary)
            }
        }
        .multilineTextAlignment(alignment == .center ? .center : .leading)
        .shadow(color: textShadow ? .black.opacity(0.5) : .clear, radius: textShadow ? 6 : 0, y: textShadow ? 2 : 0)
        .accessibilityElement(children: .combine)
    }
}

private func clockString(_ seconds: Double) -> String {
    guard seconds > 0, seconds < Double(Int.max) else { return "0:00" }
    let total = Int(seconds.rounded(.down))
    let hours = total / 3600
    let minutes = (total % 3600) / 60
    let secs = total % 60
    return hours > 0
        ? String(format: "%d:%02d:%02d", hours, minutes, secs)
        : String(format: "%d:%02d", minutes, secs)
}

private func trackIdentity(_ track: Track?) -> String {
    guard let track else { return "" }
    return "\(track.title)\u{1F}\(track.artist)\u{1F}\(track.album)"
}

// MARK: - Detailed

private struct DetailedPlayback: View {
    @ObservedObject var session: Session
    let metrics: DisplayMetrics

    var body: some View {
        let theme = DisplayTheme.resolve(session.background)
        let url = session.artworkURL(session.track?.artworkKey)
        let landscape = metrics.width >= 768 && !metrics.isPortrait
        let pad: CGFloat = landscape ? 48 : 32
        let innerW = metrics.width - pad * 2
        let innerH = metrics.height - pad * 2
        let art = landscape
            ? min(innerH, innerW * 0.5 * metrics.artworkScale)
            : min(innerW * metrics.artworkScale, innerH * 0.58)

        Group {
            if landscape {
                HStack(spacing: pad) {
                    ArtworkView(url: url, theme: theme, shadowRadius: 30, shadowY: 14)
                        .frame(width: art, height: art)
                    info(theme: theme, alignment: .leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                VStack(spacing: pad) {
                    ArtworkView(url: url, theme: theme, shadowRadius: 30, shadowY: 14)
                        .frame(width: art, height: art)
                    info(theme: theme, alignment: .leading)
                        .frame(width: max(art, innerW * 0.82), alignment: .leading)
                }
            }
        }
        .padding(pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { BackdropView(theme: theme, url: url).ignoresSafeArea() }
    }

    @ViewBuilder
    private func info(theme: DisplayTheme, alignment: HorizontalAlignment) -> some View {
        let title = metrics.stepped([.xl, .xl2, .xl3, .xl4])
        let caption = metrics.stepped([.sm, .base])
        VStack(alignment: alignment, spacing: 0) {
            if let track = session.track {
                TrackText(
                    track: track,
                    theme: theme,
                    titleSize: title,
                    artistSize: metrics.stepped([.lg, .xl, .xl2, .xl3]),
                    albumSize: metrics.stepped([.base, .lg, .xl, .xl2])
                )
                ProgressBlock(session: session, theme: theme, barHeight: max(4, caption * 0.3), timeSize: caption)
                    .padding(.top, title * 0.75)
                UpNextLine(queue: session.queue, theme: theme, size: metrics.stepped([.sm]))
                    .padding(.top, caption * 0.6)
            } else {
                NothingPlaying(theme: theme, size: title)
            }
            PlayStateIndicator(state: session.state, color: theme.tertiary, size: caption)
                .padding(.top, title * 0.6)
        }
    }
}

// MARK: - Minimal

private struct MinimalPlayback: View {
    @ObservedObject var session: Session
    let metrics: DisplayMetrics

    var body: some View {
        let theme = DisplayTheme.resolve("black")
        let url = session.artworkURL(session.track?.artworkKey)
        let pad: CGFloat = metrics.width >= 1000 ? 48 : 32

        ZStack(alignment: .bottomLeading) {
            ArtworkView(url: url, theme: theme, fill: true, cornerRadius: 0)
                .ignoresSafeArea()

            LinearGradient(
                stops: [
                    .init(color: .black.opacity(0.8), location: 0),
                    .init(color: .black.opacity(0.4), location: 0.3),
                    .init(color: .clear, location: 0.6),
                ],
                startPoint: .bottom,
                endPoint: .top
            )
            .ignoresSafeArea()
            .allowsHitTesting(false)

            VStack(alignment: .leading, spacing: 0) {
                if let track = session.track {
                    TrackText(
                        track: track,
                        theme: theme,
                        titleSize: metrics.stepped([.xl, .xl2, .xl3, .xl4]),
                        artistSize: metrics.stepped([.lg, .xl, .xl2, .xl3]),
                        albumSize: metrics.type(.base),
                        titleLines: 1,
                        textShadow: true
                    )
                    UpNextLine(queue: session.queue, theme: theme, size: metrics.type(.sm), showArtist: false)
                        .padding(.top, 8)
                        .shadow(color: .black.opacity(0.5), radius: 4, y: 1)
                        .frame(maxWidth: min(metrics.width - pad * 2, 720), alignment: .leading)
                } else {
                    NothingPlaying(theme: theme, size: metrics.stepped([.xl, .xl2, .xl3, .xl4]))
                }
                ProgressBlock(session: session, theme: theme, barHeight: 3, timeSize: 0, showTime: false)
                    .padding(.top, 16)
            }
            .padding(pad)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Fullscreen

private struct FullscreenPlayback: View {
    @ObservedObject var session: Session
    let metrics: DisplayMetrics

    var body: some View {
        let theme = DisplayTheme.resolve(session.background)
        let url = session.artworkURL(session.track?.artworkKey)

        ZStack {
            BackdropView(theme: theme, url: url).ignoresSafeArea()
            if url != nil {
                ArtworkView(url: url, theme: theme, cornerRadius: 0)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .ignoresSafeArea()
            } else {
                VStack(spacing: 32) {
                    Image(systemName: "music.note")
                        .font(.system(size: min(200, metrics.height * 0.25), weight: .light))
                        .foregroundStyle(theme.placeholderGlyph)
                    if session.track == nil {
                        NothingPlaying(theme: theme, size: metrics.type(.xl))
                    }
                }
            }
        }
    }
}

// MARK: - Cover

private struct CoverPlayback: View {
    @ObservedObject var session: Session
    let metrics: DisplayMetrics

    var body: some View {
        let theme = DisplayTheme.resolve(session.background)
        let url = session.artworkURL(session.track?.artworkKey)
        let viewportShare: CGFloat = metrics.width >= 1900 ? 0.8 : 0.7
        let side = min(
            min(metrics.height * viewportShare, metrics.width * 0.8) * metrics.artworkScale,
            min(metrics.width, metrics.height) * 0.92
        )

        ArtworkView(
            url: url,
            theme: theme,
            cornerRadius: 4,
            shadowRadius: theme.isLight ? 40 : 50,
            shadowY: theme.isLight ? 15 : 20
        )
        .frame(width: side, height: side)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { BackdropView(theme: theme, url: url).ignoresSafeArea() }
        .accessibilityLabel(session.track?.album ?? "Nothing playing")
    }
}

// MARK: - Ambient

private struct AmbientPlayback: View {
    @ObservedObject var session: Session
    let metrics: DisplayMetrics

    var body: some View {
        let theme = DisplayTheme.resolve(session.background)
        let url = session.artworkURL(session.track?.artworkKey)
        let wide = metrics.width >= 900 && !metrics.isPortrait
        let pad = max(24, min(metrics.width, metrics.height) * 0.04)
        let innerW = metrics.width - pad * 2
        let innerH = metrics.height - pad * 2

        Group {
            if wide {
                let gap = innerW * 0.05
                let art = min(innerW * 0.55 * metrics.artworkScale, innerH)
                HStack(spacing: gap) {
                    artwork(url: url, theme: theme).frame(width: art, height: art)
                    info(theme: theme, container: innerW * 0.4, centered: false)
                        .frame(maxWidth: innerW * 0.4, alignment: .leading)
                }
                .frame(maxWidth: .infinity)
            } else {
                let art = min(innerW * metrics.artworkScale, innerH * 0.55)
                VStack(spacing: 32) {
                    artwork(url: url, theme: theme).frame(width: art, height: art)
                    info(theme: theme, container: innerW, centered: true)
                        .frame(maxWidth: innerW)
                }
            }
        }
        .padding(pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { BackdropView(theme: theme, url: url).ignoresSafeArea() }
    }

    private func artwork(url: URL?, theme: DisplayTheme) -> some View {
        ArtworkView(url: url, theme: theme, fill: true, cornerRadius: 8)
            .shadow(color: theme.shadow, radius: 30, y: 8)
            .shadow(color: theme.shadow, radius: 15, y: 4)
    }

    @ViewBuilder
    private func info(theme: DisplayTheme, container: CGFloat, centered: Bool) -> some View {
        // Type follows the whole layout width, like the web container query.
        let title = metrics.stepped([.xl, .xl2, .xl3, .xl4])
        let caption = metrics.stepped([.sm, .base])
        let alignment: HorizontalAlignment = centered ? .center : .leading
        VStack(alignment: alignment, spacing: 0) {
            if let track = session.track {
                TrackText(
                    track: track,
                    theme: theme,
                    titleSize: title,
                    artistSize: metrics.stepped([.lg, .xl, .xl2, .xl3]),
                    albumSize: metrics.stepped([.base, .lg, .xl, .xl2]),
                    alignment: alignment
                )
                ProgressBlock(session: session, theme: theme, barHeight: 6, timeSize: clamp(metrics.width * 0.015, 14, 22) * metrics.fontScale)
                    .padding(.top, title * 0.75)
                    .frame(maxWidth: container)
                UpNextLine(queue: session.queue, theme: theme, size: metrics.type(.sm), centered: centered)
                    .padding(.top, caption * 0.6)
                    .fixedSize(horizontal: centered, vertical: false)
                    .frame(maxWidth: container, alignment: centered ? .center : .leading)
            } else {
                NothingPlaying(theme: theme, size: title)
            }
            PlayStateIndicator(state: session.state, color: theme.tertiary, size: caption * 1.1)
                .padding(.top, title * 0.6)
        }
    }
}

// MARK: - Basic

private struct BasicPlayback: View {
    @ObservedObject var session: Session
    let metrics: DisplayMetrics

    var body: some View {
        let theme = DisplayTheme.resolveBasic(session.background)
        let url = session.artworkURL(session.track?.artworkKey)
        let landscape = !metrics.isPortrait
        let pad: CGFloat = metrics.width <= 480 ? 16 : 32
        let innerW = metrics.width - pad * 2
        let innerH = metrics.height - pad * 2

        Group {
            if landscape {
                let art = min(innerW * 0.4 * metrics.artworkScale, innerH * 0.85)
                HStack(spacing: 32) {
                    ArtworkView(url: url, theme: theme, fill: true, cornerRadius: 8)
                        .frame(width: art, height: art)
                    info(theme: theme, landscape: true)
                        .frame(width: innerW * 0.5, alignment: .leading)
                }
                .frame(maxWidth: metrics.width * 0.9)
            } else {
                let art = min(innerW * metrics.artworkScale, innerH * 0.6)
                VStack(spacing: 24) {
                    ArtworkView(url: url, theme: theme, fill: true, cornerRadius: 8)
                        .frame(width: art, height: art)
                    info(theme: theme, landscape: false)
                        .frame(width: max(art, innerW * 0.8))
                }
            }
        }
        .padding(pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { BackdropView(theme: theme, url: url).ignoresSafeArea() }
    }

    @ViewBuilder
    private func info(theme: DisplayTheme, landscape: Bool) -> some View {
        let large = landscape && metrics.width >= 1200
        let small = metrics.width <= 480
        let title = metrics.type(large ? .xl3 : landscape ? .xl2 : small ? .lg : .xl)
        let artist = metrics.type(large ? .xl : small ? .base : .lg)
        let album = metrics.type(landscape ? .lg : small ? .sm : .base)
        let alignment: HorizontalAlignment = landscape ? .leading : .center
        VStack(alignment: alignment, spacing: 0) {
            if let track = session.track {
                TrackText(
                    track: track,
                    theme: theme,
                    titleSize: title,
                    artistSize: artist,
                    albumSize: album,
                    titleLines: 1,
                    alignment: alignment
                )
                UpNextLine(queue: session.queue, theme: theme, size: metrics.type(.sm), showArtist: false, centered: !landscape)
                    .padding(.top, 6)
                    .fixedSize(horizontal: !landscape, vertical: false)
                ProgressBlock(session: session, theme: theme, barHeight: 4, timeSize: metrics.type(.sm))
                    .padding(.top, 24)
            } else {
                NothingPlaying(theme: theme, size: metrics.type(.lg))
            }
        }
    }
}

// MARK: - Album wall & gallery

/// Only the progress block observes the clock. Comparing snapshots here keeps
/// signal frames and position ticks out of the album and image pipelines.
private struct AlbumPlayback: View, Equatable {
    let session: Session
    let metrics: DisplayMetrics
    let gallery: Bool
    let historyAlbums: [Album]
    let track: Track?
    let address: String
    let background: String
    let state: String
    let queue: [QueueItem]

    init(session: Session, metrics: DisplayMetrics, gallery: Bool) {
        self.session = session
        self.metrics = metrics
        self.gallery = gallery
        historyAlbums = session.albums
        track = session.track
        address = session.address
        background = session.background
        state = session.state
        queue = session.queue
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.session === rhs.session && lhs.metrics == rhs.metrics && lhs.gallery == rhs.gallery
            && lhs.historyAlbums == rhs.historyAlbums && lhs.track == rhs.track && lhs.address == rhs.address
            && (lhs.gallery || (lhs.background == rhs.background && lhs.state == rhs.state && lhs.queue == rhs.queue))
    }

    var body: some View {
        let collection = AlbumCollection(track: track, history: historyAlbums)
        if gallery {
            AlbumGalleryPlayback(session: session, albums: collection.gallery, pinsCurrent: collection.pinsCurrent)
                .id(address)
        } else {
            wall(collection)
        }
    }

    @ViewBuilder
    private func wall(_ collection: AlbumCollection) -> some View {
        let theme = DisplayTheme.resolve(background, scrimBoost: 0.2)
        let url = session.artworkURL(collection.current?.artworkKey)
        let albums = collection.history
        let pad = clamp(metrics.width * 0.034, 24, 80)
        let innerW = metrics.width - pad * 2
        let innerH = metrics.height - pad * 2
        let aspect = metrics.width / metrics.height
        let wide = metrics.width > 1050 && aspect > 1.2

        Group {
            if wide {
                let gap = clamp(metrics.width * 0.04, 32, 96)
                let heroW = (innerW - gap) * 1.35 / 2.25
                HStack(spacing: gap) {
                    hero(theme: theme, url: url, width: heroW, height: innerH, artMax: metrics.height * 0.66)
                        .frame(width: heroW)
                    history(albums, theme: theme, width: innerW - gap - heroW, height: innerH, columns: 4)
                }
            } else {
                let portrait = aspect <= 1.2
                let gap = clamp(metrics.height * (portrait ? 0.02 : 0.03), 16, 48)
                let heroH = portrait ? metrics.height * 0.27 : (innerH - gap) * 1.18 / 2
                VStack(spacing: gap) {
                    hero(theme: theme, url: url, width: innerW, height: heroH, artMax: portrait ? metrics.height * 0.25 : metrics.height * 0.44)
                        .frame(height: heroH)
                    history(albums, theme: theme, width: innerW, height: innerH - heroH - gap, columns: metrics.width <= 620 ? 2 : 4)
                }
            }
        }
        .padding(pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { BackdropView(theme: theme, url: url).ignoresSafeArea() }
    }

    @ViewBuilder
    private func hero(theme: DisplayTheme, url: URL?, width: CGFloat, height: CGFloat, artMax: CGFloat) -> some View {
        let gap = clamp(metrics.width * 0.03, 24, 72)
        let art = min((width - gap) * 1.12 / 2, height, artMax)
        let radius = clamp(metrics.width * 0.008, 8, 20)
        HStack(spacing: gap) {
            ArtworkView(url: url, theme: theme, fill: true, cornerRadius: radius, shadowRadius: 40, shadowY: 24)
                .frame(width: art, height: art)
            heroCopy(theme: theme)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxHeight: .infinity)
    }

    @ViewBuilder
    private func heroCopy(theme: DisplayTheme) -> some View {
        let title = metrics.viewport(32, 3.3, 92.8)
        let caption = metrics.viewport(11.5, 0.75, 16.8)
        VStack(alignment: .leading, spacing: 0) {
            PlayStateIndicator(state: state, color: theme.tertiary, size: caption * 1.2)
                .frame(height: caption * 1.2)
            if let track {
                Text(track.title)
                    .font(.system(size: title, weight: .semibold))
                    .tracking(-title * 0.03)
                    .lineLimit(3)
                    .minimumScaleFactor(0.7)
                    .foregroundStyle(theme.primary)
                    .padding(.top, clamp(metrics.width * 0.014, 11, 26))
                Text(track.artist)
                    .font(.system(size: metrics.viewport(17.6, 1.55, 38.4)))
                    .lineLimit(1)
                    .foregroundStyle(theme.secondary)
                    .padding(.top, clamp(metrics.width * 0.016, 16, 29))
                Text(track.album)
                    .font(.system(size: metrics.viewport(14.4, 1, 24)))
                    .lineLimit(1)
                    .foregroundStyle(theme.tertiary)
                    .padding(.top, 5)
                ProgressBlock(session: session, theme: theme, barHeight: 3, timeSize: caption)
                    .padding(.top, clamp(metrics.width * 0.025, 24, 48))
                UpNextLine(queue: queue, theme: theme, size: caption * 1.15, limit: 2, showArtist: false)
                    .padding(.top, caption * 0.6)
            } else {
                NothingPlaying(theme: theme, size: title * 0.8)
                    .padding(.top, 12)
            }
        }
    }

    @ViewBuilder
    private func history(_ albums: [Album], theme: DisplayTheme, width: CGFloat, height: CGFloat, columns: Int) -> some View {
        let spacing = clamp(metrics.width * 0.0125, 8, 29)
        let nameSize = metrics.viewport(11.5, 0.75, 32)
        let artistSize = metrics.viewport(10.2, 0.6, 24)
        let headerSize = metrics.viewport(11, 0.7, 16)
        let headerH = headerSize * 1.4 + spacing
        let caption = clamp(metrics.width * 0.0065, 5, 13) + nameSize * 1.25 + artistSize * 1.3 + 3
        let grid = AlbumWallGrid(size: CGSize(width: width, height: height - headerH), count: albums.count,
                                 maxColumns: columns, spacing: spacing, caption: caption)

        VStack(alignment: .leading, spacing: spacing) {
            HStack {
                Image(systemName: "clock.arrow.circlepath")
                    .accessibilityLabel("Recently played")
                Spacer()
                if !albums.isEmpty {
                    Text("\(albums.count)").monospacedDigit()
                }
            }
            .font(.system(size: headerSize, weight: .semibold))
            .foregroundStyle(theme.tertiary)
            .frame(height: headerSize * 1.4)

            if albums.isEmpty {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(theme.primary.opacity(0.12), style: StrokeStyle(lineWidth: 1, dash: [6, 6]))
                    .overlay {
                        Image(systemName: "square.stack")
                            .font(.system(size: 40, weight: .light))
                            .foregroundStyle(theme.tertiary.opacity(0.6))
                    }
                    .frame(maxHeight: min(height - headerH, 280))
            } else {
                let initial = AlbumRotation(albums: albums, capacity: grid.capacity, pinsCurrent: false)
                RotatingAlbums(initial: initial) { visible in
                    LazyVGrid(
                        columns: Array(repeating: GridItem(.fixed(grid.tile), spacing: spacing, alignment: .top),
                                       count: grid.columns),
                        alignment: .center,
                        spacing: spacing
                    ) {
                        ForEach(visible.indices, id: \.self) { slot in
                            let album = visible[slot]
                            VStack(alignment: .leading, spacing: 0) {
                                ArtworkView(
                                    url: session.artworkURL(album.artworkKey),
                                    theme: theme,
                                    fill: true,
                                    cornerRadius: clamp(metrics.width * 0.005, 5, 12),
                                    shadowRadius: 14,
                                    shadowY: 8
                                )
                                .frame(width: grid.tile, height: grid.tile)
                                Text(album.album)
                                    .font(.system(size: nameSize, weight: .medium))
                                    .foregroundStyle(theme.primary)
                                    .padding(.top, clamp(metrics.width * 0.0065, 5, 13))
                                Text(album.artist)
                                    .font(.system(size: artistSize))
                                    .foregroundStyle(theme.tertiary)
                                    .padding(.top, 3)
                            }
                            .lineLimit(1)
                            .frame(width: grid.tile, alignment: .leading)
                            .accessibilityElement(children: .combine)
                            .id(album.artworkKey ?? album.id)
                            .transition(.albumReveal)
                        }
                    }
                }
            }
        }
        .frame(width: width, height: height, alignment: .center)
    }
}

private struct AlbumGalleryPlayback: View {
    let session: Session
    let albums: [Album]
    let pinsCurrent: Bool

    var body: some View {
        GeometryReader { geo in
            if albums.isEmpty {
                Image(systemName: "square.grid.3x3")
                    .font(.system(size: 56, weight: .ultraLight))
                    .foregroundStyle(DisplayTheme.resolve("black").placeholderGlyph)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityLabel("Nothing playing")
            } else {
                let grid = AlbumGalleryGrid(size: geo.size, count: albums.count)
                let initial = AlbumRotation(albums: albums, capacity: grid.capacity, pinsCurrent: pinsCurrent)
                RotatingAlbums(initial: initial) { visible in
                    ZStack {
                        ForEach(visible.indices, id: \.self) { slot in
                            let album = visible[slot]
                            AsyncImage(url: session.artworkURL(album.artworkKey)) { phase in
                                phase.image?.resizable().scaledToFill()
                            }
                            .frame(width: grid.tile, height: grid.tile)
                            .clipped()
                            .accessibilityLabel("\(album.album), \(album.artist)")
                            .id(album.artworkKey)
                            .transition(.albumReveal)
                            .position(grid.center(of: slot))
                        }
                    }
                }
            }
        }
        .background(Color.black)
        .clipped()
        .ignoresSafeArea()
    }
}

/// Sleep only while the scene is active. The task is cancelled on disappearance,
/// a change of collection/capacity, or a switch to Reduce Motion.
private struct RotatingAlbums<Content: View>: View {
    let initial: AlbumRotation
    let content: (ArraySlice<Album>) -> Content
    @State private var rotation: AlbumRotation?
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var current: AlbumRotation {
        guard let rotation, rotation.albums == initial.albums, rotation.capacity == initial.capacity,
              rotation.pinsCurrent == initial.pinsCurrent else { return initial }
        return rotation
    }

    var body: some View {
        let running = phase == .active && !reduceMotion && initial.canAdvance
        content(current.visible)
            .task(id: running ? initial : nil) {
                guard running else { return }
                var next = current
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(5)) } catch { return }
                    guard !Task.isCancelled else { return }
                    next.advance()
                    withAnimation(.easeInOut(duration: 0.75)) { rotation = next }
                }
            }
    }
}

private struct CoverTurn: ViewModifier {
    let degrees: Double
    func body(content: Content) -> some View {
        content.rotation3DEffect(.degrees(degrees), axis: (x: 0, y: 1, z: 0), perspective: 0.35)
    }
}

private extension AnyTransition {
    static var albumReveal: AnyTransition {
        .asymmetric(
            insertion: .modifier(active: CoverTurn(degrees: -65), identity: CoverTurn(degrees: 0)),
            removal: .modifier(active: CoverTurn(degrees: 65), identity: CoverTurn(degrees: 0))
        ).combined(with: .opacity)
    }
}
