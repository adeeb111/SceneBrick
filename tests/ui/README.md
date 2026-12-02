UI checks in Chromium (the engine behind WebView2), with `mock.js` standing in for the Rust side.

    npm run build && (cd dist && python3 -m http.server 4173 &) && python3 tests/ui/run.py
