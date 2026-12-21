// ChessAssistant/WebView.swift
import SwiftUI
import UIKit
import WebKit

struct WebView: UIViewRepresentable {
    let url: URL
    @Binding var isLoading: Bool
    @Binding var progress: Double
    @Binding var errorText: String?
    @Binding var engineReady: Bool
    @Binding var hintState: HintState?
    @Binding var fromColor: String
    @Binding var toColor: String
    @Binding var arrowColor: String
    @Binding var evalRatio: Double
    @Binding var evalText: String
    @Binding var autoActive: Bool
    @Binding var debugStatus: String
    @Binding var showStealthDot: Bool
    let reloadTrigger: Int
    let menuTrigger: Int
    let backTrigger: Int
    let stealth: Bool
    let fullOff: Bool

    func makeCoordinator() -> Coordinator {
        Coordinator(
            isLoading: $isLoading,
            progress: $progress,
            errorText: $errorText,
            engineReady: $engineReady,
            hintState: $hintState,
            fromColor: $fromColor,
            toColor: $toColor,
            arrowColor: $arrowColor,
            evalRatio: $evalRatio,
            evalText: $evalText,
            autoActive: $autoActive,
            debugStatus: $debugStatus,
            showStealthDot: $showStealthDot
        )
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.ignoresViewportScaleLimits = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        // Media was the classic "black screen" case: an ad/inline video element
        // autoplays, never gets a user gesture, and the whole page stays a black
        // rectangle. Allow playback without gesture so the element paints normally.
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true

        let contentController = config.userContentController
        contentController.add(context.coordinator, name: "sfIn")
        contentController.add(context.coordinator, name: "caCfg")

        // Seed the saved settings before the page scripts boot, so a reload or
        // a fresh launch never flashes the defaults.
        let seeded = UserDefaults.standard.string(forKey: "ca_saved_cfg") ?? "null"
        contentController.addUserScript(WKUserScript(
            source: "window.__qxSavedCfg = \(seeded);",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))

        let noYellowJS = """
        (function() {
            var CSS = 'wc-chess-board .highlight, chess-board .highlight, .board .highlight, [data-test-element="highlight"], wc-chess-board .last-move, chess-board .last-move, .highlight[style*="255, 255"], .highlight[style*="246, 246"], .highlight[style*="186, 202"], .highlight[style*="f6f669" i], .highlight[style*="baca2b" i], .highlight[style*="ffff33" i], .highlight[style*="ffff00" i] { opacity: 0 !important; background: transparent !important; background-color: transparent !important; visibility: hidden !important; }';
            function inject(root) {
                if (!root) return;
                try {
                    if (root.getElementById && root.getElementById('qx-no-yellow')) return;
                    if (root.querySelector && root.querySelector('#qx-no-yellow')) return;
                    var st = document.createElement('style');
                    st.id = 'qx-no-yellow';
                    st.textContent = CSS;
                    (root.head || root.documentElement || root).appendChild(st);
                } catch (e) {}
            }
            inject(document);
            function scan() {
                inject(document);
                var boards = document.querySelectorAll('wc-chess-board, chess-board');
                for (var i = 0; i < boards.length; i++) {
                    var b = boards[i];
                    if (b.shadowRoot) inject(b.shadowRoot);
                    var hs = b.querySelectorAll ? b.querySelectorAll('.highlight, [data-test-element="highlight"], .last-move') : [];
                    for (var j = 0; j < hs.length; j++) {
                        hs[j].style.setProperty('opacity', '0', 'important');
                        hs[j].style.setProperty('background', 'transparent', 'important');
                        hs[j].style.setProperty('background-color', 'transparent', 'important');
                        hs[j].style.setProperty('visibility', 'hidden', 'important');
                    }
                }
            }
            document.addEventListener('DOMContentLoaded', scan);
            setInterval(scan, 250);
        })();
        """
        contentController.addUserScript(WKUserScript(
            source: noYellowJS,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false
        ))

        for name in ["cheat", "gui"] {
            if let path = Bundle.main.path(forResource: name, ofType: "js"),
               let source = try? String(contentsOfFile: path, encoding: .utf8) {
                let userScript = WKUserScript(
                    source: source,
                    injectionTime: .atDocumentEnd,
                    forMainFrameOnly: true
                )
                contentController.addUserScript(userScript)
            }
        }

        let bridgeJS = """
        (function() {
            function attach() {
                if (window.__qx && typeof window.__qx.attachEngine === 'function') {
                    window.__qx.attachEngine(function(cmd) {
                        var text = (cmd && typeof cmd === 'object' && typeof cmd.data === 'string') ? cmd.data : String(cmd);
                        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.sfIn) {
                            window.webkit.messageHandlers.sfIn.postMessage(text);
                        }
                    });
                    return true;
                }
                return false;
            }
            if (!attach()) {
                var t = setInterval(function() {
                    if (attach()) clearInterval(t);
                }, 200);
            }
        })();
        """
        contentController.addUserScript(WKUserScript(
            source: bridgeJS,
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true
        ))

        let webView = WKWebView(frame: .zero, configuration: config)
        // The UA follows the OS actually running: a hard-coded version drifts
        // away from what the device reports elsewhere and becomes a tell.
        let osVersion = UIDevice.current.systemVersion.replacingOccurrences(of: ".", with: "_")
        let majorVersion = String(UIDevice.current.systemVersion.split(separator: ".").first ?? "17")
        webView.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS \(osVersion) like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/\(majorVersion).0 Mobile/15E148 Safari/604.1"
        // Never let the web area fall back to the black "under page" colour.
        // In dark mode WKWebView paints black whenever the page has not painted
        // yet or its WebContent process died, which is what looked like a black
        // screen when a game page was opening.
        webView.isOpaque = false
        webView.backgroundColor = .white
        webView.scrollView.backgroundColor = .white
        webView.underPageBackgroundColor = .white
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        context.coordinator.bindWebView(webView)
        var req = URLRequest(url: url)
        req.timeoutInterval = 20
        webView.load(req)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        if context.coordinator.lastReloadTrigger != reloadTrigger {
            context.coordinator.lastReloadTrigger = reloadTrigger
            var req = URLRequest(url: url)
            req.timeoutInterval = 20
            uiView.load(req)
        }
        if context.coordinator.lastMenuTrigger != menuTrigger {
            context.coordinator.lastMenuTrigger = menuTrigger
            let js = """
            (function(){
                if (!window.__qxGui) return;
                var st = window.__qxGui.state && window.__qxGui.state();
                if (st && st.visible) { window.__qxGui.close(); }
                else { window.__qxGui.open(); }
            })();
            """
            uiView.evaluateJavaScript(js, completionHandler: nil)
        }
        if context.coordinator.lastBackTrigger != backTrigger {
            context.coordinator.lastBackTrigger = backTrigger
            if uiView.canGoBack { uiView.goBack() }
        }
        if context.coordinator.lastStealth != stealth {
            context.coordinator.lastStealth = stealth
            let flag = stealth ? "true" : "false"
            let js = """
            (function(){
                if (window.__qx && window.__qx.setStealth) window.__qx.setStealth(\(flag));
                if (window.__qxGui && window.__qxGui.close && \(flag)) window.__qxGui.close();
            })();
            """
            uiView.evaluateJavaScript(js, completionHandler: nil)
        }
        if context.coordinator.lastFullOff != fullOff {
            context.coordinator.lastFullOff = fullOff
            let flag = fullOff ? "true" : "false"
            uiView.evaluateJavaScript("window.__qx && window.__qx.setFullOff && window.__qx.setFullOff(\(flag));", completionHandler: nil)
        }
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        // WKUserContentController holds the coordinator strongly, so deinit
        // never fires; the poll timer would otherwise outlive the view.
        coordinator.teardown()
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        @Binding var isLoading: Bool
        @Binding var progress: Double
        @Binding var errorText: String?
        @Binding var engineReady: Bool
        @Binding var hintState: HintState?
        @Binding var fromColor: String
        @Binding var toColor: String
        @Binding var arrowColor: String
        @Binding var evalRatio: Double
        @Binding var evalText: String
        @Binding var autoActive: Bool
        @Binding var debugStatus: String
        @Binding var showStealthDot: Bool
        var lastReloadTrigger = 0
        var lastMenuTrigger = 0
        var lastBackTrigger = 0
        var lastStealth = true
        var lastFullOff = false
        private let savedCfgKey = "ca_saved_cfg"
        private var lastConfigJSON: String?
        private var hasRestoredCurrentPage = false
        private weak var mainWebView: WKWebView?
        private var progressObs: NSKeyValueObservation?
        private var hintTimer: Timer?
        private var sideToMove: String = "w"
        private let engine = StockfishEngine()

        init(
            isLoading: Binding<Bool>,
            progress: Binding<Double>,
            errorText: Binding<String?>,
            engineReady: Binding<Bool>,
            hintState: Binding<HintState?>,
            fromColor: Binding<String>,
            toColor: Binding<String>,
            arrowColor: Binding<String>,
            evalRatio: Binding<Double>,
            evalText: Binding<String>,
            autoActive: Binding<Bool>,
            debugStatus: Binding<String>,
            showStealthDot: Binding<Bool>
        ) {
            _isLoading = isLoading
            _progress = progress
            _errorText = errorText
            _engineReady = engineReady
            _hintState = hintState
            _fromColor = fromColor
            _toColor = toColor
            _arrowColor = arrowColor
            _evalRatio = evalRatio
            _evalText = evalText
            _autoActive = autoActive
            _debugStatus = debugStatus
            _showStealthDot = showStealthDot
            super.init()
            self.lastConfigJSON = UserDefaults.standard.string(forKey: savedCfgKey)
            if let saved = self.lastConfigJSON,
               let data = saved.data(using: .utf8),
               let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                // Deferred: makeCoordinator() runs inside the SwiftUI update cycle,
                // and writing @State bindings there is a "modifying state during
                // view update" (the values can be reverted by the in-flight update).
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    if let fc = dict["fromColor"] as? String { self.fromColor = fc }
                    if let tc = dict["toColor"] as? String { self.toColor = tc }
                    if let ac = dict["arrowColor"] as? String { self.arrowColor = ac }
                    self.autoActive = (dict["auto"] as? Bool) ?? false
                    if let sd = dict["stealthDot"] as? Bool { self.showStealthDot = sd }
                }
            }

            engine.onReady = { [weak self] in
                DispatchQueue.main.async {
                    self?.engineReady = true
                }
            }
            engine.onLine = { [weak self] line in
                DispatchQueue.main.async {
                    self?.parseEval(line)
                    guard let wv = self?.mainWebView,
                          let data = try? JSONSerialization.data(withJSONObject: [line]),
                          let jsonArr = String(data: data, encoding: .utf8) else { return }
                    wv.evaluateJavaScript("window.__qx && window.__qx.onEngineLine(\(jsonArr)[0]);", completionHandler: nil)
                }
            }
        }

        private func parseEval(_ line: String) {
            guard line.hasPrefix("info "), line.contains(" score ") else { return }
            let parts = line.split(separator: " ")
            // MultiPV is set to 6, so every depth emits six scored lines.
            // Only the primary line is the real eval; taking the last one
            // shows the 6th-best score (sometimes the opposite sign).
            if let mp = parts.firstIndex(of: "multipv"), mp + 1 < parts.count, parts[mp + 1] != "1" { return }
            guard let idx = parts.firstIndex(of: "score"), idx + 2 < parts.count else { return }
            let kind = parts[idx + 1]
            guard let raw = Double(parts[idx + 2]) else { return }
            // UCI scores are from the side-to-move's point of view; the bar and
            // the badge are drawn for White. Flip when Black is to move.
            let val = sideToMove == "b" ? -raw : raw
            if kind == "cp" {
                evalRatio = 1.0 / (1.0 + exp(-val / 400.0))
                let pawns = val / 100.0
                evalText = pawns >= 0 ? String(format: "+%.1f", pawns) : String(format: "%.1f", pawns)
            } else if kind == "mate" {
                evalRatio = val > 0 ? 0.98 : 0.02
                let m = Int(val)
                evalText = m > 0 ? "M\(m)" : "-M\(abs(m))"
            }
        }

        func teardown() {
            hintTimer?.invalidate()
            hintTimer = nil
            progressObs = nil
            mainWebView?.configuration.userContentController.removeScriptMessageHandler(forName: "sfIn")
            mainWebView?.configuration.userContentController.removeScriptMessageHandler(forName: "caCfg")
            engine.shutdown()
        }

        deinit {
            hintTimer?.invalidate()
        }

        func bindWebView(_ webView: WKWebView) {
            self.mainWebView = webView
            engine.attach(to: webView)
            self.progressObs = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] wv, _ in
                DispatchQueue.main.async {
                    self?.progress = wv.estimatedProgress
                }
            }
            hintTimer?.invalidate()
            hintTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
                self?.pollHints()
            }
        }

        private func pollHints() {
            guard let wv = mainWebView else { return }
            let stealthFlag = lastStealth ? "true" : "false"
            let fullOffFlag = lastFullOff ? "true" : "false"
            let js = """
            (function(){
                if (window.__qx && window.__qx.setStealth && !!window.__qx.stealth !== \(stealthFlag)) {
                    window.__qx.setStealth(\(stealthFlag));
                }
                if (window.__qx && window.__qx.setFullOff && !!window.__qx.fullOff !== \(fullOffFlag)) {
                    window.__qx.setFullOff(\(fullOffFlag));
                }
                var guiCfg = (window.__qxGui && window.__qxGui.state) ? window.__qxGui.state().cfg : null;
                if (guiCfg && window.__qx && window.__qx.setConfig) {
                    var s = JSON.stringify(guiCfg);
                    if (s !== window.__qxLastGuiCfg) {
                        window.__qxLastGuiCfg = s;
                        window.__qx.setConfig(guiCfg);
                    }
                }
                var hint = (window.__qx && window.__qx.getHintState) ? window.__qx.getHintState() : null;
                var st = !window.__qx ? 'no __qx' : (!window.__qx.engineSend ? 'no eng' : (window.__qx.getGuiState ? window.__qx.getGuiState().status : 'ok'));
                return JSON.stringify({ guiCfg: guiCfg, hint: hint, st: st });
            })();
            """
            wv.evaluateJavaScript(js) { [weak self] result, _ in
                DispatchQueue.main.async {
                    guard let self,
                          let jsonStr = result as? String,
                          let data = jsonStr.data(using: .utf8),
                          let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                        return
                    }
                    if let st = root["st"] as? String {
                        self.debugStatus = st
                    }

                    if let guiCfg = root["guiCfg"] as? [String: Any] {
                        if !self.hasRestoredCurrentPage, let saved = self.lastConfigJSON {
                            self.hasRestoredCurrentPage = true
                            self.applySavedConfig(saved, to: wv)
                        } else {
                            if let fc = guiCfg["fromColor"] as? String { self.fromColor = fc }
                            if let tc = guiCfg["toColor"] as? String { self.toColor = tc }
                            if let ac = guiCfg["arrowColor"] as? String { self.arrowColor = ac }
                            self.autoActive = (guiCfg["auto"] as? Bool) ?? false
                            self.showStealthDot = false
                            if let cfgData = try? JSONSerialization.data(withJSONObject: guiCfg, options: [.sortedKeys]),
                               let cfgJson = String(data: cfgData, encoding: .utf8),
                               cfgJson != self.lastConfigJSON {
                                self.lastConfigJSON = cfgJson
                                UserDefaults.standard.set(cfgJson, forKey: self.savedCfgKey)
                            }
                        }
                    }

                    guard let dict = root["hint"] as? [String: Any],
                          let mode = dict["mode"] as? String,
                          let rawArrows = dict["arrows"] as? [[String: Any]],
                          let viewDict = dict["view"] as? [String: Any],
                          let vw = (viewDict["w"] as? NSNumber)?.doubleValue,
                          let vh = (viewDict["h"] as? NSNumber)?.doubleValue else {
                        self.hintState = nil
                        return
                    }
                    let ox = (viewDict["ox"] as? NSNumber)?.doubleValue ?? 0
                    let oy = (viewDict["oy"] as? NSNumber)?.doubleValue ?? 0
                    let multi = (dict["multi"] as? Bool) ?? false

                    let arrows: [HintArrow] = rawArrows.enumerated().compactMap { idx, item in
                        guard let f = item["from"] as? [String: Any],
                              let t = item["to"] as? [String: Any],
                              let fx = (f["x"] as? NSNumber)?.doubleValue,
                              let fy = (f["y"] as? NSNumber)?.doubleValue,
                              let fw = (f["w"] as? NSNumber)?.doubleValue ?? (f["s"] as? NSNumber)?.doubleValue,
                              let fh = (f["h"] as? NSNumber)?.doubleValue ?? (f["s"] as? NSNumber)?.doubleValue,
                              let tx = (t["x"] as? NSNumber)?.doubleValue,
                              let ty = (t["y"] as? NSNumber)?.doubleValue,
                              let tw = (t["w"] as? NSNumber)?.doubleValue ?? (t["s"] as? NSNumber)?.doubleValue,
                              let th = (t["h"] as? NSNumber)?.doubleValue ?? (t["s"] as? NSNumber)?.doubleValue else { return nil }
                        let label = (item["label"] as? String) ?? ""
                        let mv = (item["mv"] as? String) ?? ""
                        let main = (item["main"] as? Bool) ?? false
                        let fromLight = (item["fromLight"] as? Bool) ?? false
                        let toLight = (item["toLight"] as? Bool) ?? false
                        return HintArrow(
                            index: idx,
                            from: HintRect(x: fx, y: fy, w: fw, h: fh),
                            to: HintRect(x: tx, y: ty, w: tw, h: th),
                            mv: mv,
                            label: label,
                            main: main,
                            fromLight: fromLight,
                            toLight: toLight
                        )
                    }
                    let delaySec = (dict["delaySec"] as? NSNumber)?.intValue ?? 0
                    self.hintState = HintState(
                        mode: mode,
                        multi: multi,
                        arrows: arrows,
                        viewW: vw,
                        viewH: vh,
                        ox: ox,
                        oy: oy,
                        delaySec: delaySec
                    )
                }
            }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            if message.name == "caCfg", let json = message.body as? String {
                // The settings panel saves on every change; keep the last good
                // snapshot for the next launch.
                if let data = json.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: data),
                   JSONSerialization.isValidJSONObject(obj) {
                    UserDefaults.standard.set(json, forKey: self.savedCfgKey)
                }
                return
            }
            guard message.name == "sfIn", let cmd = message.body as? String else { return }
            // Track whose turn it is so UCI's side-to-move scores can be shown
            // from White's point of view.
            if cmd.hasPrefix("position fen ") {
                let fen = cmd.dropFirst("position fen ".count)
                let fields = fen.split(separator: " ")
                if fields.count > 1 {
                    sideToMove = fields[1] == "b" ? "b" : "w"
                }
            }
            engine.send(cmd)
        }


        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if let url = navigationAction.request.url, url.scheme == "ca" {
                if url.host == "cfg",
                   let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems {
                    let intKeys: Set<String> = ["accuracy", "rating", "autoMode", "queueTc", "hintDelay"]
                    let boolKeys: Set<String> = ["accuracyOn", "multi", "arrows", "auto", "timing", "focusPause", "weakMoves", "proctorGuard", "autoTakes", "autoQueue", "stealthDot"]
                    var dict: [String: Any] = [:]
                    for item in items {
                        let val = item.value ?? ""
                        if intKeys.contains(item.name), let n = Int(val) {
                            dict[item.name] = n
                        } else if boolKeys.contains(item.name) {
                            dict[item.name] = (val == "1" || val == "true")
                        } else {
                            dict[item.name] = val
                        }
                        if item.name == "fromColor" { DispatchQueue.main.async { self.fromColor = val } }
                        if item.name == "toColor" { DispatchQueue.main.async { self.toColor = val } }
                        if item.name == "arrowColor" { DispatchQueue.main.async { self.arrowColor = val } }
                    }
                    if let data = try? JSONSerialization.data(withJSONObject: dict, options: [.sortedKeys]),
                       let json = String(data: data, encoding: .utf8) {
                        self.lastConfigJSON = json
                        // Persist right here: this is the path the settings panel
                        // uses, and a restart has to bring it back even if the
                        // page never answers another poll.
                        UserDefaults.standard.set(json, forKey: self.savedCfgKey)
                        webView.evaluateJavaScript("window.__qx && window.__qx.setConfig(\(json));", completionHandler: nil)
                    }
                }
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        private func applySavedConfig(_ json: String, to webView: WKWebView) {
            let restoreJS = """
            (function(){
                function push() {
                    if (window.__qxRestored) return true;
                    // The page scripts land at document end; if this runs first
                    // there is nothing to talk to yet, so wait instead of
                    // burning the one-shot flag.
                    if (!window.__qxGui && !window.__qx) return false;
                    window.__qxRestored = true;
                    var c = \(json);
                    window.__qxLastGuiCfg = JSON.stringify(c);
                    if (window.__qxGui && window.__qxGui.apply) window.__qxGui.apply(c);
                    if (window.__qx && window.__qx.setConfig) window.__qx.setConfig(c);
                    return true;
                }
                if (push()) return;
                var tries = 0;
                var t = setInterval(function () {
                    if (push() || ++tries > 20) clearInterval(t);
                }, 250);
            })();
            """
            webView.evaluateJavaScript(restoreJS, completionHandler: nil)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.isLoading = true
                self.errorText = nil
                self.hasRestoredCurrentPage = false
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.isLoading = false
            }
            if let json = lastConfigJSON {
                hasRestoredCurrentPage = true
                applySavedConfig(json, to: webView)
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            DispatchQueue.main.async {
                self.isLoading = false
                self.errorText = error.localizedDescription
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            DispatchQueue.main.async {
                self.isLoading = false
                self.errorText = error.localizedDescription
            }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            DispatchQueue.main.async {
                webView.reload()
            }
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if navigationAction.targetFrame == nil {
                webView.load(navigationAction.request)
            }
            return nil
        }
    }
}
