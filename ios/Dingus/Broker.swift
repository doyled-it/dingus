#if YOUTUBE
import Foundation

/// The only network access in the app: HTTPS requests to YouTube's own hosts, no cookies kept.
final class Broker: NSObject, URLSessionTaskDelegate {
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.timeoutIntervalForRequest = 30
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()

    static func allowed(_ u: URL?) -> Bool {
        guard let u, u.scheme == "https", u.port == nil || u.port == 443, u.user == nil, let h = u.host?.lowercased() else { return false }
        return ["www.google.com", "jnn-pa.googleapis.com", "youtubei.googleapis.com", "i.ytimg.com", "youtube.com"].contains(h)
            || h.hasSuffix(".youtube.com") || h.hasSuffix(".googlevideo.com")
    }

    func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse,
                    newRequest q: URLRequest, completionHandler done: @escaping (URLRequest?) -> Void) {
        done(Broker.allowed(q.url) ? q : nil)
    }

    /// iOS cuts the network of an app that is out of sight; a lost connection is worth another try or two.
    private func load(_ r: URLRequest) async throws -> (Data, URLResponse) {
        for wait in [1, 2, 4] as [UInt64] {
            do { return try await session.data(for: r) } catch let e as URLError
                where [.notConnectedToInternet, .cannotFindHost, .networkConnectionLost, .dnsLookupFailed, .timedOut].contains(e.code) {
                try await Task.sleep(nanoseconds: wait * 1_000_000_000)
            }
        }
        return try await session.data(for: r)
    }

    func run(_ json: String) async -> [String: Any] {
        guard let q = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              let url = URL(string: q["url"] as? String ?? ""), Broker.allowed(url) else { return ["error": "Blocked address"] }
        var r = URLRequest(url: url)
        r.httpMethod = q["method"] as? String
        for (k, v) in q["headers"] as? [String: String] ?? [:]
        where !["host", "accept-encoding", "content-length", "cookie"].contains(k.lowercased()) { r.setValue(v, forHTTPHeaderField: k) }
        if let b = q["body"] as? String { r.httpBody = Data(base64Encoded: b) }
        do {
            let (data, res) = try await load(r)
            guard let http = res as? HTTPURLResponse else { return ["error": "No HTTP answer"] }
            var heads: [String: String] = [:]
            for (k, v) in http.allHeaderFields {
                let key = "\(k)".lowercased()
                if !["content-encoding", "content-length", "set-cookie"].contains(key) { heads[key] = "\(v)" }
            }
            return ["status": http.statusCode, "url": http.url?.absoluteString ?? url.absoluteString, "headers": heads, "body": data.base64EncodedString()]
        } catch {
            return ["error": error.localizedDescription]
        }
    }
}
#endif
