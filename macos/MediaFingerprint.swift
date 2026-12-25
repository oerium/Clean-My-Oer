import Foundation
import ImageIO
import CoreGraphics
import AVFoundation

struct PhotoFingerprint: Codable {
    let path: String
    let ok: Bool
    let width: Int?
    let height: Int?
    let dhash: String?
    let error: String?
}

struct VideoFingerprint: Codable {
    let path: String
    let ok: Bool
    let durationSec: Double?
    let width: Int?
    let height: Int?
    let codec: String?
    let fps: Double?
    let frameHashes: [String]
    let error: String?
}

func computeDHash(from cgImage: CGImage) -> String? {
    let width = 9
    let height = 8
    var pixels = [UInt8](repeating: 0, count: width * height)
    let colorSpace = CGColorSpaceCreateDeviceGray()
    guard let ctx = CGContext(
        data: &pixels,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else { return nil }
    ctx.interpolationQuality = .medium
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))

    var hash: UInt64 = 0
    var bit: UInt64 = 0
    for y in 0..<height {
        for x in 0..<(width - 1) {
            let left = pixels[y * width + x]
            let right = pixels[y * width + x + 1]
            if left > right {
                hash |= (UInt64(1) << bit)
            }
            bit += 1
        }
    }
    return String(format: "%016llx", hash)
}

func fingerprintPhoto(at path: String) -> PhotoFingerprint {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        return PhotoFingerprint(path: path, ok: false, width: nil, height: nil, dhash: nil, error: "Görüntü okunamadı")
    }
    let hash = computeDHash(from: img)
    return PhotoFingerprint(path: path, ok: hash != nil, width: img.width, height: img.height, dhash: hash, error: hash == nil ? "dHash hesaplanamadı" : nil)
}

func fourCCString(_ code: FourCharCode) -> String {
    let bytes: [UInt8] = [
        UInt8((code >> 24) & 0xff),
        UInt8((code >> 16) & 0xff),
        UInt8((code >> 8) & 0xff),
        UInt8(code & 0xff)
    ]
    return String(bytes: bytes, encoding: .ascii)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
}

func fingerprintVideo(at path: String) -> VideoFingerprint {
    let url = URL(fileURLWithPath: path)
    let asset = AVURLAsset(url: url)
    let duration = CMTimeGetSeconds(asset.duration)
    guard duration.isFinite && duration > 0 else {
        return fingerprintMjpegFrames(at: path)
    }

    var width: Int? = nil
    var height: Int? = nil
    var fps: Double? = nil
    var codec: String? = nil

    if let track = asset.tracks(withMediaType: .video).first {
        let natural = track.naturalSize.applying(track.preferredTransform)
        width = Int(abs(natural.width).rounded())
        height = Int(abs(natural.height).rounded())
        if track.nominalFrameRate > 0 {
            fps = Double(round(track.nominalFrameRate * 100) / 100)
        }
        if let desc = track.formatDescriptions.first {
            let sub = CMFormatDescriptionGetMediaSubType(desc as! CMFormatDescription)
            let c = fourCCString(sub)
            if !c.isEmpty { codec = c }
        }
    }

    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.requestedTimeToleranceBefore = CMTime(seconds: 0.25, preferredTimescale: 600)
    generator.requestedTimeToleranceAfter = CMTime(seconds: 0.25, preferredTimescale: 600)
    generator.maximumSize = CGSize(width: 160, height: 160)

    let fractions: [Double] = [0.2, 0.5, 0.8]
    var hashes: [String] = []
    for frac in fractions {
        let t = CMTime(seconds: max(0.0, duration * frac), preferredTimescale: 600)
        if let cgImg = try? generator.copyCGImage(at: t, actualTime: nil),
           let h = computeDHash(from: cgImg) {
            hashes.append(h)
        }
    }

    if !hashes.isEmpty {
        return VideoFingerprint(
            path: path,
            ok: true,
            durationSec: (duration * 10).rounded() / 10,
            width: width,
            height: height,
            codec: codec,
            fps: fps,
            frameHashes: hashes,
            error: nil
        )
    }

    // Yedek: AVFoundation sandbox/codec kısıtında ise gömülü MJPEG karelerini ImageIO ile doğrudan çözüp dHash hesapla
    return fingerprintMjpegFrames(at: path)
}

func fingerprintMjpegFrames(at path: String) -> VideoFingerprint {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)) else {
        return VideoFingerprint(path: path, ok: false, durationSec: nil, width: nil, height: nil, codec: nil, fps: nil, frameHashes: [], error: "Dosya okunamadı")
    }
    let bytes = [UInt8](data)
    var frames: [Data] = []
    var i = 0
    while i + 3 < bytes.count {
        if bytes[i] == 0xFF && bytes[i + 1] == 0xD8 {
            var j = i + 2
            while j + 1 < bytes.count {
                if bytes[j] == 0xFF && bytes[j + 1] == 0xD9 {
                    frames.append(Data(bytes[i...(j + 1)]))
                    i = j + 2
                    break
                }
                j += 1
            }
            if j + 1 >= bytes.count { break }
        } else {
            i += 1
        }
    }
    guard !frames.isEmpty else {
        return VideoFingerprint(path: path, ok: false, durationSec: nil, width: nil, height: nil, codec: nil, fps: nil, frameHashes: [], error: "Video kareleri okunamadı")
    }
    let last = frames.count - 1
    let idx0 = min(last, frames.count / 5)
    let idx1 = min(last, frames.count / 2)
    let idx2 = min(last, (frames.count * 4) / 5)
    let indices: [Int] = [idx0, idx1, idx2]
    var hashes: [String] = []
    var width: Int? = nil
    var height: Int? = nil
    for idx in indices {
        if let src = CGImageSourceCreateWithData(frames[idx] as CFData, nil),
           let cgImg = CGImageSourceCreateImageAtIndex(src, 0, nil),
           let h = computeDHash(from: cgImg) {
            if width == nil { width = cgImg.width; height = cgImg.height }
            hashes.append(h)
        }
    }
    let fps = 10.0
    let dur = (Double(frames.count) / fps * 10).rounded() / 10
    return VideoFingerprint(
        path: path,
        ok: !hashes.isEmpty,
        durationSec: dur,
        width: width,
        height: height,
        codec: "mjpg",
        fps: fps,
        frameHashes: hashes,
        error: hashes.isEmpty ? "MJPEG kareleri çözülemedi" : nil
    )
}

// Sentetik test için saf ImageIO MJPEG-AVI üretici (sandbox & XPC bağımsız): --gen-test-video <outPath> <pattern: bars|gradient|checker> <quality_pct>
func makePatternJpeg(width: Int, height: Int, pattern: String, quality: Double) -> Data? {
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    for y in 0..<height {
        for x in 0..<width {
            var r: UInt8 = 0, g: UInt8 = 0, b: UInt8 = 0
            if pattern == "bars" {
                let band = (x * 4) / width
                let v: UInt8 = band == 0 ? 240 : (band == 1 ? 160 : (band == 2 ? 70 : 15))
                r = v; g = v; b = v
            } else if pattern == "gradient" {
                let v = UInt8((y * 255) / max(1, height - 1))
                r = v; g = UInt8(255 - Int(v)); b = 120
            } else {
                let cx = (x / 20) % 2
                let cy = (y / 20) % 2
                let v: UInt8 = (cx ^ cy) == 0 ? 235 : 20
                r = v; g = v; b = v
            }
            let off = (y * width + x) * 4
            pixels[off] = r; pixels[off + 1] = g; pixels[off + 2] = b; pixels[off + 3] = 255
        }
    }
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let cgImg = ctx.makeImage() else { return nil }
    let out = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(out as CFMutableData, "public.jpeg" as CFString, 1, nil) else { return nil }
    let opts = [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary
    CGImageDestinationAddImage(dest, cgImg, opts)
    guard CGImageDestinationFinalize(dest) else { return nil }
    return out as Data
}

func appendUInt32LE(_ data: inout Data, _ val: UInt32) {
    var le = val.littleEndian
    data.append(Data(bytes: &le, count: 4))
}

func generateTestVideo(outPath: String, pattern: String, qualityPct: Int) -> Bool {
    let width = 160
    let height = 120
    let frameCount = 20 // 2.0s @ 10fps
    let quality = max(0.15, min(1.0, Double(qualityPct) / 100.0))
    guard let frame = makePatternJpeg(width: width, height: height, pattern: pattern, quality: quality) else { return false }

    var movi = Data("movi".utf8)
    for _ in 0..<frameCount {
        movi.append(Data("00dc".utf8))
        appendUInt32LE(&movi, UInt32(frame.count))
        movi.append(frame)
        if frame.count % 2 == 1 { movi.append(0) }
    }
    var listMovi = Data("LIST".utf8)
    appendUInt32LE(&listMovi, UInt32(movi.count))
    listMovi.append(movi)

    var riff = Data("RIFF".utf8)
    appendUInt32LE(&riff, UInt32(4 + listMovi.count))
    riff.append(Data("AVI ".utf8))
    riff.append(listMovi)

    do {
        try riff.write(to: URL(fileURLWithPath: outPath))
        return true
    } catch {
        return false
    }
}

let args = CommandLine.arguments
if args.count >= 2 && args[1] == "--photo" {
    let results = args.dropFirst(2).map { fingerprintPhoto(at: $0) }
    if let data = try? JSONEncoder().encode(results), let json = String(data: data, encoding: .utf8) {
        print(json)
    }
} else if args.count >= 2 && args[1] == "--video" {
    let results = args.dropFirst(2).map { fingerprintVideo(at: $0) }
    if let data = try? JSONEncoder().encode(results), let json = String(data: data, encoding: .utf8) {
        print(json)
    }
} else if args.count >= 5 && args[1] == "--gen-test-video" {
    let ok = generateTestVideo(outPath: args[2], pattern: args[3], qualityPct: Int(args[4]) ?? 85)
    exit(ok ? 0 : 1)
} else {
    fputs("Usage: MediaFingerprint --photo <files...> | --video <files...>\n", stderr)
    exit(2)
}
