// ChessAssistant/ContentView.swift
import SwiftUI

struct ContentView: View {
    @State private var reloadTrigger = 0
    @State private var isLoading = true
    @State private var errorText: String?

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text("ChessAssistant")
                    .font(.headline)
                if isLoading {
                    ProgressView()
                        .scaleEffect(0.8)
                }
                Spacer()
                Button(action: { reloadTrigger += 1 }) {
                    Image(systemName: "arrow.clockwise")
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
            .background(Color(.systemBackground))

            if let errorText {
                Text(errorText)
                    .font(.caption)
                    .foregroundColor(.white)
                    .padding(8)
                    .frame(maxWidth: .infinity)
                    .background(Color.red)
            }

            WebView(
                url: URL(string: "https://www.chess.com/")!,
                isLoading: $isLoading,
                errorText: $errorText,
                reloadTrigger: reloadTrigger
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea(edges: .bottom)
        }
    }
}
