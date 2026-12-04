// ChessAssistant/ContentView.swift
import SwiftUI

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
    @State private var isBarCollapsed = false
    @State private var hintsVisible = true
    @State private var isStealth = false
    @State private var showStealthDot = true

    var body: some View {
        VStack(spacing: 0) {
            if !isBarCollapsed && !isStealth {
                HStack(spacing: 8) {
                    Text("CA")
                        .font(.headline)
                    Text(engineReady ? "SF: OK" : "SF: ...")
                        .font(.caption2.bold())
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(engineReady ? Color.green.opacity(0.22) : Color.orange.opacity(0.22))
                        .foregroundColor(engineReady ? .green : .orange)
                        .cornerRadius(5)
                    Text(evalText)
                        .font(.caption2.monospacedDigit().bold())
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(Color.secondary.opacity(0.18))
                        .cornerRadius(5)
                    if let hs = hintState, !hs.arrows.isEmpty {
                        Text("H:\(hs.arrows.count)")
                            .font(.caption2.bold())
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(Color.teal.opacity(0.22))
                            .foregroundColor(.teal)
                            .cornerRadius(5)
                    }
                    if autoActive {
                        Text("AUTO")
                            .font(.caption2.bold())
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(Color.blue.opacity(0.22))
                            .foregroundColor(.blue)
                            .cornerRadius(5)
                    }
                    if isLoading {
                        ProgressView()
                            .scaleEffect(0.75)
                    }
                    Spacer()
                    Button(action: { backTrigger += 1 }) {
                        Image(systemName: "chevron.left")
                    }
                    Button(action: { hintsVisible.toggle() }) {
                        Image(systemName: hintsVisible ? "eye" : "eye.slash")
                            .foregroundColor(hintsVisible ? .primary : .secondary)
                    }
                    Button(action: { menuTrigger += 1 }) {
                        Label("Mod", systemImage: "slider.horizontal.3")
                            .font(.subheadline)
                    }
                    Button(action: { reloadTrigger += 1 }) {
                        Image(systemName: "arrow.clockwise")
                    }
                    Button(action: { withAnimation(.easeInOut(duration: 0.2)) { isBarCollapsed = true } }) {
                        Image(systemName: "chevron.up")
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color(.systemBackground))

                if isLoading {
                    ProgressView(value: progress)
                        .progressViewStyle(.linear)
                }
            }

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
                        visible: hintsVisible
                    )
                }

                // Minimalist 3pt Eval Bar along the left edge
                if !isStealth {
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
                }

                if isBarCollapsed && !isStealth {
                    VStack {
                        Spacer()
                        HStack(spacing: 6) {
                            Text(evalText)
                                .font(.caption2.monospacedDigit().bold())
                                .padding(.horizontal, 7)
                                .padding(.vertical, 5)
                                .background(.ultraThinMaterial)
                                .clipShape(Capsule())
                            Button(action: { hintsVisible.toggle() }) {
                                Image(systemName: hintsVisible ? "eye" : "eye.slash")
                                    .font(.caption)
                                    .padding(8)
                                    .background(.ultraThinMaterial)
                                    .clipShape(Circle())
                            }
                            Button(action: { menuTrigger += 1 }) {
                                Image(systemName: "slider.horizontal.3")
                                    .font(.caption)
                                    .padding(8)
                                    .background(.ultraThinMaterial)
                                    .clipShape(Circle())
                            }
                            Button(action: { withAnimation(.easeInOut(duration: 0.2)) { isBarCollapsed = false } }) {
                                Image(systemName: "chevron.down")
                                    .font(.caption)
                                    .padding(8)
                                    .background(.ultraThinMaterial)
                                    .clipShape(Circle())
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    .padding(.trailing, 10)
                    .padding(.bottom, 62)
                }

                // Invisible stealth toggle: bottom-right corner, no visuals.
                // While stealth is on it becomes a faint dot, so there is
                // always a way back out (the menu row can hide that dot).
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Color.clear
                            .frame(width: 48, height: 48)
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
            .ignoresSafeArea(edges: .bottom)
        }
    }
}
