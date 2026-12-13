// Clean My OER v3.0.0 — Saf Swift Animasyonlu Tanıtım GIF Üreticisi (GitHub README uyumlu)
// Sıfır harici bağımlılık (ImageIO + CoreGraphics). 6 sahne x 10 akıcı kare = 60 karelik döngü.

import Cocoa
import ImageIO
import UniformTypeIdentifiers

let outPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "clean-my-oer-demo.gif"
let W = 840
let H = 472

struct Scene {
    let badge: String
    let title: String
    let subtitle: String
    let accent: NSColor
    let accent2: NSColor
    let bg: NSColor
    let mode: String // "smart" | "sunburst" | "creative" | "themes" | "security" | "cta"
}

let scenes: [Scene] = [
    Scene(
        badge: "CLEAN MY OER v3.0  ·  macOS + WINDOWS",
        title: "Akıllı Bakım & Sağlık Skoru",
        subtitle: "Tek tıkla Disk, RAM, Kurgu Önbelleği ve Güvenlik Kalkanları",
        accent: NSColor(red: 0.063, green: 0.725, blue: 0.506, alpha: 1),
        accent2: NSColor(red: 0.024, green: 0.714, blue: 0.831, alpha: 1),
        bg: NSColor(red: 0.043, green: 0.067, blue: 0.090, alpha: 1),
        mode: "smart"
    ),
    Scene(
        badge: "SPACE LENS  ·  ALAN MERCEĞİ",
        title: "İnteraktif Sunburst Disk Haritası",
        subtitle: "Büyük klasörleri görsel avla · iCloud & Google Drive dosyaları indirilmez",
        accent: NSColor(red: 0.231, green: 0.510, blue: 0.965, alpha: 1),
        accent2: NSColor(red: 0.024, green: 0.714, blue: 0.831, alpha: 1),
        bg: NSColor(red: 0.031, green: 0.067, blue: 0.125, alpha: 1),
        mode: "sunburst"
    ),
    Scene(
        badge: "VIDEO EDITORS  ·  KURGU & RENDER",
        title: "Premiere, AE, CapCut & DaVinci Temizliği",
        subtitle: "Orijinal .prproj / .aep / .drp projeleri çekirdek düzeyinde korunur",
        accent: NSColor(red: 0.961, green: 0.620, blue: 0.043, alpha: 1),
        accent2: NSColor(red: 0.918, green: 0.345, blue: 0.047, alpha: 1),
        bg: NSColor(red: 0.075, green: 0.075, blue: 0.086, alpha: 1),
        mode: "creative"
    ),
    Scene(
        badge: "COLOR STUDIO  ·  CANLI RENK STÜDYOSU",
        title: "6 Tasarım Teması + Özel Renk Seçici",
        subtitle: "Obsidyen, Kuzey Aydınlık, Gece Okyanusu, Kurgu Stüdyosu + WCAG kontrast",
        accent: NSColor(red: 0.545, green: 0.361, blue: 0.965, alpha: 1),
        accent2: NSColor(red: 0.925, green: 0.282, blue: 0.600, alpha: 1),
        bg: NSColor(red: 0.063, green: 0.047, blue: 0.102, alpha: 1),
        mode: "themes"
    ),
    Scene(
        badge: "ZERO-TRUST  ·  21 / 21 GÜVENLİK TESTİ",
        title: "Tam Yol Onayı, Simülasyon & Whitelist",
        subtitle: "Varsayılan Çöp Kutusu · 256-bit CSPRNG · Sıfır telemetri · %100 Yerel",
        accent: NSColor(red: 0.063, green: 0.725, blue: 0.506, alpha: 1),
        accent2: NSColor(red: 0.231, green: 0.510, blue: 0.965, alpha: 1),
        bg: NSColor(red: 0.043, green: 0.067, blue: 0.090, alpha: 1),
        mode: "security"
    ),
    Scene(
        badge: "100% FREE & OPEN SOURCE  ·  MIT",
        title: "github.com/oerium/Clean-My-Oer",
        subtitle: "macOS (.dmg / .zip) + Windows (Setup.exe / Portable.exe) · $0 Ücretsiz",
        accent: NSColor(red: 0.063, green: 0.725, blue: 0.506, alpha: 1),
        accent2: NSColor(red: 0.024, green: 0.714, blue: 0.831, alpha: 1),
        bg: NSColor(red: 0.043, green: 0.067, blue: 0.090, alpha: 1),
        mode: "cta"
    ),
]

func drawText(_ text: String, at pt: CGPoint, size: CGFloat, weight: NSFont.Weight, color: NSColor, align: NSTextAlignment = .left, width: CGFloat = 740) {
    let para = NSMutableParagraphStyle()
    para.alignment = align
    para.lineBreakMode = .byTruncatingTail
    let attrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: size, weight: weight),
        .foregroundColor: color,
        .paragraphStyle: para,
    ]
    let ns = text as NSString
    // AppKit unflipped koordinatta pt.y kutunun alt kenarıdır; tek satır yüksekliği net hesaplanır
    let lineH = ceil(size * 1.32)
    let rect = CGRect(x: pt.x, y: pt.y, width: width, height: lineH)
    ns.draw(in: rect, withAttributes: attrs)
}

func renderFrame(scene: Scene, progress: CGFloat, sceneIndex: Int) -> CGImage? {
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: W,
        pixelsHigh: H,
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

    // Arka plan
    cg.setFillColor(scene.bg.cgColor)
    cg.fill(CGRect(x: 0, y: 0, width: W, height: H))

    // Üst pencere çerçevesi (macOS/Windows stüdyo hissi)
    let winRect = CGRect(x: 24, y: 24, width: W - 48, height: H - 48)
    let winPath = CGPath(roundedRect: winRect, cornerWidth: 16, cornerHeight: 16, transform: nil)
    cg.setFillColor(NSColor(white: 1.0, alpha: 0.035).cgColor)
    cg.addPath(winPath)
    cg.fillPath()
    cg.setStrokeColor(scene.accent.withAlphaComponent(0.32).cgColor)
    cg.setLineWidth(1.5)
    cg.addPath(winPath)
    cg.strokePath()

    // Sol üst trafik ışıkları
    let dots: [NSColor] = [
        NSColor(red: 0.93, green: 0.35, blue: 0.33, alpha: 0.9),
        NSColor(red: 0.96, green: 0.75, blue: 0.25, alpha: 0.9),
        NSColor(red: 0.25, green: 0.80, blue: 0.38, alpha: 0.9),
    ]
    for (i, c) in dots.enumerated() {
        cg.setFillColor(c.cgColor)
        cg.fillEllipse(in: CGRect(x: 44 + CGFloat(i) * 18, y: CGFloat(H) - 54, width: 10, height: 10))
    }

    // Üst rozet, başlık ve alt başlık (net dikey aralıklar — çakışma sıfır)
    drawText(scene.badge, at: CGPoint(x: 48, y: CGFloat(H) - 86), size: 11.5, weight: .bold, color: scene.accent)
    drawText(scene.title, at: CGPoint(x: 48, y: CGFloat(H) - 130), size: 27, weight: .heavy, color: .white)
    drawText(scene.subtitle, at: CGPoint(x: 48, y: CGFloat(H) - 160), size: 13.5, weight: .regular, color: NSColor(white: 0.72, alpha: 1))

    // Sahneye özel animasyonlu görsel bileşen
    let eased = 1.0 - pow(1.0 - min(1.0, progress * 1.35), 3.0)

    switch scene.mode {
    case "smart":
        let center = CGPoint(x: 190, y: 155)
        cg.setStrokeColor(NSColor(white: 1.0, alpha: 0.09).cgColor)
        cg.setLineWidth(14)
        cg.addArc(center: center, radius: 66, startAngle: 0, endAngle: .pi * 2, clockwise: false)
        cg.strokePath()

        cg.setStrokeColor(scene.accent.cgColor)
        cg.setLineCap(.round)
        cg.addArc(center: center, radius: 66, startAngle: .pi / 2, endAngle: .pi / 2 - (.pi * 2 * 0.94 * eased), clockwise: true)
        cg.strokePath()

        let scoreVal = Int(round(94.0 * eased))
        drawText("\(scoreVal)", at: CGPoint(x: 110, y: 132), size: 36, weight: .heavy, color: .white, align: .center, width: 160)
        drawText("SAĞLIK SKORU", at: CGPoint(x: 110, y: 112), size: 10, weight: .bold, color: scene.accent, align: .center, width: 160)

        let cards = [("Disk Kullanımı", "24%  ·  728 GB Boş", 0.24), ("Bellek (RAM)", "32%  ·  10.8 GB Boş", 0.32), ("Temizlenebilir Alan", "14.2 GB Güvenli", 0.78)]
        for (i, card) in cards.enumerated() {
            let cy = CGFloat(210 - i * 64)
            let cr = CGRect(x: 320, y: cy, width: 460, height: 50)
            cg.setFillColor(NSColor(white: 1.0, alpha: 0.05).cgColor)
            cg.addPath(CGPath(roundedRect: cr, cornerWidth: 10, cornerHeight: 10, transform: nil))
            cg.fillPath()
            drawText(card.0, at: CGPoint(x: 336, y: cy + 20), size: 12.5, weight: .bold, color: .white, width: 220)
            drawText(card.1, at: CGPoint(x: 560, y: cy + 20), size: 12.5, weight: .semibold, color: scene.accent, align: .right, width: 204)
            cg.setFillColor(NSColor(white: 1.0, alpha: 0.08).cgColor)
            cg.fill(CGRect(x: 336, y: cy + 10, width: 428, height: 5))
            cg.setFillColor(scene.accent.cgColor)
            cg.fill(CGRect(x: 336, y: cy + 10, width: 428 * CGFloat(card.2) * eased, height: 5))
        }

    case "sunburst":
        let center = CGPoint(x: 205, y: 158)
        let palette: [NSColor] = [
            NSColor(red: 0.06, green: 0.73, blue: 0.51, alpha: 1),
            NSColor(red: 0.02, green: 0.71, blue: 0.83, alpha: 1),
            NSColor(red: 0.23, green: 0.51, blue: 0.96, alpha: 1),
            NSColor(red: 0.55, green: 0.36, blue: 0.96, alpha: 1),
            NSColor(red: 0.96, green: 0.62, blue: 0.04, alpha: 1),
        ]
        let fracs: [CGFloat] = [0.32, 0.24, 0.18, 0.14, 0.12]
        var startA: CGFloat = .pi / 2
        cg.setLineWidth(26)
        for (i, f) in fracs.enumerated() {
            let sweep = f * .pi * 2 * eased
            cg.setStrokeColor(palette[i].cgColor)
            cg.addArc(center: center, radius: 68, startAngle: startA, endAngle: startA - sweep, clockwise: true)
            cg.strokePath()
            startA -= sweep
        }
        drawText("128 GB", at: CGPoint(x: 135, y: 146), size: 19, weight: .heavy, color: .white, align: .center, width: 140)
        drawText("Yerel Disk", at: CGPoint(x: 135, y: 126), size: 11, weight: .medium, color: NSColor(white: 0.7, alpha: 1), align: .center, width: 140)

        let rows = ["📁 Media & Projeler — 48.2 GB", "📁 Uygulamalar — 34.6 GB", "📁 Kurgu Önbelleği — 18.2 GB", "☁️ Bulut Dosyaları — 0 B (İndirilmez)"]
        for (i, r) in rows.enumerated() {
            let cy = CGFloat(214 - i * 44)
            cg.setFillColor(NSColor(white: 1.0, alpha: 0.05).cgColor)
            cg.addPath(CGPath(roundedRect: CGRect(x: 335, y: cy, width: 445, height: 34), cornerWidth: 8, cornerHeight: 8, transform: nil))
            cg.fillPath()
            drawText(r, at: CGPoint(x: 350, y: cy + 6), size: 13, weight: .semibold, color: i == 3 ? scene.accent2 : .white, width: 420)
        }

    case "creative":
        let items = [
            ("Adobe Media Cache & Peak Files", "12.4 GB  ·  Temizlenebilir", true),
            ("After Effects Disk Cache", "5.8 GB  ·  Temizlenebilir", true),
            ("CapCut & DaVinci Render Cache", "3.1 GB  ·  Temizlenebilir", true),
            ("Orijinal .prproj / .aep / .drp Projeleri", "ÇEKİRDEK KORUMASI KİLİTLİ", false),
        ]
        for (i, it) in items.enumerated() {
            let cy = CGFloat(216 - i * 50)
            let cr = CGRect(x: 48, y: cy, width: CGFloat(W - 96), height: 40)
            cg.setFillColor((it.2 ? NSColor(white: 1.0, alpha: 0.05) : scene.accent.withAlphaComponent(0.16)).cgColor)
            cg.addPath(CGPath(roundedRect: cr, cornerWidth: 10, cornerHeight: 10, transform: nil))
            cg.fillPath()
            drawText(it.0, at: CGPoint(x: 66, y: cy + 9), size: 13.5, weight: .bold, color: .white, width: 440)
            drawText(it.1, at: CGPoint(x: 460, y: cy + 9), size: 12.5, weight: .bold, color: it.2 ? scene.accent : NSColor(red: 0.06, green: 0.85, blue: 0.55, alpha: 1), align: .right, width: 312)
        }

    case "themes":
        let themeSwatches: [(String, NSColor, NSColor)] = [
            ("Obsidyen Zümrüt", NSColor(red: 0.07, green: 0.10, blue: 0.14, alpha: 1), NSColor(red: 0.06, green: 0.73, blue: 0.51, alpha: 1)),
            ("Kuzey Aydınlık", NSColor(red: 0.95, green: 0.96, blue: 0.98, alpha: 1), NSColor(red: 0.15, green: 0.39, blue: 0.92, alpha: 1)),
            ("Gece Okyanusu", NSColor(red: 0.05, green: 0.11, blue: 0.20, alpha: 1), NSColor(red: 0.23, green: 0.51, blue: 0.96, alpha: 1)),
            ("Kurgu Stüdyosu", NSColor(red: 0.11, green: 0.11, blue: 0.13, alpha: 1), NSColor(red: 0.96, green: 0.62, blue: 0.04, alpha: 1)),
            ("Ametist Kadife", NSColor(red: 0.10, green: 0.07, blue: 0.16, alpha: 1), NSColor(red: 0.55, green: 0.36, blue: 0.96, alpha: 1)),
            ("Minimal Kağıt", NSColor(red: 0.98, green: 0.97, blue: 0.96, alpha: 1), NSColor(red: 0.08, green: 0.50, blue: 0.24, alpha: 1)),
        ]
        for (i, sw) in themeSwatches.enumerated() {
            let col = i % 3
            let row = i / 3
            let x = CGFloat(48 + col * 252)
            let y = CGFloat(172 - row * 98)
            let r = CGRect(x: x, y: y, width: 236, height: 84)
            cg.setFillColor(sw.1.cgColor)
            cg.addPath(CGPath(roundedRect: r, cornerWidth: 12, cornerHeight: 12, transform: nil))
            cg.fillPath()
            let active = (Int(progress * 6) % 6) == i
            cg.setStrokeColor((active ? sw.2 : NSColor(white: 0.5, alpha: 0.25)).cgColor)
            cg.setLineWidth(active ? 2.5 : 1.0)
            cg.addPath(CGPath(roundedRect: r, cornerWidth: 12, cornerHeight: 12, transform: nil))
            cg.strokePath()
            cg.setFillColor(sw.2.cgColor)
            cg.fillEllipse(in: CGRect(x: x + 16, y: y + 46, width: 20, height: 20))
            let isLight = (i == 1 || i == 5)
            drawText(sw.0, at: CGPoint(x: x + 16, y: y + 14), size: 13, weight: .bold, color: isLight ? .black : .white, width: 200)
        }

    case "security", "cta":
        let bullets = scene.mode == "security"
            ? ["✓ 256-bit CSPRNG + Sabit Zamanlı Token Doğrulama", "✓ DNS Rebinding, CSRF, 2 MB DoS & Path Traversal Kilidi", "✓ Her Silme Öncesi Tam Yol + Boyut Önizleme Onay Modalı", "✓ Simülasyon (Dry-Run) Modu + Korunan Klasörler (Whitelist)"]
            : ["✓ macOS Apple Silicon & Intel (.dmg + .zip · İmzalı)", "✓ Windows 10 / 11 64-bit (Setup.exe + Portable.exe)", "✓ Tek Ortak Çekirdek · 21 / 21 Otomatik Test PASS", "✓ %100 Ücretsiz · Açık Kaynak (MIT) · Reklamsız"]
        for (i, b) in bullets.enumerated() {
            let cy = CGFloat(216 - i * 48)
            let alpha = min(1.0, max(0.25, eased * 1.4 - CGFloat(i) * 0.15))
            cg.setFillColor(scene.accent.withAlphaComponent(0.10 * alpha).cgColor)
            cg.addPath(CGPath(roundedRect: CGRect(x: 48, y: cy, width: CGFloat(W - 96), height: 38), cornerWidth: 10, cornerHeight: 10, transform: nil))
            cg.fillPath()
            drawText(b, at: CGPoint(x: 66, y: cy + 8), size: 14, weight: .semibold, color: NSColor(white: 1.0, alpha: alpha), width: 700)
        }
    default:
        break
    }

    // Alt sahne ilerleme çubuğu
    for i in 0..<scenes.count {
        let bx = CGFloat(48 + i * 126)
        cg.setFillColor(NSColor(white: 1.0, alpha: i == sceneIndex ? 0.18 : 0.08).cgColor)
        cg.fill(CGRect(x: bx, y: 40, width: 114, height: 4))
        if i == sceneIndex {
            cg.setFillColor(scene.accent.cgColor)
            cg.fill(CGRect(x: bx, y: 40, width: 114 * progress, height: 4))
        }
    }

    NSGraphicsContext.restoreGraphicsState()
    return rep.cgImage
}

let framesPerScene = 10
let totalFrames = scenes.count * framesPerScene
let url = URL(fileURLWithPath: outPath)

guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, totalFrames, nil) else {
    fputs("GIF hedefi oluşturulamadı\n", stderr)
    exit(1)
}

let gifProps = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary
CGImageDestinationSetProperties(dest, gifProps)

for (sIdx, sc) in scenes.enumerated() {
    for f in 0..<framesPerScene {
        let p = CGFloat(f + 1) / CGFloat(framesPerScene)
        let delay: Double = (f == framesPerScene - 1) ? 1.4 : 0.14
        let frameProps = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: delay]] as CFDictionary
        if let img = renderFrame(scene: sc, progress: p, sceneIndex: sIdx) {
            CGImageDestinationAddImage(dest, img, frameProps)
        }
    }
}

if CGImageDestinationFinalize(dest) {
    print("OK: Animasyonlu tanıtım GIF oluşturuldu -> \(outPath)")
} else {
    fputs("GIF yazılamadı\n", stderr)
    exit(1)
}
