// OER Temizlik Robotu v3 — Saf Swift Retina Squircle İkon Üreticisi (.icns + .ico + .png)
// Dış araç veya iconutil gerektirmeden doğrudan Apple .icns (ic07..ic10) ve Windows .ico üretir.

import Cocoa

let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."

func renderIcon(size: Int) -> NSBitmapImageRep? {
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: size,
        pixelsHigh: size,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else { return nil }

    NSGraphicsContext.saveGraphicsState()
    guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
    NSGraphicsContext.current = ctx
    let cg = ctx.cgContext
    let s = CGFloat(size)

    let inset = s * 0.08
    let rect = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let radius = rect.width * 0.225
    let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

    cg.saveGState()
    cg.addPath(path)
    cg.clip()

    let colors = [
        NSColor(red: 0.055, green: 0.102, blue: 0.145, alpha: 1.0).cgColor,
        NSColor(red: 0.039, green: 0.220, blue: 0.215, alpha: 1.0).cgColor,
        NSColor(red: 0.063, green: 0.725, blue: 0.506, alpha: 1.0).cgColor,
    ] as CFArray
    if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0.0, 0.58, 1.0]) {
        cg.drawLinearGradient(
            grad,
            start: CGPoint(x: rect.minX, y: rect.maxY),
            end: CGPoint(x: rect.maxX, y: rect.minY),
            options: []
        )
    }

    let center = CGPoint(x: s * 0.5, y: s * 0.5)
    let outerR = s * 0.27
    cg.setStrokeColor(NSColor(white: 1.0, alpha: 0.92).cgColor)
    cg.setLineWidth(s * 0.048)
    cg.setLineCap(.round)
    cg.addArc(center: center, radius: outerR, startAngle: 0.45, endAngle: .pi * 1.85, clockwise: false)
    cg.strokePath()

    let starR = s * 0.135
    let innerR = s * 0.042
    let star = CGMutablePath()
    for i in 0..<8 {
        let angle = CGFloat(i) * (.pi / 4.0)
        let r = (i % 2 == 0) ? starR : innerR
        let pt = CGPoint(x: center.x + cos(angle) * r, y: center.y + sin(angle) * r)
        if i == 0 { star.move(to: pt) } else { star.addLine(to: pt) }
    }
    star.closeSubpath()
    cg.setFillColor(NSColor.white.cgColor)
    cg.addPath(star)
    cg.fillPath()

    cg.restoreGState()
    cg.addPath(path)
    cg.setStrokeColor(NSColor(white: 1.0, alpha: 0.22).cgColor)
    cg.setLineWidth(max(1.0, s * 0.012))
    cg.strokePath()

    NSGraphicsContext.restoreGraphicsState()
    return rep
}

let icnsChunks: [(String, Int)] = [
    ("ic07", 128),
    ("ic08", 256),
    ("ic09", 512),
    ("ic10", 1024),
]
var icnsBody = Data()
for (tag, sz) in icnsChunks {
    if let rep = renderIcon(size: sz), let pngData = rep.representation(using: .png, properties: [:]) {
        if sz == 1024 {
            try? pngData.write(to: URL(fileURLWithPath: "\(outDir)/icon_1024.png"))
        }
        icnsBody.append(contentsOf: tag.utf8)
        let chunkLen = UInt32(8 + pngData.count).bigEndian
        icnsBody.append(contentsOf: withUnsafeBytes(of: chunkLen, Array.init))
        icnsBody.append(pngData)
    }
}
var icnsData = Data("icns".utf8)
let totalLen = UInt32(8 + icnsBody.count).bigEndian
icnsData.append(contentsOf: withUnsafeBytes(of: totalLen, Array.init))
icnsData.append(icnsBody)
try? icnsData.write(to: URL(fileURLWithPath: "\(outDir)/AppIcon.icns"))

if let rep256 = renderIcon(size: 256), let pngData = rep256.representation(using: .png, properties: [:]) {
    var ico = Data()
    ico.append(contentsOf: [0, 0, 1, 0, 1, 0])
    let len = UInt32(pngData.count)
    let offset = UInt32(22)
    ico.append(contentsOf: [0, 0, 0, 0, 1, 0, 32, 0])
    ico.append(contentsOf: withUnsafeBytes(of: len.littleEndian, Array.init))
    ico.append(contentsOf: withUnsafeBytes(of: offset.littleEndian, Array.init))
    ico.append(pngData)
    try? ico.write(to: URL(fileURLWithPath: "\(outDir)/AppIcon.ico"))
}

print("OK: Saf Swift AppIcon.icns, AppIcon.ico ve icon_1024.png oluşturuldu -> \(outDir)")
