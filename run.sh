#!/usr/bin/env bash
# One command: install deps (first run), build the UI, boot every A2A team + the relay.
#   ./run.sh                      mock brain, $0
#   BRAIN=ollama ./run.sh         local model via Ollama, $0
#   BRAIN=anthropic ./run.sh      Claude Haiku 5.5 (needs ANTHROPIC_API_KEY or `ant auth login`)
# The brain can also be switched per run from the UI.
set -euo pipefail
cd "$(dirname "$0")"

command -v uv >/dev/null || { echo "Install uv: https://docs.astral.sh/uv/"; exit 1; }
command -v npm >/dev/null || { echo "Install Node.js 20+"; exit 1; }

(cd backend && uv sync --quiet)
if [ ! -d frontend/node_modules ]; then (cd frontend && npm install --silent); fi
(cd frontend && npm run build --silent >/dev/null)

echo "Booting Product (LangGraph) · Engineering (CrewAI) · QA (LlamaIndex) + relay…"
echo "Open http://127.0.0.1:8700 when the teams report online."
cd backend && exec uv run python -m a2a_teams.relay
