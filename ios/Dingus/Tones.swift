import AVFoundation

struct AppError: LocalizedError {
    let text: String
    init(_ t: String) { text = t }
    var errorDescription: String? { text }
}

/// Saved tones live in the app's folder, which Files shows under On My iPhone > Dingus.
enum Tones {
    private static let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    private static func folder(_ kind: String) -> String { kind == "notification" ? "Notifications" : "Ringtones" }

    static func save(pcm: Data, name: String, kind: String, rate: Double, channels: Int) throws -> [String: Any] {
        let dir = docs.appendingPathComponent(folder(kind))
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var url = dir.appendingPathComponent(name + ".m4a")
        var n = 2
        while FileManager.default.fileExists(atPath: url.path) { url = dir.appendingPathComponent("\(name) \(n).m4a"); n += 1 }
        do { try encode(pcm, to: url, rate: rate, channels: channels) } catch {
            try? FileManager.default.removeItem(at: url)
            throw error
        }
        return describe(url, kind)
    }

    private static func encode(_ pcm: Data, to url: URL, rate: Double, channels: Int) throws {
        let frames = pcm.count / (2 * channels)
        let file = try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: channels,
            AVEncoderBitRateKey: channels == 1 ? 128_000 : 192_000
        ])
        guard frames > 0, let buf = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(frames)),
              let out = buf.floatChannelData else { throw AppError("The phone could not prepare the audio.") }
        buf.frameLength = AVAudioFrameCount(frames)
        pcm.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            let s = raw.bindMemory(to: Int16.self)
            for c in 0..<channels { for i in 0..<frames { out[c][i] = Float(Int16(littleEndian: s[i * channels + c])) / 32768 } }
        }
        try file.write(from: buf)
    } // the file closes here

    static func all() -> [[String: Any]] {
        ["ringtone", "notification"].flatMap { kind -> [(Date, [String: Any])] in
            let urls = (try? FileManager.default.contentsOfDirectory(at: docs.appendingPathComponent(folder(kind)), includingPropertiesForKeys: [.creationDateKey])) ?? []
            return urls.filter { $0.pathExtension == "m4a" }.map {
                ((try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast, describe($0, kind))
            }
        }.sorted { $0.0 > $1.0 }.map { $0.1 }
    }

    private static func describe(_ u: URL, _ kind: String) -> [String: Any] {
        // Relative, because iOS moves the app's folder between updates.
        ["uri": "\(folder(kind))/\(u.lastPathComponent)", "name": u.deletingPathExtension().lastPathComponent, "kind": kind,
         "folder": "On My iPhone/Dingus/\(folder(kind))"]
    }

    static func url(_ relative: String) throws -> URL {
        let u = docs.appendingPathComponent(relative).standardizedFileURL
        guard u.path.hasPrefix(docs.standardizedFileURL.path + "/"), FileManager.default.fileExists(atPath: u.path) else { throw AppError("That tone is no longer in Files.") }
        return u
    }
}
