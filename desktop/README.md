# Chip Lab for macOS

Phase 1 of the Mac app: a proof, not the product. It is a Tauri 2 window that runs the website's own compiler,
simulator and synthesis code and engine files, all packed inside the app.

- `proof/`: the page that runs the checks.
- `src-tauri/`: the Rust side. One command, no file, shell or network access for the page.
- `build-proof.mjs`: bundles the page, the three workers and the engine files into `dist/`.

From the repository root, on a Mac with Apple's Command Line Tools, Node 22 and Rust:

    npm ci
    node desktop/build-proof.mjs
    cd desktop && npx tauri build --bundles app

`.github/workflows/mac-proof.yml` does the same on GitHub's Apple Silicon and Intel Macs and runs the checks twice with
the network blocked. The build is only ad-hoc signed, so macOS warns before opening a downloaded copy.

The engines include GPL software: its licence and full source are inside the app, linked from the window.
