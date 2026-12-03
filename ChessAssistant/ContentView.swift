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
    @State private var autoActive = false
    @State private var debugStatus = ""
    @State private var isBarCollapsed = false

    var body: some View {
        VStack(spacing: 0) {
            if !isBarCollapsed {
                HStack(spacing: 8) {
                    Text("CA")
                        .font(.headline)
                    Text(engineReady ? "SF: OK" : "SF: ...")
                        .font(.caption2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(engineReady ? Color.green.opacity(0.25) : Color.orange.opacity(0.25))
                        .foregroundColor(engineReady ? .green : .orange)
                        .cornerRadius(4)
                    if !debugStatus.isEmpty {
                        Text(debugStatus)
                            .font(.caption2)
                            .foregroundColor(.secondary)
                            .lineLimit(1)
                    }
                    if let hs = hintState, !hs.arrows.isEmpty {
                        Text("H:\(hs.arrows.count)")
                            .font(.caption2)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(Color.teal.opacity(0.25))
                            .foregroundColor(.teal)
                            .cornerRadius(4)
                    }
                    if autoActive {
                        Text("A")
                            .font(.caption2.bold())
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(Color.blue.opacity(0.25))
                            .foregroundColor(.blue)
                            .cornerRadius(4)
                    }
                    if isLoading {
                        ProgressView()
                            .scaleEffect(0.8)
                    }
                    Spacer()
                    Button(action: { backTrigger += 1 }) {
                        Image(systemName: "chevron.left")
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
                .padding(.horizontal)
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
                    autoActive: $autoActive,
                    debugStatus: $debugStatus,
                    reloadTrigger: reloadTrigger,
                    menuTrigger: menuTrigger,
                    backTrigger: backTrigger
                )

                HintOverlayView(
                    hintState: hintState,
                    fromColorHex: fromColor,
                    toColorHex: toColor,
                    arrowColorHex: arrowColor
                )

                // Minimalist 3pt Eval Bar along the left edge
                GeometryReader { geo in
                    VStack(spacing: 0) {
                        Color.black.opacity(0.65)
                            .frame(height: geo.size.height * (1.0 - evalRatio))
                        Color.white.opacity(0.85)
                            .frame(height: geo.size.height * evalRatio)
                    }
                    .frame(width: 3)
                    .animation(.easeOut(duration: 0.25), value: evalRatio)
                }
                .allowsHitTesting(false)

                if isBarCollapsed {
                    HStack(spacing: 6) {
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
                    .padding(.top, 8)
                    .padding(.trailing, 10)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea(edges: .bottom)
        }
    }
}
