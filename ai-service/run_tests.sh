#!/usr/bin/env bash
# Run from the project root. Uses only the standard-library test runner (pytest also works if installed).
set -e
cd "$(dirname "$0")"
python3 -m unittest discover -s tests -t . -v
