#!/bin/bash
# called by the emulator runner: bash tests/android.sh <api level>
node tests/android-test.js 2>&1 | tee "android-$1.log"
exit ${PIPESTATUS[0]}
