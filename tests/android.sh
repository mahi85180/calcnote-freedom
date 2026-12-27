#!/bin/bash
# called by the emulator runner: bash tests/android.sh <api level>
node tests/android-test.js 2>&1 | tee "android-$1.log"
R=${PIPESTATUS[0]}
# the app now carries the new key: a "fake update" signed with the old, public key must be refused
X=$(adb install -r apk/oldkey.apk 2>&1); if echo "$X" | grep -q "INSTALL_FAILED_UPDATE_INCOMPATIBLE"; then echo "  ✓ a fake update signed with the old public key is refused"; else echo "  ✗ fake update with the old key: $X"; R=1; fi 2>&1 | tee -a "android-$1.log"
grep -q "✗ fake update" "android-$1.log" && R=1
exit $R
