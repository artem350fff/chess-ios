// ChessAssistant/ContentView.swift
import SwiftUI

struct ContentView: View {
    @State private var reloadTrigger = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("ChessAssistant")
                    .font(.headline)
                Spacer()
                Button(action: { reloadTrigger.toggle() }) {
                    Image(systemName: "arrow.clockwise")
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
            .background(Color(.systemBackground))

            WebView(
                url: URL(string: "https://www.chess.com/")!,
                reloadTrigger: reloadTrigger
            )
            .ignoresSafeArea(edges: .bottom)
        }
    }
}
