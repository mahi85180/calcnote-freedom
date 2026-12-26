#!/bin/bash
# bash tests/release-check.sh <api>   (apk/old.apk = the release before, apk/new.apk = the newest one)
P=com.mahi85180.calcnotefreedom; O=out; mkdir -p $O; F=0
ok() { if [ "$1" = 0 ]; then echo "  ✓ $2"; else echo "  ✗ $2"; F=1; fi; }
shot() { adb exec-out screencap -p > "$O/r$A-$1.png"; }
text() { adb shell uiautomator dump /sdcard/u.xml > /dev/null 2>&1; adb shell cat /sdcard/u.xml; }
tap() { B=$(text | grep -oE "text=\"[^\"]*$1[^\"]*\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" | head -1 | grep -oE '[0-9]+,[0-9]+' | tr ',' ' ' | tr '\n' ' '); [ -n "$B" ] && set -- $B && adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); }
A=$1; adb shell settings put global hide_error_dialogs 1
adb install -r apk/old.apk | tail -1; adb shell am start -W -n $P/.MainActivity > /dev/null; sleep 14; tap "Baad mein"; sleep 2
adb shell input tap 270 980; sleep 3; adb shell input text "gopi%s512"; adb shell input keyevent 66; sleep 1; adb shell input text "suri%s34"; sleep 4; shot 1-old
adb shell input keyevent 3; sleep 3; adb shell dumpsys package $P | grep -E "versionName|versionCode" | head -2
adb install -r apk/new.apk | tail -1 | grep -q Success; ok $? "the newest release installs over the one before"
adb shell dumpsys package $P | grep -E "versionName|versionCode" | head -2
adb logcat -c; adb shell am start -W -n $P/.MainActivity > /dev/null; sleep 16; shot 2-new; T=$(text); echo "$T" | grep -q "gopi 512" && echo "$T" | grep -q "suri 34"; ok $? "the lines typed before are there"
[ -n "$(adb shell pidof $P)" ]; ok $? "the app is running"
adb shell am force-stop $P; sleep 1; adb shell am start -W -n $P/.MainActivity > /dev/null; sleep 9; shot 3-again; text | grep -q "gopi 512"; ok $? "also after closing and opening it again"
adb logcat -d | grep -E "FATAL EXCEPTION|Fatal signal" | grep -v "u0_a.*google" | head -3 > $O/r$A-fatal.txt; ! grep -q "$P" $O/r$A-fatal.txt; ok $? "no crash"
exit $F
