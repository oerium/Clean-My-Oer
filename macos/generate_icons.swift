// OER Temizlik Robotu v3 — Saf Swift Retina Squircle İkon Üreticisi (.icns + .ico + .png)
// Özgün temizlik süpürgesi + parıltı yıldızları tasarımı (harf yok, dış araç/iconutil gerektirmez).

import Cocoa

let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."

func drawSparkle(cg: CGContext, cx: CGFloat, cy: CGFloat, rOut: CGFloat, rIn: CGFloat, color: NSColor) {
    let p = CGMutablePath()
    for i in 0..<8 {
        let a = CGFloat(i) * (.pi / 4.0) - (.pi / 2.0)
        let r = (i % 2 == 0) ? rOut : rIn
        let pt = CGPoint(x: cx + cos(a) * r, y: cy + sin(a) * r)
        if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
    }
    p.closeSubpath()
    cg.setFillColor(color.cgColor)
    cg.addPath(p)
    cg.fillPath()
}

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
    let squircle = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

    cg.saveGState()
    cg.addPath(squircle)
    cg.clip()

    // Zengin derin okyanus -> zümrüt -> turkuaz arka plan gradyanı
    let bgColors = [
        NSColor(red: 0.039, green: 0.090, blue: 0.145, alpha: 1.0).cgColor,
        NSColor(red: 0.031, green: 0.275, blue: 0.290, alpha: 1.0).cgColor,
        NSColor(red: 0.063, green: 0.725, blue: 0.506, alpha: 1.0).cgColor,
    ] as CFArray
    if let bgGrad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: bgColors, locations: [0.0, 0.55, 1.0]) {
        cg.drawLinearGradient(
            bgGrad,
            start: CGPoint(x: rect.minX, y: rect.maxY),
            end: CGPoint(x: rect.maxX, y: rect.minY),
            options: []
        )
    }

    // Yumuşak üst cam parlama (Apple ikon derinliği)
    let glowColors = [
        NSColor(red: 0.55, green: 0.98, blue: 0.85, alpha: 0.26).cgColor,
        NSColor(red: 0.55, green: 0.98, blue: 0.85, alpha: 0.0).cgColor,
    ] as CFArray
    if let glow = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: glowColors, locations: [0.0, 1.0]) {
        cg.drawRadialGradient(
            glow,
            startCenter: CGPoint(x: s * 0.35, y: s * 0.76),
            startRadius: 0,
            endCenter: CGPoint(x: s * 0.35, y: s * 0.76),
            endRadius: s * 0.48,
            options: []
        )
    }

    // Süpürme hareketi kavisli ışıltı izi (alt kısım)
    cg.saveGState()
    cg.setStrokeColor(NSColor(white: 1.0, alpha: 0.24).cgColor)
    cg.setLineWidth(s * 0.028)
    cg.setLineCap(.round)
    let sweepArc = CGMutablePath()
    sweepArc.move(to: CGPoint(x: s * 0.22, y: s * 0.27))
    sweepArc.addQuadCurve(to: CGPoint(x: s * 0.78, y: s * 0.28), control: CGPoint(x: s * 0.50, y: s * 0.19))
    cg.addPath(sweepArc)
    cg.strokePath()
    cg.restoreGState()

    // Merkezde çapraz modern temizlik süpürgesi (sağ üstten sol alta)
    cg.saveGState()
    cg.translateBy(x: s * 0.50, y: s * 0.50)
    cg.rotate(by: -.pi * 0.22)
    cg.setShadow(offset: CGSize(width: 0, height: -s * 0.02), blur: s * 0.05, color: NSColor(white: 0.0, alpha: 0.32).cgColor)

    // 1. Süpürge sapı (yuvarlatılmış dikdörtgen)
    let handleW = s * 0.072
    let handleH = s * 0.36
    let handleRect = CGRect(x: -handleW / 2, y: s * 0.02, width: handleW, height: handleH)
    let handlePath = CGPath(roundedRect: handleRect, cornerWidth: handleW / 2, cornerHeight: handleW / 2, transform: nil)
    cg.setFillColor(NSColor(red: 0.94, green: 0.98, blue: 0.99, alpha: 1.0).cgColor)
    cg.addPath(handlePath)
    cg.fillPath()

    // 2. Süpürge bağlantı bileziği (canlı turkuaz-altın vurgu)
    let collarW = s * 0.165
    let collarH = s * 0.068
    let collarRect = CGRect(x: -collarW / 2, y: -s * 0.025, width: collarW, height: collarH)
    let collarPath = CGPath(roundedRect: collarRect, cornerWidth: collarH * 0.45, cornerHeight: collarH * 0.45, transform: nil)
    cg.setFillColor(NSColor(red: 0.22, green: 0.92, blue: 0.72, alpha: 1.0).cgColor)
    cg.addPath(collarPath)
    cg.fillPath()

    // 3. Süpürge fırça gövdesi (genişleyen yumuşak trapez)
    let head = CGMutablePath()
    let topHalf = s * 0.092
    let botHalf = s * 0.215
    let topY = -s * 0.025
    let botY = -s * 0.305
    head.move(to: CGPoint(x: -topHalf, y: topY))
    head.addLine(to: CGPoint(x: topHalf, y: topY))
    head.addQuadCurve(to: CGPoint(x: botHalf, y: botY + s * 0.03), control: CGPoint(x: botHalf * 0.92, y: (topY + botY) * 0.5))
    head.addQuadCurve(to: CGPoint(x: -botHalf, y: botY + s * 0.03), control: CGPoint(x: 0, y: botY - s * 0.035))
    head.addQuadCurve(to: CGPoint(x: -topHalf, y: topY), control: CGPoint(x: -botHalf * 0.92, y: (topY + botY) * 0.5))
    head.closeSubpath()

    cg.saveGState()
    cg.addPath(head)
    cg.clip()
    let bristleColors = [
        NSColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0).cgColor,
        NSColor(red: 0.80, green: 0.96, blue: 0.93, alpha: 1.0).cgColor,
    ] as CFArray
    if let bGrad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: bristleColors, locations: [0.0, 1.0]) {
        cg.drawLinearGradient(bGrad, start: CGPoint(x: 0, y: topY), end: CGPoint(x: 0, y: botY), options: [])
    }

    // Fırça kıl çizgileri (temiz oyuklar)
    cg.setStrokeColor(NSColor(red: 0.04, green: 0.36, blue: 0.32, alpha: 0.45).cgColor)
    cg.setLineWidth(max(1.5, s * 0.017))
    cg.setLineCap(.round)
    for offset in [-0.095, -0.032, 0.032, 0.095] as [CGFloat] {
        cg.move(to: CGPoint(x: s * offset * 0.65, y: topY - s * 0.09))
        cg.addLine(to: CGPoint(x: s * offset * 1.35, y: botY - s * 0.01))
        cg.strokePath()
    }
    cg.restoreGState()
    cg.restoreGState()

    // 4. Parıltı yıldızları (temizlik ve yenilenme hissi)
    drawSparkle(cg: cg, cx: s * 0.29, cy: s * 0.72, rOut: s * 0.092, rIn: s * 0.026, color: .white)
    drawSparkle(cg: cg, cx: s * 0.73, cy: s * 0.43, rOut: s * 0.068, rIn: s * 0.020, color: NSColor(red: 0.78, green: 1.0, blue: 0.92, alpha: 1.0))
    drawSparkle(cg: cg, cx: s * 0.23, cy: s * 0.56, rOut: s * 0.044, rIn: s * 0.013, color: NSColor(white: 1.0, alpha: 0.85))

    cg.restoreGState()

    // İnce dış cam kenarlık
    cg.addPath(squircle)
    cg.setStrokeColor(NSColor(white: 1.0, alpha: 0.24).cgColor)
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

let icoSizes = [16, 32, 48, 256]
var icoFrames: [(Int, Data)] = []
for sz in icoSizes {
    if let rep = renderIcon(size: sz), let pngData = rep.representation(using: .png, properties: [:]) {
        icoFrames.append((sz, pngData))
    }
}
if !icoFrames.isEmpty {
    var ico = Data()
    let count = UInt16(icoFrames.count)
    ico.append(contentsOf: [0, 0, 1, 0])
    ico.append(contentsOf: withUnsafeBytes(of: count.littleEndian, Array.init))
    var offset = UInt32(6 + icoFrames.count * 16)
    for (sz, pngData) in icoFrames {
        let dim: UInt8 = sz >= 256 ? 0 : UInt8(sz)
        let len = UInt32(pngData.count)
        ico.append(contentsOf: [dim, dim, 0, 0, 1, 0, 32, 0])
        ico.append(contentsOf: withUnsafeBytes(of: len.littleEndian, Array.init))
        ico.append(contentsOf: withUnsafeBytes(of: offset.littleEndian, Array.init))
        offset += len
    }
    for (_, pngData) in icoFrames {
        ico.append(pngData)
    }
    try? ico.write(to: URL(fileURLWithPath: "\(outDir)/AppIcon.ico"))
}

print("OK: Yeni temizlik süpürgesi + parıltı ikonları oluşturuldu -> \(outDir)")
