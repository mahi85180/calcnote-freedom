#!/bin/bash
# The app's private signing key.  It exists only encrypted (android/signing/release.p12.gpg); the password is the GitHub secret SIGNING_PASSWORD.
#   sign.sh make <folder>                 makes a new key + the proof that the old (public) key hands over to it
#   sign.sh apk <in.apk> <out.apk> <folder>   signs: Android 9+ accepts only the new key from then on, Android 7/8 cannot change keys and sees the old one
set -euo pipefail; umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OLD="$ROOT/android/app/calcnote-freedom.keystore"
OLDPW=$(sed -nE 's/.*storePassword .*\?: "([^"]+)".*/\1/p' "$ROOT/android/app/build.gradle"); export OLDPW
AS=$(ls -d "$ANDROID_HOME"/build-tools/[0-9]* | grep -v rc | sort -V | tail -1)/apksigner
: "${SIGNING_PASSWORD:?the secret SIGNING_PASSWORD is missing}"; [ ${#SIGNING_PASSWORD} -ge 16 ] || { echo "SIGNING_PASSWORD is too short (16 characters or more)"; exit 1; }; export SIGNING_PASSWORD
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; export GNUPGHOME="$T/g"; mkdir -p "$GNUPGHOME"
crypt() { printf '%s' "$SIGNING_PASSWORD" | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 0 "$@"; }
o=(--ks "$OLD" --ks-key-alias calcnote --ks-pass env:OLDPW --key-pass env:OLDPW); n=(--ks "$T/k.p12" --ks-type PKCS12 --ks-key-alias release --ks-pass env:SIGNING_PASSWORD)
case "$1" in
make)
  D=$2; [ ! -e "$D/release.p12.gpg" ] || { echo "There is a key already – it is never replaced"; exit 1; }; mkdir -p "$D"
  keytool -genkeypair -storetype PKCS12 -keystore "$T/k.p12" -alias release -storepass:env SIGNING_PASSWORD -keyalg RSA -keysize 4096 -validity 18250 -dname "CN=CalcNote Freedom" 2> /dev/null
  "$AS" rotate --out "$D/lineage" --old-signer "${o[@]}" --new-signer "${n[@]}"
  crypt --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 -o "$D/release.p12.gpg" "$T/k.p12"
  keytool -exportcert -keystore "$T/k.p12" -alias release -storepass:env SIGNING_PASSWORD 2> /dev/null | sha256sum | cut -d' ' -f1 > "$D/cert.sha256"; chmod 644 "$D"/*; echo "new certificate $(cat "$D/cert.sha256")" ;;
apk)
  D=$4; crypt --decrypt -o "$T/k.p12" "$D/release.p12.gpg"
  "$AS" sign "${o[@]}" --next-signer "${n[@]}" --lineage "$D/lineage" --rotation-min-sdk-version 28 --v4-signing-enabled false --out "$3" "$2"
  for v in 28 30 33 36; do "$AS" verify --min-sdk-version $v --max-sdk-version $v --print-certs "$3" | grep -qi "$(cat "$D/cert.sha256")" || { echo "Android API $v does not see the new key"; exit 1; }; done
  "$AS" verify --min-sdk-version 24 --max-sdk-version 27 "$3"; echo "signed with the private key, good for Android 7 to 16" ;;
esac
