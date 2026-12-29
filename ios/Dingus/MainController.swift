import UIKit
import WebKit

/// Two web views. `ui` is the editor and holds the bridge to files and sharing; it loads only bundled files.
/// `engine` runs YouTube's scripts and holds nothing but Broker, so those scripts cannot reach anything on the phone.
/// The app store edition is built without the YOUTUBE flag, so it has only `ui` and opens files.
final class MainController: UIViewController, WKScriptMessageHandler, WKURLSchemeHandler, WKNavigationDelegate, UIDocumentPickerDelegate {
    private var ui: WKWebView!
    private let web = Bundle.main.bundleURL.appendingPathComponent("dist")
    private let media = FileManager.default.temporaryDirectory.appendingPathComponent("media")
    private let shared = FileManager.default.temporaryDirectory.appendingPathComponent("shared")
    private var pcm = Data()
    private var saving: [String: Any] = [:]
    private var uiReady = false
    private var queuedEvent: String?
    private var copyId: Int?

    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .light // Dingus is always pink
        view.backgroundColor = UIColor(red: 1, green: 0.702, blue: 0.839, alpha: 1)
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(self, forURLScheme: "dingus")
        c.mediaTypesRequiringUserActionForPlayback = []
        c.allowsInlineMediaPlayback = true
        c.userContentController.add(self, name: "dingus")
        ui = WKWebView(frame: view.bounds, configuration: c)
        ui.navigationDelegate = self
        ui.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        ui.isOpaque = false
        ui.backgroundColor = .clear
        ui.scrollView.contentInsetAdjustmentBehavior = .never
        ui.scrollView.isScrollEnabled = false
        view.addSubview(ui)
        ui.load(URLRequest(url: URL(string: "dingus://app/index.html")!))
    }

    /* ---------- bundled files ---------- */

    func webView(_ w: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let path = url.path
        let saved = path == "/media/saved" ? URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "uri" }?.value.flatMap { try? Tones.url($0) } : nil
        let file = saved ?? (path == "/media/current" ? media : path == "/media/shared" ? shared : web.appendingPathComponent("ui" + path))
        guard !path.contains(".."), let data = try? Data(contentsOf: file) else { task.didFailWithError(URLError(.fileDoesNotExist)); return }
        let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "woff2": "font/woff2"]
        let head = ["Content-Type": types[file.pathExtension] ?? "audio/mp4", "Content-Length": "\(data.count)", "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: head)!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ w: WKWebView, stop task: WKURLSchemeTask) {}

    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        let u = a.request.url
        #if YOUTUBE
        if w !== ui { done(a.navigationType == .other && (u?.host == "www.youtube.com" || u?.scheme == "about") ? .allow : .cancel); return }
        #endif
        done(u?.scheme == "dingus" ? .allow : .cancel)
    }

    /// iOS took a page's memory back: start the editor again, or report the download as failed, rather than show a blank screen.
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
        #if YOUTUBE
        if w === engine {
            w.removeFromSuperview()
            engine = nil
            engineReady = false
            event("yt-error", ["message": "The phone ran out of memory for that one.", "refused": true])
            return
        }
        #endif
        uiReady = false
        w.load(URLRequest(url: URL(string: "dingus://app/index.html")!))
    }

    /* ---------- messages ---------- */

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let b = m.body as? [String: Any] else { return }
        #if YOUTUBE
        if m.name == "engine" { fromEngine(b); return }
        #endif
        guard let id = b["id"] as? Int, let method = b["method"] as? String,
              let a = try? JSONSerialization.jsonObject(with: Data((b["json"] as? String ?? "{}").utf8)) as? [String: Any] else { return }
        do { try handle(id, method, a) } catch { fail(id, error.localizedDescription) }
    }

    private func js(_ w: WKWebView?, _ code: String) { w?.evaluateJavaScript(code) }
    private func json(_ v: Any) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: v, options: .fragmentsAllowed) else { return "null" }
        return String(decoding: d, as: UTF8.self)
    }
    private func reply(_ id: Int, _ v: Any? = nil) { js(ui, "dingusBridge.reply(\(id),\(v.map(json) ?? "null"))") }
    private func fail(_ id: Int, _ why: String) { js(ui, "dingusBridge.reply(\(id),null,\(json(why)))") }
    private func event(_ type: String, _ data: [String: Any]) { js(ui, "dingusBridge.event(\(json(type)),\(json(data)))") }

    private func handle(_ id: Int, _ method: String, _ a: [String: Any]) throws {
        switch method {
        case "info": reply(id, ["platform": "ios", "maxSeconds": 29.5]) // iOS refuses ringtones of 30 seconds or more
        case "tones": reply(id, Tones.all())
        case "ready":
            uiReady = true
            if let q = queuedEvent { js(ui, q); queuedEvent = nil }
            reply(id)
        case "delete": try FileManager.default.removeItem(at: Tones.url(a["uri"] as? String ?? "")); reply(id)
        case "saveBegin": saving = a; pcm = Data(); reply(id)
        case "saveChunk": pcm.append(Data(base64Encoded: a["b64"] as? String ?? "") ?? Data()); reply(id)
        case "saveEnd":
            let (data, s) = (pcm, saving)
            pcm = Data()
            Task.detached {
                do {
                    let t = try Tones.save(pcm: data, name: s["name"] as? String ?? "Tone", kind: s["kind"] as? String ?? "ringtone",
                                           rate: (s["rate"] as? NSNumber)?.doubleValue ?? 44100, channels: (s["channels"] as? NSNumber)?.intValue ?? 2)
                    await MainActor.run { self.reply(id, t) }
                } catch { let why = error.localizedDescription; await MainActor.run { self.fail(id, why) } }
            }
        case "paste": reply(id, ["text": UIPasteboard.general.string ?? ""])
        case "copyText": UIPasteboard.general.string = a["text"] as? String; reply(id)
        case "share":
            let s = UIActivityViewController(activityItems: [try Tones.url(a["uri"] as? String ?? "")], applicationActivities: nil)
            s.popoverPresentationController?.sourceView = view
            s.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 40, width: 1, height: 1)
            present(s, animated: true)
            reply(id)
        case "copy":
            let p = UIDocumentPickerViewController(forExporting: [try Tones.url(a["uri"] as? String ?? "")], asCopy: true)
            p.delegate = self
            copyId = id
            present(p, animated: true)
        #if YOUTUBE
        case "video":
            let v = a["video"] as? String ?? ""
            guard v.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil, let u = URL(string: "https://www.youtube.com/watch?v=\(v)") else { throw AppError("That is not a YouTube video.") }
            UIApplication.shared.open(u)
            reply(id)
        case "youtube": youtube("void dingusEngine.fetch(\(json(a["url"] as? String ?? "")),\((a["job"] as? NSNumber)?.intValue ?? 0))"); reply(id)
        case "youtubeCancel": queuedStart = nil; if engineReady { js(engine, "dingusEngine.cancel()") }; reply(id)
        #else
        case "privacy": UIApplication.shared.open(URL(string: "https://dingus.doyled-it.com/store-privacy")!); reply(id)
        #endif
        default: throw AppError("iPhone does not allow apps to do that.")
        }
    }

    func documentPicker(_ c: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { if let id = copyId { reply(id, ["message": "Copied."]) }; copyId = nil }
    func documentPickerWasCancelled(_ c: UIDocumentPickerViewController) { if let id = copyId { reply(id) }; copyId = nil }

    #if YOUTUBE
    /* ---------- YouTube engine ---------- */

    // bgutils-js USER_AGENT: page, scripts and requests must agree on it.
    private static let agent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36(KHTML, like Gecko)"
    private static let engineCSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob: https://www.youtube.com/generate_204; worker-src blob:"
    private var engine: WKWebView?
    private let broker = Broker()
    private var mediaOut: FileHandle?
    private var engineReady = false
    private var queuedStart: String?

    private func youtube(_ start: String) {
        if let e = engine, !engineReady { e.removeFromSuperview(); engine = nil } // it never came up last time: start clean
        if engine == nil, let code = try? String(contentsOf: web.appendingPathComponent("engine/engine.js"), encoding: .utf8) {
            let c = WKWebViewConfiguration()
            c.websiteDataStore = .default()
            c.userContentController.add(self, name: "engine")
            c.userContentController.addUserScript(WKUserScript(source: code, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
            let w = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: c)
            w.customUserAgent = Self.agent
            w.navigationDelegate = self
            view.insertSubview(w, at: 0) // attached, so its timers are not throttled
            w.loadHTMLString("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"\(Self.engineCSP)\"></head><body></body></html>", baseURL: URL(string: "https://www.youtube.com/"))
            engine = w
        }
        if engineReady { js(engine, start) } else { queuedStart = start }
    }

    private func fromEngine(_ b: [String: Any]) {
        switch b["type"] as? String {
        case "http":
            guard let id = b["id"] as? Int, let q = b["json"] as? String else { return }
            Task { @MainActor in
                let r = await broker.run(q)
                js(engine, "dingusEngine.reply(\(id),\(json(r)))")
            }
        case "chunk": if let d = Data(base64Encoded: b["b64"] as? String ?? "") { try? mediaOut?.write(contentsOf: d) }
        case "event":
            guard let e = try? JSONSerialization.jsonObject(with: Data((b["json"] as? String ?? "").utf8)) as? [String: Any], let type = e["type"] as? String else { return }
            if type == "ready" {
                engineReady = true
                if let q = queuedStart { queuedStart = nil; youtube(q) }
                return
            }
            if type == "begin" || type == "done" { try? mediaOut?.close(); mediaOut = nil }
            if type == "begin" {
                FileManager.default.createFile(atPath: media.path, contents: nil)
                mediaOut = try? FileHandle(forWritingTo: media)
                return
            }
            event("yt-" + type, e)
        default: break
        }
    }
    #endif

    /* ---------- files opened from elsewhere ---------- */

    func open(shared url: URL) {
        guard url.isFileURL else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        try? FileManager.default.removeItem(at: shared)
        guard (try? FileManager.default.copyItem(at: url, to: shared)) != nil else { return }
        let code = "dingusBridge.event('shared-file',\(json(["name": url.lastPathComponent])))"
        if uiReady { js(ui, code) } else { queuedEvent = code }
    }
}
