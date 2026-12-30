#!/usr/bin/env bash
# キョクセン, on this computer only: http://localhost:8720
cd "$(dirname "$0")"
exec .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8720 "$@"
