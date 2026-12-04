// ChessAssistant/ContentView.swift
import SwiftUI
import UIKit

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
    @State private var isStealth = false
    @State private var showStealthDot = true

    private var floatingControls: some View {
        HStack(spacing: 8) {
            if isLoading {
                ProgressView()
                    .scaleEffect(0.7)
                    .padding(6)
                    .background(.ultraThinMaterial)
                    .clipShape(Circle())
            }
            Text(evalText)
                .font(.caption2.monospacedDigit().bold())
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(.ultraThinMaterial)
                .clipShape(Capsule())
            Button(action: { backTrigger += 1 }) {
                Image(systemName: "chevron.left")
                    .font(.caption)
                    .padding(9)
                    .background(.ultraThinMaterial)
                    .clipShape(Circle())
            }
            Button(action: { menuTrigger += 1 }) {
                Image(systemName: "slider.horizontal.3")
                    .font(.caption)
                    .padding(9)
                    .background(.ultraThinMaterial)
                    .clipShape(Circle())
            }
        }
        .padding(.top, 46)
        .padding(.trailing, 10)
    }

    var body: some View {
        VStack(spacing: 0) {
            if let errorText {
                Text(errorText)
                    .font(.caption)
                    .foregroundColor(.white)
                    .padding(8)
                    .frame(maxWidth: .infinity)
                    .background(Color.red)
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
                    stealth: isStealth
                )

                if !isStealth {
                    HintOverlayView(
                        hintState: hintState,
                        fromColorHex: fromColor,
                        toColorHex: toColor,
                        arrowColorHex: arrowColor,
                        visible: true
                    )

                    // Minimalist 3pt Eval Bar along the left edge
                    GeometryReader { geo in
                        VStack(spacing: 0) {
                            Color.black.opacity(0.65)
                                .frame(height: geo.size.height * (1.0 - evalRatio))
                            Color.white.opacity(0.90)
                                .frame(height: geo.size.height * evalRatio)
                        }
                        .frame(width: 3)
                        .animation(.easeOut(duration: 0.25), value: evalRatio)
                    }
                    .allowsHitTesting(false)

                    floatingControls
                }

                // Invisible stealth toggle: bottom-right corner only, spread
                // across a wide strip so it is easy to hit. While stealth is
                // on it shows a faint dot so there is always a way back out.
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Color.clear
                            .frame(width: 120, height: 56)
                            .contentShape(Rectangle())
                            .overlay(
                                Group {
                                    if isStealth && showStealthDot {
                                        Circle()
                                            .fill(Color.white.opacity(0.22))
                                            .frame(width: 16, height: 16)
                                    }
                                },
                                alignment: .center
                            )
                            .onTapGesture {
                                withAnimation(.easeInOut(duration: 0.15)) {
                                    isStealth.toggle()
                                }
                            }
                    }
                }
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
