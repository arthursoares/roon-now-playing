import SwiftUI

@main
struct DisplayApp: App {
    var body: some Scene {
        WindowGroup { DisplayRoot().preferredColorScheme(.dark) }
    }
}

private struct DisplayRoot: View {
    @Environment(\.scenePhase) private var phase
    @StateObject private var session = Session()
    @StateObject private var discovery = ServerDiscovery()
    @State private var address = ""
    @State private var settings = false
    @State private var suspended = true
    @State private var idle = false
    @State private var wakeCount = 0

    private let layouts = Session.knownLayouts

    private var displaying: Bool {
        session.connected && session.zones.contains { $0.id == session.zoneID } && !settings
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if displaying {
                display
            } else {
                configuration
                    .onAppear { if phase == .active { discovery.start() } }
                    .onDisappear { discovery.stop() }
            }
        }
        .onAppear { address = session.address }
        .onChange(of: phase, initial: true) { _, phase in
            if phase == .active && !displaying { discovery.start() }
            if phase == .background { discovery.stop() }
            if phase == .active, suspended {
                suspended = false
                if !session.address.isEmpty { session.connect(session.address) }
            } else if phase == .background {
                suspended = true
                session.disconnect()
            }
            UIApplication.shared.isIdleTimerDisabled = phase == .active && displaying
        }
        .onChange(of: displaying) { _, playing in
            UIApplication.shared.isIdleTimerDisabled = phase == .active && playing
        }
        .onChange(of: session.locked) { _, locked in
            if locked { settings = false }
        }
    }

    private struct IdleTimer: Equatable {
        let zone: String?
        let state: String
        let settings: DisplaySettings
        let wakeCount: Int
    }

    private var display: some View {
        let prefs = session.displaySettings
        let mode = idle ? prefs.idleMode : "off"
        let layout = mode == "layout" ? prefs.idleLayout : session.layout
        return ZStack {
            if mode == "clock" {
                TimelineView(.everyMinute) { time in
                    Text(time.date, style: .time).font(.system(size: 100, weight: .light)).monospacedDigit()
                }
            } else if mode == "black" {
                Color.black
            } else if layout == "visualizer" {
                VisualizerView(session: session)
                    .id(session.zoneID)
                    .ignoresSafeArea()
            } else if layout.hasPrefix("facts-") || Session.signalLayouts.contains(layout) {
                ExtraPlayback(session: session, layoutOverride: layout)
            } else {
                PlaybackView(session: session, layoutOverride: layout)
            }
            if prefs.nightDimmingEnabled {
                TimelineView(.everyMinute) { time in
                    let now = Calendar.current.dateComponents([.hour, .minute], from: time.date)
                    let schedule = NightSchedule(start: prefs.nightDimmingStart, end: prefs.nightDimmingEnd)
                    if schedule.contains(hour: now.hour ?? 0, minute: now.minute ?? 0) {
                        Color.black.opacity(1 - Double(prefs.nightBrightness) / 100).ignoresSafeArea()
                    }
                }.allowsHitTesting(false)
            }
        }
        .task(id: IdleTimer(zone: session.zoneID, state: session.state, settings: prefs, wakeCount: wakeCount)) {
            idle = false
            guard session.state != "playing", prefs.idleMode != "off" else { return }
            do {
                try await Task.sleep(for: .seconds(60 * min(60, max(1, prefs.idleDelayMinutes))))
                idle = true
            } catch { return }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        #if os(tvOS)
        .focusable()
        .focusEffectDisabled()
        .onTapGesture(perform: cycle)
        .onExitCommand(perform: session.locked && !idle ? nil : openSettings)
        #else
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .onTapGesture(count: 2, perform: openSettings)
        .onTapGesture(perform: cycle)
        .accessibilityAction(named: "Settings", openSettings)
        #endif
    }

    private func openSettings() {
        if idle { wakeCount += 1 }
        else if !session.locked {
            address = session.address
            settings = true
        }
    }

    private func cycle() {
        if idle { wakeCount += 1; return }
        guard !session.locked else { return }
        let choices = session.enabledLayouts ?? layouts.filter { !Session.signalLayouts.contains($0) }
        guard !choices.isEmpty else { return }
        let next = (choices.firstIndex(of: session.layout) ?? -1) + 1
        session.setLayout(choices[next % choices.count])
    }

    private var configuration: some View {
        NavigationStack {
            Form {
                if session.connected {
                    Section("Select Zone") {
                        if session.zones.isEmpty {
                            Label("No Zones Available", systemImage: "speaker.slash")
                        }
                        ForEach(session.zones) { zone in
                            Button {
                                session.select(zoneID: zone.id)
                                settings = false
                            } label: {
                                HStack {
                                    Text(zone.name)
                                    Spacer()
                                    if zone.id == session.zoneID { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    }
                    Picker("Change Layout", selection: Binding(
                        get: { session.layout }, set: { session.setLayout($0) }
                    )) {
                        ForEach(layouts, id: \.self) { name in
                            Text(name.replacingOccurrences(of: "-", with: " ").capitalized).tag(name)
                        }
                    }
                }
                Section("Local Network") {
                    if discovery.servers.isEmpty {
                        Text("Searching local network…").foregroundStyle(.secondary)
                    }
                    ForEach(discovery.servers) { server in
                        Button {
                            address = server.address
                            connect()
                        } label: {
                            VStack(alignment: .leading) {
                                Text(server.name)
                                Text(server.address).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                Section {
                    TextField("http://192.168.1.50:3000", text: $address)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onSubmit(connect)
                    Button("Connect", action: connect)
                        .disabled(address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if let error = session.error { Text(error).foregroundStyle(.orange) }
                    else if !session.connected && !session.address.isEmpty {
                        ProgressView("Connecting…")
                    }
                } header: {
                    Text("Server URL")
                } footer: {
                    Text("Enter the URL of your Roon Now Playing server (not your Roon Core).")
                }
            }
            .navigationTitle(settings ? "Settings" : "Roon Now Playing")
            #if os(tvOS)
            .onExitCommand(perform: settings ? { settings = false } : nil)
            #else
            .toolbar {
                if settings {
                    Button("Done") { settings = false }
                }
            }
            #endif
        }
    }

    private func connect() {
        session.connect(address)
        if session.error == nil {
            address = session.address
            settings = false
        }
    }
}
