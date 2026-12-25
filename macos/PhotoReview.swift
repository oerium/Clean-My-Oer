import Cocoa
import ImageIO
import CryptoKit

struct Preview: Encodable {
    let name: String
    let bytes: Int
    let image: String
}
struct Frame {
    let file: URL
    let size: Int
    let ratio: Double
    let pixels: [UInt8]
    let digest: Data
    let dimensions: String
}
func thumbnail(_ url: URL, _ limit: Int) -> CGImage? {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(src, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: limit
    ] as CFDictionary)
}
func frame(_ url: URL) -> Frame? {
    guard let v = try? url.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey,.isUbiquitousItemKey]),
          v.isRegularFile == true, v.isSymbolicLink != true, v.isUbiquitousItem != true,
          let size = v.fileSize, size > 0, size <= 32000000,
          let src = CGImageSourceCreateWithURL(url as CFURL,nil),
          let info = CGImageSourceCopyPropertiesAtIndex(src,0,nil) as? [CFString:Any],
          let w = info[kCGImagePropertyPixelWidth] as? Int, let h = info[kCGImagePropertyPixelHeight] as? Int,
          w > 0, h > 0, w <= 50000000 / h, let img = thumbnail(url,128),
          let ctx = CGContext(data:nil,width:16,height:16,bitsPerComponent:8,bytesPerRow:64,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue),
          let data = try? Data(contentsOf:url,options:.mappedIfSafe) else {return nil}
    ctx.interpolationQuality = .high
    ctx.draw(img,in:CGRect(x:0,y:0,width:16,height:16))
    guard let ptr = ctx.data else {return nil}
    let pixels = Array(UnsafeBufferPointer(start:ptr.assumingMemoryBound(to:UInt8.self),count:1024))
    return Frame(file:url,size:size,ratio:Double(img.width)/Double(img.height),pixels:pixels,digest:Data(SHA256.hash(data:data)),dimensions:"\(w) × \(h)")
}
func preview(_ f:Frame) -> Preview? {
    guard let img=thumbnail(f.file,440), let jpeg=NSBitmapImageRep(cgImage:img).representation(using:.jpeg,properties:[.compressionFactor:0.7]) else {return nil}
    return Preview(name:f.file.path+" · "+f.dimensions,bytes:f.size,image:jpeg.base64EncodedString())
}
let paths = try FileManager.default.contentsOfDirectory(at:URL(fileURLWithPath:CommandLine.arguments[1]),includingPropertiesForKeys:nil,options:.skipsHiddenFiles)
let candidates = paths.filter { ["png","jpg","jpeg"].contains($0.pathExtension.lowercased()) }.sorted {$0.path < $1.path}.prefix(120)
var seen = Set<Data>()
var rows = [[Preview]]()
var frames = [Frame]()
for file in candidates {
    guard let f = autoreleasepool(invoking:{frame(file)}), seen.insert(f.digest).inserted else { continue }
    if let other = frames.first(where: { other in
        guard abs(f.ratio/other.ratio-1) < 0.05 else {return false}
        var delta=0
        for i in f.pixels.indices {delta += abs(Int(f.pixels[i])-Int(other.pixels[i]))}
        return delta < 768 * 12
    }), let a=preview(other),let b=preview(f) {
        rows.append([a,b])
        if rows.count == 12 {break}
    }
    frames.append(f)
}
FileHandle.standardOutput.write(try JSONEncoder().encode(rows))
