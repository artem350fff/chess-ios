// ChessAssistant/HintOverlayView.swift
import SwiftUI

struct HintRect: Equatable {
    let x: CGFloat
    let y: CGFloat
    let w: CGFloat
    let h: CGFloat
}

struct HintArrow: Equatable, Identifiable {
    let index: Int
    let from: HintRect
    let to: HintRect
    let mv: String
    let label: String
    let main: Bool
    var fromLight: Bool = false
    var toLight: Bool = false

    var id: String { "\(index)-\(main)-\(mv)-\(label)" }

    /// "e2e4" -> "E2→E4"; empty when the host did not send a move.
    var moveText: String {
        guard mv.count >= 4 else { return "" }
        let from = mv.prefix(2).uppercased()
        let to = mv.dropFirst(2).prefix(2).uppercased()
        return "\(from)→\(to)"
    }
}

struct HintState: Equatable {
    let mode: String
    let multi: Bool
    let arrows: [HintArrow]
    let viewW: CGFloat
    let viewH: CGFloat
    let ox: CGFloat
    let oy: CGFloat
    let delaySec: Int
}

struct HintOverlayView: View {
    let hintState: HintState?
    let fromColorHex: String
    let toColorHex: String
    let arrowColorHex: String
    let visible: Bool
    var stealthPeek: Bool = false

    private static let variantPalette = [
        "#14B8A6", // 0: Teal (main fallback)
        "#F59E0B", // 1: Amber
        "#8B5CF6", // 2: Violet
        "#F43F5E", // 3: Rose
        "#38BDF8", // 4: Sky
        "#10B981"  // 5: Emerald
    ]

    private func variantColors(index: Int, isMain: Bool) -> (from: Color, to: Color, arrow: Color) {
        if index == 0 || isMain {
            return (Color(hex: fromColorHex), Color(hex: toColorHex), Color(hex: arrowColorHex))
        }
        let hex = Self.variantPalette[index % Self.variantPalette.count]
        let c = Color(hex: hex)
        return (c, c, c)
    }

    var body: some View {
        GeometryReader { geo in
            if !visible && stealthPeek, let state = hintState, state.viewW > 10, state.viewH > 10, let first = state.arrows.first {
                let fillOp: Double = stealthPeek ? 0.14 : 0.0
                let strokeOp: Double = stealthPeek ? 0.92 : 0.68
                let lw: CGFloat = stealthPeek ? 4.2 : 3.0
                let fromCol = first.fromLight ? Color(hex: "#C5C59A") : Color(hex: "#4B6B30")
                let toCol = first.toLight ? Color(hex: "#C5C59A") : Color(hex: "#4B6B30")
                let sx = geo.size.width / state.viewW
                let sy = geo.size.height / state.viewH
                let fRect = CGRect(
                    x: (first.from.x - state.ox) * sx,
                    y: (first.from.y - state.oy) * sy,
                    width: first.from.w * sx,
                    height: first.from.h * sy
                )
                let tRect = CGRect(
                    x: (first.to.x - state.ox) * sx,
                    y: (first.to.y - state.oy) * sy,
                    width: first.to.w * sx,
                    height: first.to.h * sy
                )
                ZStack {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(fromCol.opacity(fillOp))
                        .overlay(
                            RoundedRectangle(cornerRadius: 3)
                                .stroke(fromCol.opacity(strokeOp), lineWidth: lw)
                        )
                        .frame(width: max(4, fRect.width - 2), height: max(4, fRect.height - 2))
                        .position(x: fRect.midX, y: fRect.midY)
                    RoundedRectangle(cornerRadius: 3)
                        .fill(toCol.opacity(fillOp))
                        .overlay(
                            RoundedRectangle(cornerRadius: 3)
                                .stroke(toCol.opacity(strokeOp), lineWidth: lw)
                        )
                        .frame(width: max(4, tRect.width - 2), height: max(4, tRect.height - 2))
                        .position(x: tRect.midX, y: tRect.midY)
                }
            } else if visible, let state = hintState, state.viewW > 10, state.viewH > 10, !state.arrows.isEmpty {
                let sx = geo.size.width / state.viewW
                let sy = geo.size.height / state.viewH
                // Red while the countdown is still running, green once it
                // reaches zero (the move is "charged").
                let ready = state.delaySec <= 0
                let ring = ready ? Color(hex: "#22C55E") : Color(hex: "#EF4444")

                ZStack {
                    // 1. Square highlights (always subtle in arrows mode, stronger in squares mode)
                    ForEach(Array(state.arrows.enumerated()), id: \.element.id) { idx, item in
                        let colors = variantColors(index: idx, isMain: item.main)
                        let fRect = CGRect(
                            x: (item.from.x - state.ox) * sx,
                            y: (item.from.y - state.oy) * sy,
                            width: item.from.w * sx,
                            height: item.from.h * sy
                        )
                        let tRect = CGRect(
                            x: (item.to.x - state.ox) * sx,
                            y: (item.to.y - state.oy) * sy,
                            width: item.to.w * sx,
                            height: item.to.h * sy
                        )

                        if state.mode == "squares" {
                            let fillOp: Double = item.main ? 0.34 : 0.20
                            let strokeOp: Double = item.main ? 0.92 : 0.65
                            let lw: CGFloat = item.main ? 2.5 : 1.5

                            RoundedRectangle(cornerRadius: 5)
                                .fill(colors.from.opacity(fillOp))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 5)
                                        .stroke(colors.from.opacity(strokeOp), lineWidth: lw)
                                )
                                .frame(width: max(4, fRect.width - 2), height: max(4, fRect.height - 2))
                                .position(x: fRect.midX, y: fRect.midY)

                            RoundedRectangle(cornerRadius: 5)
                                .fill(colors.to.opacity(fillOp))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 5)
                                        .stroke((item.main ? ring : colors.to).opacity(strokeOp), lineWidth: lw)
                                )
                                .frame(width: max(4, tRect.width - 2), height: max(4, tRect.height - 2))
                                .position(x: tRect.midX, y: tRect.midY)
                        } else if item.main {
                            RoundedRectangle(cornerRadius: 5)
                                .stroke(ring.opacity(0.85), lineWidth: 2)
                                .frame(width: max(4, tRect.width - 2), height: max(4, tRect.height - 2))
                                .shadow(color: ring.opacity(0.45), radius: 6)
                                .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
                                .position(x: tRect.midX, y: tRect.midY)
                        }
                    }

                    // 2. Directional arrows (drawn second-to-first so main move sits on top)
                    Canvas { context, _ in
                        let items = Array(state.arrows.enumerated()).reversed()
                        for (idx, item) in items {
                            let colors = variantColors(index: idx, isMain: item.main)
                            let p1 = CGPoint(
                                x: (item.from.x + item.from.w / 2 - state.ox) * sx,
                                y: (item.from.y + item.from.h / 2 - state.oy) * sy
                            )
                            let p2 = CGPoint(
                                x: (item.to.x + item.to.w / 2 - state.ox) * sx,
                                y: (item.to.y + item.to.h / 2 - state.oy) * sy
                            )
                            let dx = p2.x - p1.x
                            let dy = p2.y - p1.y
                            let dist = hypot(dx, dy)
                            guard dist > 2 else { continue }
                            let angle = atan2(dy, dx)

                            let sqSize = max(16, min(item.from.w * sx, 80))
                            let lineWidth: CGFloat = item.main ? max(5, sqSize * 0.14) : max(3.5, sqSize * 0.10)
                            let headLen: CGFloat = item.main ? max(14, sqSize * 0.36) : max(11, sqSize * 0.28)
                            let alpha: Double = item.main ? 0.90 : 0.72

                            let startPt = CGPoint(
                                x: p1.x + cos(angle) * (sqSize * 0.12),
                                y: p1.y + sin(angle) * (sqSize * 0.12)
                            )
                            let shaftEnd = CGPoint(
                                x: p2.x - cos(angle) * (headLen * 0.65),
                                y: p2.y - sin(angle) * (headLen * 0.65)
                            )

                            var shaft = Path()
                            shaft.move(to: startPt)
                            shaft.addLine(to: shaftEnd)

                            // Subtle dark outline for high contrast on both light/dark squares
                            context.stroke(
                                shaft,
                                with: .color(Color.black.opacity(0.45)),
                                style: StrokeStyle(lineWidth: lineWidth + 2.5, lineCap: .round)
                            )
                            if item.main {
                                // Soft halo under the main move so it reads at a
                                // glance on both light and dark squares.
                                context.stroke(
                                    shaft,
                                    with: .color(colors.arrow.opacity(0.20)),
                                    style: StrokeStyle(lineWidth: lineWidth + 6, lineCap: .round)
                                )
                            }
                            context.stroke(
                                shaft,
                                with: .linearGradient(
                                    Gradient(colors: [
                                        colors.arrow.opacity(alpha),
                                        colors.arrow.opacity(alpha * 0.6)
                                    ]),
                                    startPoint: startPt,
                                    endPoint: shaftEnd
                                ),
                                style: StrokeStyle(lineWidth: lineWidth, lineCap: .round)
                            )

                            var head = Path()
                            head.move(to: p2)
                            head.addLine(to: CGPoint(
                                x: p2.x - headLen * cos(angle - .pi / 6),
                                y: p2.y - headLen * sin(angle - .pi / 6)
                            ))
                            head.addLine(to: CGPoint(
                                x: p2.x - headLen * cos(angle + .pi / 6),
                                y: p2.y - headLen * sin(angle + .pi / 6)
                            ))
                            head.closeSubpath()

                            context.stroke(
                                head,
                                with: .color(Color.black.opacity(0.45)),
                                style: StrokeStyle(lineWidth: 2, lineJoin: .round)
                            )
                            context.fill(head, with: .linearGradient(
                                Gradient(colors: [
                                    colors.arrow.opacity(alpha),
                                    colors.arrow.opacity(alpha * 0.78)
                                ]),
                                startPoint: p1,
                                endPoint: p2
                            ))
                        }
                    }

                    // 3. Accuracy badges (only when the Точность toggle is on)
                    ForEach(Array(state.arrows.enumerated()), id: \.element.id) { idx, item in
                        if !item.label.isEmpty {
                            let colors = variantColors(index: idx, isMain: item.main)
                            let accent = item.main ? ring : colors.arrow
                            let tRect = CGRect(
                                x: (item.to.x - state.ox) * sx,
                                y: (item.to.y - state.oy) * sy,
                                width: item.to.w * sx,
                                height: item.to.h * sy
                            )
                            Text(item.label)
                                .font(.system(size: 10.5, weight: .heavy, design: .rounded))
                                .monospacedDigit()
                                .foregroundColor(.white)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2.5)
                                .background(
                                    Capsule()
                                        .fill(Color.black.opacity(0.72))
                                        .overlay(
                                            Capsule()
                                                .stroke(accent.opacity(0.9), lineWidth: 1.1)
                                        )
                                )
                                .shadow(color: accent.opacity(0.35), radius: 5, y: 1)
                                .shadow(color: .black.opacity(0.35), radius: 3, y: 2)
                                .position(
                                    x: min(max(24, tRect.maxX - 10), geo.size.width - 24),
                                    y: max(12, tRect.minY + 8)
                                )
                        }
                    }
                }
            }
        }
        .clipped()
        .allowsHitTesting(false)
    }
}

extension Color {
    init(hex: String) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&int)
        let r, g, b: UInt64
        switch cleaned.count {
        case 6:
            (r, g, b) = ((int >> 16) & 0xFF, (int >> 8) & 0xFF, int & 0xFF)
        default:
            (r, g, b) = (20, 184, 166)
        }
        self.init(
            .sRGB,
            red: Double(r) / 255,
            green: Double(g) / 255,
            blue: Double(b) / 255,
            opacity: 1
        )
    }
}
