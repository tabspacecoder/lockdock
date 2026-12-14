import Foundation
import Cocoa
import ApplicationServices
import CoreGraphics
import IOKit

// MARK: - Models & State Paths

enum DockPosition: String, Codable {
    case bottom, left, right
}

struct DisplayInfo: Codable {
    let id: UInt32
    let uuid: String
    let serialNumber: UInt32?
    let name: String
    let resolution: String
    let isPrimary: Bool
    let retina: Bool
    let cgX: Int
    let cgY: Int
    let cgW: Int
    let cgH: Int

    var frame: CGRect {
        CGRect(x: cgX, y: cgY, width: cgW, height: cgH)
    }
}

struct LockState: Codable {
    let pid: Int32
    let displayId: UInt32
    let displayUuid: String
    let displayName: String
    let startedAt: TimeInterval
}

struct StatusOutput: Codable {
    let hasAccessibility: Bool
    let dockPosition: String
    let currentDockDisplayId: UInt32?
    let currentDockDisplayName: String?
    let lockActive: Bool
    let lockState: LockState?
    let displays: [DisplayInfo]
}

private func stateFileURL() -> URL {
    URL(fileURLWithPath: "/tmp/lock-dock-\(getuid()).json")
}

private func readLockState() -> LockState? {
    let url = stateFileURL()
    guard let data = try? Data(contentsOf: url),
          let state = try? JSONDecoder().decode(LockState.self, from: data) else {
        return nil
    }
    // Check if the process is still alive
    if kill(state.pid, 0) != 0 && errno == ESRCH {
        try? FileManager.default.removeItem(at: url)
        return nil
    }
    return state
}

private func writeLockState(_ state: LockState) {
    let url = stateFileURL()
    if let data = try? JSONEncoder().encode(state) {
        try? data.write(to: url, options: .atomic)
    }
}

private func clearLockStateIfOwned() {
    let url = stateFileURL()
    if let data = try? Data(contentsOf: url),
       let state = try? JSONDecoder().decode(LockState.self, from: data),
       state.pid == getpid() {
        try? FileManager.default.removeItem(at: url)
    }
}

// MARK: - Display Fingerprinting

private func getDisplaySerialNumber(for displayID: CGDirectDisplayID) -> UInt32? {
    var iterator: io_iterator_t = 0
    let matching = IOServiceMatching("IODisplayConnect")
    guard IOServiceGetMatchingServices(mach_port_t(0), matching, &iterator) == KERN_SUCCESS else {
        return nil
    }
    defer { IOObjectRelease(iterator) }

    let displayVendor = CGDisplayVendorNumber(displayID)
    let displayProduct = CGDisplayModelNumber(displayID)
    let displaySerial = CGDisplaySerialNumber(displayID)

    while case let service = IOIteratorNext(iterator), service != 0 {
        defer { IOObjectRelease(service) }
        if let info = IODisplayCreateInfoDictionary(service, IOOptionBits(kIODisplayOnlyPreferredName))?.takeRetainedValue() as? [String: Any],
           let vendorID = info[kDisplayVendorID] as? Int,
           let productID = info[kDisplayProductID] as? Int,
           let serialNumber = info[kDisplaySerialNumber] as? Int {
            if UInt32(vendorID) == displayVendor && UInt32(productID) == displayProduct {
                if serialNumber != 0 {
                    return UInt32(serialNumber)
                } else if displaySerial != 0 {
                    return displaySerial
                }
            }
        }
    }

    return displaySerial != 0 ? displaySerial : nil
}

private func createStableDisplayFingerprint(for displayID: CGDirectDisplayID) -> String {
    var uuidString = "DisplayID-\(displayID)"
    if let uuid = CGDisplayCreateUUIDFromDisplayID(displayID) {
        let uuidRef = uuid.takeRetainedValue()
        uuidString = CFUUIDCreateString(nil, uuidRef) as String
    }

    if let serial = getDisplaySerialNumber(for: displayID), serial != 0 {
        return "\(uuidString)-SN\(serial)"
    }

    let vendor = CGDisplayVendorNumber(displayID)
    let model = CGDisplayModelNumber(displayID)
    if vendor != 0 || model != 0 {
        return "\(uuidString)-V\(vendor)M\(model)"
    }

    return uuidString
}

private func extractBaseUUID(from fingerprint: String) -> String {
    if let range = fingerprint.range(of: "-SN") {
        return String(fingerprint[..<range.lowerBound])
    }
    if let range = fingerprint.range(of: "-V") {
        return String(fingerprint[..<range.lowerBound])
    }
    return fingerprint
}

// MARK: - Display Discovery & Dock Introspection

private func getDockOrientation() -> DockPosition {
    if let orientation = UserDefaults(suiteName: "com.apple.dock")?.string(forKey: "orientation") {
        switch orientation.lowercased() {
        case "left": return .left
        case "right": return .right
        default: return .bottom
        }
    }
    return .bottom
}

private func getDisplayName(for displayID: CGDirectDisplayID) -> (name: String, retina: Bool, resolution: String) {
    let key = NSDeviceDescriptionKey("NSScreenNumber")
    let bounds = CGDisplayBounds(displayID)
    let fallbackRes = "\(Int(bounds.width.rounded()))x\(Int(bounds.height.rounded()))"

    if let screen = NSScreen.screens.first(where: {
        ($0.deviceDescription[key] as? NSNumber)?.uint32Value == displayID
    }) {
        let w = Int(screen.frame.width.rounded())
        let h = Int(screen.frame.height.rounded())
        let retina = screen.backingScaleFactor >= 2.0
        return (screen.localizedName, retina, "\(w)x\(h)")
    }

    if displayID == CGMainDisplayID() {
        return ("Primary Display", false, fallbackRes)
    }

    let mainFrame = CGDisplayBounds(CGMainDisplayID())
    if bounds.minX > mainFrame.maxX { return ("Right Display", false, fallbackRes) }
    if bounds.maxX < mainFrame.minX { return ("Left Display", false, fallbackRes) }
    if bounds.minY > mainFrame.maxY { return ("Bottom Display", false, fallbackRes) }
    if bounds.maxY < mainFrame.minY { return ("Top Display", false, fallbackRes) }
    return ("Secondary Display", false, fallbackRes)
}

private func getAllDisplays() -> [DisplayInfo] {
    let maxDisplays: UInt32 = 16
    var displayIDs = [CGDirectDisplayID](repeating: 0, count: Int(maxDisplays))
    var displayCount: UInt32 = 0

    guard CGGetActiveDisplayList(maxDisplays, &displayIDs, &displayCount) == .success else {
        return []
    }

    let mainID = CGMainDisplayID()
    var displays: [DisplayInfo] = []

    for i in 0..<Int(displayCount) {
        let displayID = displayIDs[i]
        let bounds = CGDisplayBounds(displayID)
        if bounds.width == 0 || bounds.height == 0 { continue }

        let uuid = createStableDisplayFingerprint(for: displayID)
        let serial = getDisplaySerialNumber(for: displayID)
        let info = getDisplayName(for: displayID)
        let isPrimary = displayID == mainID

        displays.append(DisplayInfo(
            id: displayID,
            uuid: uuid,
            serialNumber: serial,
            name: info.name,
            resolution: info.resolution,
            isPrimary: isPrimary,
            retina: info.retina,
            cgX: Int(bounds.origin.x.rounded()),
            cgY: Int(bounds.origin.y.rounded()),
            cgW: Int(bounds.size.width.rounded()),
            cgH: Int(bounds.size.height.rounded())
        ))
    }

    displays.sort { a, b in
        if a.isPrimary != b.isPrimary { return a.isPrimary }
        return a.cgX < b.cgX
    }

    return displays
}

private func getCurrentDockDisplayID(displays: [DisplayInfo]) -> UInt32? {
    guard AXIsProcessTrusted(),
          let dockApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first else {
        return nil
    }

    let dockElement = AXUIElementCreateApplication(dockApp.processIdentifier)
    var windowsValue: CFTypeRef?
    let res = AXUIElementCopyAttributeValue(dockElement, kAXWindowsAttribute as CFString, &windowsValue)
    guard res == .success, let windows = windowsValue as? [AXUIElement], let win = windows.first else {
        return nil
    }

    var posValue: CFTypeRef?
    guard AXUIElementCopyAttributeValue(win, kAXPositionAttribute as CFString, &posValue) == .success,
          let posVal = posValue else {
        return nil
    }

    var pos = CGPoint.zero
    guard AXValueGetValue(posVal as! AXValue, .cgPoint, &pos) else {
        return nil
    }

    var size = CGSize.zero
    var sizeValue: CFTypeRef?
    if AXUIElementCopyAttributeValue(win, kAXSizeAttribute as CFString, &sizeValue) == .success,
       let sizeVal = sizeValue {
        _ = AXValueGetValue(sizeVal as! AXValue, .cgSize, &size)
    }

    let probePoint = CGPoint(x: pos.x + max(1, size.width / 2), y: pos.y + max(1, size.height / 2))
    for d in displays {
        if d.frame.insetBy(dx: -2, dy: -2).contains(probePoint) {
            return d.id
        }
    }
    for d in displays {
        if d.frame.insetBy(dx: -2, dy: -2).contains(pos) {
            return d.id
        }
    }
    return nil
}

// MARK: - Dock Engine (Relocation + Event Tap Lock)

final class DockEngine {
    private var eventTap: CFMachPort?
    private var runLoopSource: CFRunLoopSource?
    private var isMonitoring = false
    private var isRelocating = false
    private var currentlyInCorner = false
    private var availableDisplays: [DisplayInfo] = []
    private var dockPosition: DockPosition = .bottom
    private var targetDisplayUUID: String = ""
    private var targetDisplayName: String = ""
    private var activeAnchorID: CGDirectDisplayID = CGMainDisplayID()
    private var pendingRelocationWork: DispatchWorkItem?
    private var permissionTimer: Timer?
    private var sigTermSource: DispatchSourceSignal?
    private var sigIntSource: DispatchSourceSignal?

    private let syntheticEventMarker: Int64 = 0x4C444B43 // "LDKC"
    private let cornerZoneSize: CGFloat = 1

    func refreshDisplays() {
        availableDisplays = getAllDisplays()
        dockPosition = getDockOrientation()
        resolveActiveAnchor()
    }

    private func resolveActiveAnchor() {
        if availableDisplays.count == 1, let only = availableDisplays.first {
            activeAnchorID = only.id
            return
        }

        if let exact = availableDisplays.first(where: { $0.uuid == targetDisplayUUID }) {
            activeAnchorID = exact.id
            targetDisplayName = exact.name
            return
        }

        let base = extractBaseUUID(from: targetDisplayUUID)
        if let flex = availableDisplays.first(where: { extractBaseUUID(from: $0.uuid) == base }) {
            activeAnchorID = flex.id
            targetDisplayUUID = flex.uuid
            targetDisplayName = flex.name
            return
        }

        // Target temporarily disconnected: fall back to main display without overwriting targetDisplayUUID
        activeAnchorID = CGMainDisplayID()
    }

    private func getApproachPoint(for display: DisplayInfo) -> CGPoint {
        let frame = display.frame
        let offset: CGFloat = 50
        switch dockPosition {
        case .bottom:
            return CGPoint(x: frame.midX, y: frame.maxY - offset)
        case .left:
            return CGPoint(x: frame.minX + offset, y: frame.midY)
        case .right:
            return CGPoint(x: frame.maxX - offset, y: frame.midY)
        }
    }

    private func getDockTriggerPoint(for display: DisplayInfo) -> CGPoint {
        let frame = display.frame
        switch dockPosition {
        case .bottom:
            return CGPoint(x: frame.midX, y: frame.maxY - 1)
        case .left:
            return CGPoint(x: frame.minX + 1, y: frame.midY)
        case .right:
            return CGPoint(x: frame.maxX - 1, y: frame.midY)
        }
    }

    private func getCornerZones(for display: DisplayInfo) -> [CGRect] {
        let frame = display.frame
        let s = cornerZoneSize
        switch dockPosition {
        case .bottom:
            return [
                CGRect(x: frame.minX, y: frame.maxY - s, width: s, height: s),
                CGRect(x: frame.maxX - s, y: frame.maxY - s, width: s, height: s)
            ]
        case .left:
            return [
                CGRect(x: frame.minX, y: frame.minY, width: s, height: s),
                CGRect(x: frame.minX, y: frame.maxY - s, width: s, height: s)
            ]
        case .right:
            return [
                CGRect(x: frame.maxX - s, y: frame.minY, width: s, height: s),
                CGRect(x: frame.maxX - s, y: frame.maxY - s, width: s, height: s)
            ]
        }
    }

    private func getDockTriggerZone(for display: DisplayInfo) -> CGRect {
        let frame = display.frame
        switch dockPosition {
        case .bottom:
            return CGRect(x: frame.minX, y: frame.maxY - 10, width: frame.width, height: 10)
        case .left:
            return CGRect(x: frame.minX, y: frame.minY, width: 10, height: frame.height)
        case .right:
            return CGRect(x: frame.maxX - 10, y: frame.minY, width: 10, height: frame.height)
        }
    }

    private func warpCursorAwayFromEdge(from location: CGPoint, display: DisplayInfo) {
        let offset: CGFloat = 15
        var newLoc = location
        switch dockPosition {
        case .bottom:
            newLoc.y = display.frame.maxY - offset
        case .left:
            newLoc.x = display.frame.minX + offset
        case .right:
            newLoc.x = display.frame.maxX - offset
        }
        CGWarpMouseCursorPosition(newLoc)
        CGAssociateMouseAndMouseCursorPosition(1)
    }

    private func shouldBlockDockMovement(at location: CGPoint) -> Bool {
        for display in availableDisplays {
            if display.id == activeAnchorID { continue }

            let corners = getCornerZones(for: display)
            if corners.contains(where: { $0.contains(location) }) {
                if !currentlyInCorner {
                    currentlyInCorner = true
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.01) { [weak self] in
                        self?.warpCursorAwayFromEdge(from: location, display: display)
                    }
                    return false
                }
                return true
            }

            if getDockTriggerZone(for: display).contains(location) {
                currentlyInCorner = false
                return true
            }
        }

        currentlyInCorner = false
        return false
    }

    private func handleMouseEvent(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent) -> Unmanaged<CGEvent>? {
        guard type == .mouseMoved else {
            return Unmanaged.passUnretained(event)
        }

        if isRelocating {
            let marker = event.getIntegerValueField(.eventSourceUserData)
            if marker == syntheticEventMarker {
                return Unmanaged.passUnretained(event)
            }
            return nil
        }

        if isMonitoring && shouldBlockDockMovement(at: event.location) {
            return nil
        }

        return Unmanaged.passUnretained(event)
    }

    private func installEventTap() -> Bool {
        guard eventTap == nil else { return true }

        let mouseMovedMask = UInt64(1) << CGEventType.mouseMoved.rawValue
        let disabledTimeoutMask = UInt64(1) << CGEventType.tapDisabledByTimeout.rawValue
        let disabledUserMask = UInt64(1) << CGEventType.tapDisabledByUserInput.rawValue
        let eventMask = CGEventMask(mouseMovedMask | disabledTimeoutMask | disabledUserMask)

        eventTap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: eventMask,
            callback: { (proxy, type, event, refcon) -> Unmanaged<CGEvent>? in
                guard let refcon = refcon else {
                    return Unmanaged.passUnretained(event)
                }
                let engine = Unmanaged<DockEngine>.fromOpaque(refcon).takeUnretainedValue()
                if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                    if let tap = engine.eventTap {
                        CGEvent.tapEnable(tap: tap, enable: true)
                    }
                    return Unmanaged.passUnretained(event)
                }
                return engine.handleMouseEvent(proxy: proxy, type: type, event: event)
            },
            userInfo: Unmanaged.passUnretained(self).toOpaque()
        )

        guard let tap = eventTap else {
            return false
        }

        runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), runLoopSource, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        return true
    }

    private func removeEventTap() {
        if let tap = eventTap {
            CGEvent.tapEnable(tap: tap, enable: false)
            eventTap = nil
        }
        if let src = runLoopSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), src, .commonModes)
            runLoopSource = nil
        }
    }

    func relocateSync(to display: DisplayInfo) {
        dockPosition = getDockOrientation()
        let displays = getAllDisplays()
        guard displays.count > 1 else { return }

        if let currentDock = getCurrentDockDisplayID(displays: displays), currentDock == display.id {
            return
        }

        let originalPosition = CGEvent(source: nil)?.location ?? .zero
        var tempTapCreated = false
        if eventTap == nil && AXIsProcessTrusted() {
            tempTapCreated = installEventTap()
        }

        isRelocating = true
        let eventSource = CGEventSource(stateID: .hidSystemState)
        let approach = getApproachPoint(for: display)
        let edge = getDockTriggerPoint(for: display)

        CGWarpMouseCursorPosition(approach)
        Thread.sleep(forTimeInterval: 0.03)

        for i in 0..<8 {
            let t = CGFloat(i) / 7.0
            let pt = CGPoint(
                x: approach.x + (edge.x - approach.x) * t,
                y: approach.y + (edge.y - approach.y) * t
            )
            CGWarpMouseCursorPosition(pt)
            if let ev = CGEvent(mouseEventSource: eventSource, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
                ev.setIntegerValueField(.eventSourceUserData, value: syntheticEventMarker)
                ev.post(tap: .cghidEventTap)
            }
            Thread.sleep(forTimeInterval: 0.015)
        }

        for _ in 0..<8 {
            CGWarpMouseCursorPosition(edge)
            if let ev = CGEvent(mouseEventSource: eventSource, mouseType: .mouseMoved, mouseCursorPosition: edge, mouseButton: .left) {
                ev.setIntegerValueField(.eventSourceUserData, value: syntheticEventMarker)
                ev.post(tap: .cghidEventTap)
            }
            Thread.sleep(forTimeInterval: 0.025)
        }

        // Restore cursor AND post a synthetic mouseMoved so Dock hover state clears
        CGWarpMouseCursorPosition(originalPosition)
        if let ev = CGEvent(mouseEventSource: eventSource, mouseType: .mouseMoved, mouseCursorPosition: originalPosition, mouseButton: .left) {
            ev.setIntegerValueField(.eventSourceUserData, value: syntheticEventMarker)
            ev.post(tap: .cghidEventTap)
        }
        CGAssociateMouseAndMouseCursorPosition(1)

        isRelocating = false
        if tempTapCreated && !isMonitoring {
            removeEventTap()
        }
    }

    private func scheduleRelocation(after delay: TimeInterval) {
        pendingRelocationWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.pendingRelocationWork = nil
            self.refreshDisplays()
            if let target = self.availableDisplays.first(where: { $0.id == self.activeAnchorID }) {
                DispatchQueue.global(qos: .userInitiated).async {
                    self.relocateSync(to: target)
                }
            }
        }
        pendingRelocationWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    func runLockDaemon(targetDisplay: DisplayInfo) -> Never {
        if !AXIsProcessTrusted() {
            fputs("ERROR:ACCESSIBILITY_REQUIRED\n", stderr)
            exit(2)
        }

        availableDisplays = getAllDisplays()
        dockPosition = getDockOrientation()
        targetDisplayUUID = targetDisplay.uuid
        targetDisplayName = targetDisplay.name
        activeAnchorID = targetDisplay.id

        guard installEventTap() else {
            fputs("ERROR:EVENT_TAP_FAILED\n", stderr)
            exit(3)
        }

        isMonitoring = true
        writeLockState(LockState(
            pid: getpid(),
            displayId: targetDisplay.id,
            displayUuid: targetDisplay.uuid,
            displayName: targetDisplay.name,
            startedAt: Date().timeIntervalSince1970
        ))

        // Initial relocation on background queue
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            self?.relocateSync(to: targetDisplay)
        }

        // Watch for display configuration changes
        CGDisplayRegisterReconfigurationCallback({ (_, flags, userInfo) in
            guard let userInfo = userInfo else { return }
            let engine = Unmanaged<DockEngine>.fromOpaque(userInfo).takeUnretainedValue()
            DispatchQueue.main.async {
                if flags.contains(.addFlag) {
                    engine.refreshDisplays()
                    engine.scheduleRelocation(after: 1.0)
                } else if flags.contains(.removeFlag) || flags.contains(.disabledFlag) || flags.contains(.movedFlag) || flags.contains(.desktopShapeChangedFlag) {
                    engine.refreshDisplays()
                } else if flags.contains(.enabledFlag) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) {
                        engine.refreshDisplays()
                    }
                } else if flags.contains(.setMainFlag) || flags.contains(.setModeFlag) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                        engine.refreshDisplays()
                    }
                }
            }
        }, Unmanaged.passUnretained(self).toOpaque())

        // Re-anchor on wake and screen unlock
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self = self else { return }
            self.scheduleRelocation(after: 3.0)
            DispatchQueue.main.asyncAfter(deadline: .now() + 8.0) { [weak self] in
                guard let self = self else { return }
                self.refreshDisplays()
                if let current = getCurrentDockDisplayID(displays: self.availableDisplays),
                   current != self.activeAnchorID,
                   let target = self.availableDisplays.first(where: { $0.id == self.activeAnchorID }) {
                    DispatchQueue.global(qos: .userInitiated).async {
                        self.relocateSync(to: target)
                    }
                }
            }
        }

        DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("com.apple.screenIsUnlocked"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.scheduleRelocation(after: 1.0)
        }

        // Periodically verify permissions & tap validity
        permissionTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if !AXIsProcessTrusted() {
                self.shutdown(code: 2)
            }
            if let tap = self.eventTap, !CFMachPortIsValid(tap) {
                self.shutdown(code: 3)
            }
        }

        // Clean shutdown on SIGTERM / SIGINT
        signal(SIGTERM, SIG_IGN)
        signal(SIGINT, SIG_IGN)
        let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        term.setEventHandler { [weak self] in self?.shutdown(code: 0) }
        term.resume()
        sigTermSource = term

        let intr = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
        intr.setEventHandler { [weak self] in self?.shutdown(code: 0) }
        intr.resume()
        sigIntSource = intr

        CFRunLoopRun()
        exit(0)
    }

    private func shutdown(code: Int32) -> Never {
        permissionTimer?.invalidate()
        permissionTimer = nil
        isMonitoring = false
        removeEventTap()
        clearLockStateIfOwned()
        CFRunLoopStop(CFRunLoopGetMain())
        exit(code)
    }
}

// MARK: - CLI Entrypoint

private func stopExistingLock() -> Bool {
    guard let state = readLockState() else {
        try? FileManager.default.removeItem(at: stateFileURL())
        return false
    }

    kill(state.pid, SIGTERM)
    for _ in 0..<20 {
        if kill(state.pid, 0) != 0 && errno == ESRCH {
            break
        }
        Thread.sleep(forTimeInterval: 0.05)
    }
    try? FileManager.default.removeItem(at: stateFileURL())
    return true
}

private func printJSON<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    if let data = try? encoder.encode(value),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
}

private func findDisplay(arg: String?, displays: [DisplayInfo]) -> DisplayInfo? {
    if let arg = arg {
        if let id = UInt32(arg), let byID = displays.first(where: { $0.id == id }) {
            return byID
        }
        if let byUUID = displays.first(where: { $0.uuid == arg }) {
            return byUUID
        }
        let base = extractBaseUUID(from: arg)
        if let byBase = displays.first(where: { extractBaseUUID(from: $0.uuid) == base }) {
            return byBase
        }
        if let byName = displays.first(where: { $0.name.localizedCaseInsensitiveCompare(arg) == .orderedSame }) {
            return byName
        }
    }
    return displays.first(where: { $0.isPrimary }) ?? displays.first
}

let args = Array(CommandLine.arguments.dropFirst())
let cmd = args.first ?? "status"

switch cmd {
case "list":
    printJSON(getAllDisplays())

case "status":
    let displays = getAllDisplays()
    let lockState = readLockState()
    let currentDockID = getCurrentDockDisplayID(displays: displays)
    let currentDockName = currentDockID.flatMap { id in displays.first(where: { $0.id == id })?.name }
    printJSON(StatusOutput(
        hasAccessibility: AXIsProcessTrusted(),
        dockPosition: getDockOrientation().rawValue,
        currentDockDisplayId: currentDockID,
        currentDockDisplayName: currentDockName,
        lockActive: lockState != nil,
        lockState: lockState,
        displays: displays
    ))

case "check-ax":
    let shouldPrompt = args.contains("--prompt")
    let trusted: Bool
    if shouldPrompt {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        trusted = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
    } else {
        trusted = AXIsProcessTrusted()
    }
    print(trusted ? "true" : "false")
    exit(trusted ? 0 : 2)

case "move":
    let displays = getAllDisplays()
    guard let target = findDisplay(arg: args.dropFirst().first, displays: displays) else {
        fputs("ERROR:NO_DISPLAY\n", stderr)
        exit(1)
    }
    let engine = DockEngine()
    engine.relocateSync(to: target)
    print("moved:\(target.id):\(target.name)")

case "lock":
    let displays = getAllDisplays()
    guard let target = findDisplay(arg: args.dropFirst().first, displays: displays) else {
        fputs("ERROR:NO_DISPLAY\n", stderr)
        exit(1)
    }
    _ = stopExistingLock()
    let engine = DockEngine()
    engine.runLockDaemon(targetDisplay: target)

case "unlock":
    let stopped = stopExistingLock()
    print(stopped ? "unlocked" : "not-locked")

default:
    fputs("Usage: dock-helper <list|status|check-ax [--prompt]|move <id|uuid|name>|lock <id|uuid|name>|unlock>\n", stderr)
    exit(1)
}
