#!/bin/bash
# bash tests/release-check.sh <api>   (apk/old.apk = the release before, apk/new.apk = the newest one)
P=com.mahi85180.calcnotefreedom; A=$1; O=out; mkdir -p $O; F=0
ok() { if [ "$1" = 0 ]; then echo "  ✓ $2"; else echo "  ✗ $2"; F=1; fi; }
shot() { adb exec-out screencap -p > "$O/r$A-$1.png"; }
text() { adb shell uiautomator dump /sdcard/u.xml > /dev/null 2>&1; adb shell cat /sdcard/u.xml; }
tap() { local B; B=$(text | grep -oE "text=\"[^\"]*$1[^\"]*\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" | head -1 | grep -oE '\[[0-9]+,[0-9]+\]' | tr -d '[]' | tr ',\n' '  '); [ -z "$B" ] && return 1; set -- $B; adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); }
# is the app still up, second by second?  If not: who closed it?
watch() {
  local i; for i in $(seq 1 "$1"); do
    if [ -z "$(adb shell pidof $P)" ]; then
      echo "      gone after $i s"; adb logcat -b all -d -v time > "$O/r$A-$2-log.txt"
      grep -E "$P" "$O/r$A-$2-log.txt" | grep -iE "kill|died|force|crash|death|stop|finish|exit|anr|replaced" | tail -14 | cut -c1-300 | sed 's/^/      /'
      grep -iE "system_server|SurfaceFlinger|Zygote|lowmemorykiller|FATAL|Fatal signal|watchdog" "$O/r$A-$2-log.txt" | grep -iE "kill|died|exit|crash|signal|restart|FATAL|watchdog" | tail -10 | cut -c1-260 | sed 's/^/      /'; return 1
    fi; sleep 1; done; return 0
}
adb shell settings put global hide_error_dialogs 1
for N in 1 2 3; do
  echo "[$A] round $N"; adb uninstall $P > /dev/null 2>&1; adb install -r apk/old.apk | tail -1; adb shell am start -W -n $P/.MainActivity > /dev/null; sleep 12; tap "Naya shuru karein" && sleep 2; tap "Baad mein"; sleep 3
  for K in 1 2 3; do adb shell input tap 300 1000; sleep 3; adb shell input text "gopi%s512"; adb shell input keyevent 66; sleep 1; adb shell input text "suri%s34"; sleep 4; text | grep -q "gopi 512" && break; done; shot "$N-1-old"
  adb shell input keyevent 3; sleep 3; adb logcat -b all -c
  adb install -r apk/new.apk | tail -1 | grep -q Success; ok $? "the newest release installs over the one before: $(adb shell dumpsys package $P | grep -oE 'versionName=[0-9.]+' | head -1)"
  adb shell am start -W -n $P/.MainActivity > /dev/null; watch 22 "$N"; ok $? "the app stays open after the update"; shot "$N-2-new"
  adb shell am start -W -n $P/.MainActivity > /dev/null; sleep 5; shot "$N-3-again"      # look at the pictures: the lines typed into the old version must be there
done
if [ -f apk/fake.apk ]; then adb install -r apk/fake.apk 2>&1 | grep -q INSTALL_FAILED_UPDATE_INCOMPATIBLE; ok $? "a fake update signed with the old public key is refused"; fi
exit $F
