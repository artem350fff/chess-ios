// ChessAssistant/ContentView.swift
import SwiftUI
import UIKit

/// Shared palette so the chrome, the eval bar and the board overlay agree.
enum AppTheme {
    static let accent = Color(hex: "#14B8A6")
    static let good = Color(hex: "#22C55E")
    static let bad = Color(hex: "#F43F5E")
    static let glassStroke = LinearGradient(
        colors: [Color.white.opacity(0.32), Color.white.opacity(0.06)],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
    static let sheen = LinearGradient(
        colors: [Color.white.opacity(0.16), Color.white.opacity(0.02), Color.clear],
        startPoint: .top,
        endPoint: .bottom
    )
}

/// Soft press feedback: the chrome should feel like a system control.
struct PressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.88 : 1)
            .opacity(configuration.isPressed ? 0.72 : 1)
            .animation(.spring(response: 0.26, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

/// The faint dot that marks the hidden stealth strip while stealth is on.
struct StealthDot: View {
    @State private var breathe = false

    var body: some View {
        ZStack {
            Circle()
                .fill(AppTheme.good.opacity(0.16))
                .frame(width: 30, height: 30)
                .scaleEffect(breathe ? 1.15 : 0.9)
            Circle()
                .fill(.ultraThinMaterial)
                .frame(width: 24, height: 24)
            Circle()
                .fill(Color.white.opacity(0.34))
                .frame(width: 8, height: 8)
            Circle()
                .stroke(Color.white.opacity(0.18), lineWidth: 0.7)
                .frame(width: 24, height: 24)
        }
        .shadow(color: .black.opacity(0.25), radius: 8, x: 0, y: 2)
        .onAppear {
            withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) {
                breathe = true
            }
        }
    }
}

struct ContentView: View {
    @State private var reloadTrigger = 0
    @State private var menuTrigger = 0
    @State private var backTrigger = 0
    @State private var isLoading = true
    @State private var progress: Double = 0
    @State private var errorText: String?
    @State private var engineReady = false
    @State private var hintState: HintState?
    @State private var fromColor = "#14B8A6"
    @State private var toColor = "#14B8A6"
    @State private var arrowColor = "#14B8A6"
    @State private var evalRatio: Double = 0.5
    @State private var evalText: String = "0.0"
    @State private var autoActive = false
    @State private var debugStatus = ""
    @State private var isStealth = true
    @State private var isFullOff = false
    @State private var stealthPeek = false
    @State private var stealthPressAt: Date?
    @State private var showStealthDot = false

    private var evalTint: Color {
        if evalText.hasPrefix("-") { return AppTheme.bad }
        if evalText.hasPrefix("+") || evalText.hasPrefix("M") { return AppTheme.good }
        return .primary
    }

    private var controlPill: some View {
        HStack(spacing: 10) {
            if isLoading {
                ProgressView()
                    .scaleEffect(0.55)
                    .frame(width: 12, height: 12)
            }
            if autoActive {
                Circle()
                    .fill(AppTheme.good)
                    .frame(width: 6, height: 6)
                    .shadow(color: AppTheme.good.opacity(0.8), radius: 4)
            }
            Text(evalText)
                .font(.system(size: 11.5, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundColor(evalTint)
            Rectangle()
                .fill(Color.primary.opacity(0.14))
                .frame(width: 0.7, height: 14)
            Button(action: { backTrigger += 1 }) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 12, weight: .bold))
                    .frame(width: 24, height: 22)
                    .contentShape(Rectangle())
            }
            Button(action: { menuTrigger += 1 }) {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 12, weight: .bold))
                    .frame(width: 24, height: 22)
                    .contentShape(Rectangle())
            }
        }
        .foregroundColor(.white)
        .shadow(color: .black.opacity(0.45), radius: 2, x: 0, y: 1)
        .padding(.horizontal, 13)
        .padding(.vertical, 8)
        .background(
            Capsule()
                .fill(.ultraThinMaterial)
                .opacity(0.35)
        )
        .background(
            Capsule()
                .fill(Color.white.opacity(0.08))
        )
        .overlay(AppTheme.sheen.clipShape(Capsule()).allowsHitTesting(false))
        .overlay(Capsule().stroke(Color.white.opacity(0.34), lineWidth: 0.9))
        .shadow(color: .black.opacity(0.18), radius: 12, x: 0, y: 4)
        .shadow(color: .black.opacity(0.10), radius: 3, x: 0, y: 1)
        .buttonStyle(PressScale())
        .padding(.top, 42)
        .padding(.trailing, 12)
    }

    private var evalBar: some View {
        GeometryReader { geo in
            VStack(spacing: 0) {
                LinearGradient(
                    colors: [Color.black.opacity(0.78), Color.black.opacity(0.52)],
                    startPoint: .top,
                    endPoint: .bottom
                )
                .frame(height: geo.size.height * (1.0 - evalRatio))
                LinearGradient(
                    colors: [Color.white.opacity(0.94), Color.white.opacity(0.72)],
                    startPoint: .top,
                    endPoint: .bottom
                )
                .frame(height: geo.size.height * evalRatio)
            }
            .frame(width: 4)
            .clipShape(Capsule())
            .overlay(Capsule().stroke(Color.black.opacity(0.22), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.28), radius: 3, x: 1, y: 0)
            .animation(.easeOut(duration: 0.25), value: evalRatio)
        }
        .padding(.vertical, 6)
        .allowsHitTesting(false)
    }

    var body: some View {
        VStack(spacing: 0) {
            if let errorText {
                Text(errorText)
                    .font(.caption)
                    .foregroundColor(.white)
                    .padding(8)
                    .frame(maxWidth: .infinity)
                    .background(AppTheme.bad)
            }

            ZStack(alignment: .topTrailing) {
                WebView(
                    url: URL(string: "https://www.chess.com/")!,
                    isLoading: $isLoading,
                    progress: $progress,
                    errorText: $errorText,
                    engineReady: $engineReady,
                    hintState: $hintState,
                    fromColor: $fromColor,
                    toColor: $toColor,
                    arrowColor: $arrowColor,
                    evalRatio: $evalRatio,
                    evalText: $evalText,
                    autoActive: $autoActive,
                    debugStatus: $debugStatus,
                    showStealthDot: $showStealthDot,
                    reloadTrigger: reloadTrigger,
                    menuTrigger: menuTrigger,
                    backTrigger: backTrigger,
                    stealth: isStealth,
                    fullOff: isFullOff
                )

                if isStealth && stealthPeek && !isFullOff {
                    HintOverlayView(
                        hintState: hintState,
                        fromColorHex: fromColor,
                        toColorHex: toColor,
                        arrowColorHex: arrowColor,
                        visible: false,
                        stealthPeek: true
                    )
                }

                if !isStealth && !isFullOff {
                    evalBar
                    controlPill
                        .transition(.opacity.combined(with: .scale(scale: 0.9, anchor: .topTrailing)))
                }

                // Invisible stealth strip: bottom-right corner only, wide on
                // purpose. While stealth is on, a breathing dot marks it.
                VStack {
                    Spacer()
                    HStack {
                        Color.clear
                            .frame(width: 120, height: 56)
                            .contentShape(Rectangle())
                            .onTapGesture(count: 2) {
                                withAnimation(.easeInOut(duration: 0.15)) {
                                    isFullOff.toggle()
                                }
                            }
                        Spacer()
                        Color.clear
                            .frame(width: 120, height: 56)
                            .contentShape(Rectangle())
                            .overlay(
                                Group {
                                    if isStealth && showStealthDot {
                                        StealthDot()
                                            .transition(.opacity.combined(with: .scale))
                                    }
                                },
                                alignment: .center
                            )
                            .onTapGesture(count: 2) {
                                withAnimation(.easeInOut(duration: 0.18)) {
                                    isStealth.toggle()
                                }
                            }
                            .simultaneousGesture(
                                DragGesture(minimumDistance: 0)
                                    .onChanged { _ in
                                        if stealthPressAt == nil {
                                            stealthPressAt = Date()
                                        }
                                        if isStealth, let t = stealthPressAt, Date().timeIntervalSince(t) >= 0.15 {
                                            stealthPeek = true
                                        }
                                    }
                                    .onEnded { _ in
                                        stealthPressAt = nil
                                        stealthPeek = false
                                    }
                            )
                    }
                }
                .allowsHitTesting(true)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .ignoresSafeArea(edges: .bottom)
        // Keep the phone awake while the mover is on: locking the screen stops
        // the web view and the game runs out of clock.
        .onAppear { UIApplication.shared.isIdleTimerDisabled = autoActive }
        .onChange(of: autoActive) { value in
            UIApplication.shared.isIdleTimerDisabled = value
        }
    }
}
