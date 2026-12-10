#!/usr/bin/env bash
set -euo pipefail
output=$(realpath "$1")
cd source
required=(qa/test08.cjs qa/test09.cjs qa/testTouch.cjs qa/testStructure.cjs qa/testOpeningGate.cjs qa/testModelLayout.cjs qa/test-supervision.cjs qa/test15.cjs qa/test16.cjs qa/test17.cjs qa/test18.cjs qa/test19.cjs)
extras=(qa/test-display-mode.cjs qa/test-motion-timing.cjs qa/test-team-display.cjs)
node --test --test-reporter=tap "${required[@]}" | tee "$output/required.log"
grep -Fxq '# pass 104' "$output/required.log"
node --test --test-reporter=tap "${required[@]}" "${extras[@]}" | tee "$output/expanded.log"
grep -Fxq '# pass 113' "$output/expanded.log"

node --test --test-reporter=tap qa/test22.cjs qa/test22-integration.cjs | tee "$output/s22-static.log"
grep -Fxq '# pass 4' "$output/s22-static.log"
