# The sandbox for one evaluation: Node.js, the runner, and the compiler and simulator as WebAssembly. No shell, no package manager.
# Build it from grading-worker/dist/sandbox (npm run grading:build makes that folder). Started only by the supervisor, which adds the limits.
FROM gcr.io/distroless/nodejs22-debian12@sha256:8a3e96fe3345b5d83ecec2066e7c498139a02a6d1214e4f6c39f9ce359f3f5bc
COPY runner.mjs /app/runner.mjs
COPY engine /app/engine
USER 65532:65532
WORKDIR /app
# Node's own permissions, inside the container's: it may read /app and start threads. No writing, no child processes, no native add-ons.
ENTRYPOINT ["/nodejs/bin/node", "--permission", "--allow-fs-read=/app/", "--allow-worker", "--no-warnings", "/app/runner.mjs"]
