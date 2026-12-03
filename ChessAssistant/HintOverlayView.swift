// ChessAssistant/HintOverlayView.swift
import SwiftUI

struct HintRect: Equatable {
    let x: CGFloat
    let y: CGFloat
    let w: CGFloat
    let h: CGFloat
}

struct HintArrow: Equatable, Identifiable {
    let id = UUID()
    let from: HintRect
    let to: HintRect
    let label: String
    let main: Bool

    static func == (lhs: HintArrow, rhs: HintArrow) -> Bool {
        lhs.from == rhs.from && lhs.to == rhs.to && lhs.label == rhs.label && lhs.main == rhs.main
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
}

struct HintOverlayView: View {
    let hintState: HintState?
    let fromColorHex: String
    let toColorHex: String
    let arrowColorHex: String

    var body: some View {
        GeometryReader { geo in
            if let state = hintState, state.viewW > 0, state.viewH > 0 {
                let sx = geo.size.width / state.viewW
                let sy = geo.size.height / state.viewH

                ZStack {
                    if state.mode == "squares" {
                        ForEach(state.arrows) { item in
                            let opacity: Double = item.main ? 0.45 : 0.22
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

                            RoundedRectangle(cornerRadius: 4)
                                .fill(Color(hex: fromColorHex).opacity(opacity))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 4)
                                        .stroke(Color(hex: fromColorHex).opacity(0.9), lineWidth: item.main ? 2.5 : 1.5)
                                )
                                .frame(width: fRect.width, height: fRect.height)
                                .position(x: fRect.midX, y: fRect.midY)

                            RoundedRectangle(cornerRadius: 4)
                                .fill(Color(hex: toColorHex).opacity(opacity))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 4)
                                        .stroke(Color(hex: toColorHex).opacity(0.9), lineWidth: item.main ? 2.5 : 1.5)
                                )
                                .frame(width: tRect.width, height: tRect.height)
                                .position(x: tRect.midX, y: tRect.midY)

                            if !item.label.isEmpty {
                                Text(item.label)
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 4)
                                    .padding(.vertical, 1)
                                    .background(Color.black.opacity(0.75))
                                    .cornerRadius(4)
                                    .position(x: tRect.maxX - 12, y: tRect.minY + 10)
                            }
                        }
                    } else {
                        Canvas { context, _ in
                            for item in state.arrows {
                                let p1 = CGPoint(
                                    x: (item.from.x + item.from.w / 2 - state.ox) * sx,
                                    y: (item.from.y + item.from.h / 2 - state.oy) * sy
                                )
                                let p2 = CGPoint(
                                    x: (item.to.x + item.to.w / 2 - state.ox) * sx,
                                    y: (item.to.y + item.to.h / 2 - state.oy) * sy
                                )
                                let color = Color(hex: arrowColorHex).opacity(item.main ? 0.88 : 0.42)
                                let lineWidth: CGFloat = item.main ? 7 : 4.5
                                let headLen: CGFloat = item.main ? 18 : 13

                                let dx = p2.x - p1.x
                                let dy = p2.y - p1.y
                                let dist = hypot(dx, dy)
                                guard dist > 1 else { continue }
                                let angle = atan2(dy, dx)

                                let shaftEnd = CGPoint(
                                    x: p2.x - cos(angle) * (headLen * 0.65),
                                    y: p2.y - sin(angle) * (headLen * 0.65)
                                )

                                var path = Path()
                                path.move(to: p1)
                                path.addLine(to: shaftEnd)
                                context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))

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
                                context.fill(head, with: .color(color))
                            }
                        }

                        if state.multi {
                            ForEach(state.arrows) { item in
                                if !item.label.isEmpty {
                                    let mx = (item.to.x + item.to.w / 2 - state.ox) * sx
                                    let my = (item.to.y + item.to.h / 2 - state.oy) * sy
                                    Text(item.label)
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundColor(.white)
                                        .padding(.horizontal, 4)
                                        .padding(.vertical, 1)
                                        .background(Color.black.opacity(0.75))
                                        .cornerRadius(4)
                                        .position(x: mx, y: my - 12)
                                }
                            }
                        }
                    }
                }
            }
        }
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
