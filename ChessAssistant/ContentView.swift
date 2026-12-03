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

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("ChessAssistant")
                    .font(.headline)
                Text(engineReady ? "SF: OK" : "SF: ...")
                    .font(.caption2)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(engineReady ? Color.green.opacity(0.25) : Color.orange.opacity(0.25))
                    .foregroundColor(engineReady ? .green : .orange)
                    .cornerRadius(4)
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
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
            .background(Color(.systemBackground))

            if isLoading {
                ProgressView(value: progress)
                    .progressViewStyle(.linear)
            }

            if let errorText {
                Text(errorText)
                    .font(.caption)
                    .foregroundColor(.white)
                    .padding(8)
                    .frame(maxWidth: .infinity)
                    .background(Color.red)
            }

            ZStack {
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
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea(edges: .bottom)
        }
    }
}
