# CalcNote Freedom

Notepad + calculator in one app. Write one calculation per line (`gopi 12+7`, `Milk 2 × 28`, `rent = 15000`), and you see each answer next to the line and the total at the bottom. It works fully offline, and your notes stay on your phone.

## 📱 Install on your Android phone

1. Open **[tinyurl.com/CalcNoteFreedom](https://tinyurl.com/CalcNoteFreedom)** (or [Releases → Latest](../../releases/latest)) on your phone.
2. Download the file `CalcNote-Freedom-….apk`.
3. Open it. If Android asks, allow **Install unknown apps**.
4. Future versions install **over** the old one, and your files are kept.

Every push to `main` builds a new APK automatically (see the **Actions** tab).

## ✨ Features

- **v5.0 – one tap for everybody, stronger team, safer money**
  - **Messages** – publish 30–100 entries and every customer gets his SMS by one tap: the phone works the list off by itself in the background (also when the app is closed), slowly enough for Android's own limit, with a result for every customer, a stop button, a daily limit and "only the failed ones again". Nothing is ever sent twice by itself. Every SMS fits into one message and carries a short link that always shows today's balance (with a **Pay** button). Ordinary WhatsApp does not let any app press *Send*, so there the chats open one after the other; who wants WhatsApp fully automatic can connect Meta's official WhatsApp Business Platform (*Settings → Khata book → WhatsApp apne aap*).
  - **Khata** – *Vasooli* list (who owes since when, oldest first), promises ("wada" – on that day the name stands on top), udhaar limit per customer, *Din ka hisaab* (udhaar, cash and UPI of a day), *Khata jaanch* (double entries, one person with two khate, missing numbers), joining two khate, recycle bin, older copies of the khata to go back to.
  - **Publishing** – a name that only looks like somebody's name is asked, never guessed; double entries, amounts that look wrong and a crossed udhaar limit have to be confirmed; what changed on another phone while the list was open is never posted twice.
  - **Worker** – own page with today's collections, cash in hand, promises and receipts for the customer; the owner sees per worker what he took, how much cash he still has, and every line he changed or deleted. A worker phone without khata permission only receives names, never numbers or balances.
  - **Security** – PIN of 4–8 digits (PBKDF2) with waiting time after wrong tries, fingerprint / phone lock, no screenshots (switch), locked worker phone after 7 days without contact, stricter server rules, emergency code for a lost owner phone, updates are checked against their SHA-256 before they are installed.
  - **Sync** – rewritten: transactions instead of overwriting, two phones in the same note are joined line by line, one thing that cannot be sent no longer holds up the rest, and the app says so when something is not on the server yet.
- **Team / multi-device (v4.1)** – one account on many phones. The owner taps *Settings → Team / Multi-device → Team banayein*; notes, tabs and the khata go to the owner's own Firebase project (`calcnote-team`). For every worker the owner makes an 8-letter code (e.g. `K7M2-QX9P`, also as QR / WhatsApp) with that worker's own 26 on/off permissions. On the worker's phone: *Code se judein* → the shop's notes and khata appear, the phone works offline and syncs when the internet is back, permission changes apply at once, and the owner can remove a phone any time (its own old data comes back). The owner can also join a second phone with an owner code. **v4.3/4.4:** every worker's notes stay his own (others never see them; the owner sees them grouped by worker and publishes them together). Workers see the khata (customers, balances – switchable per worker) and tap *Mile ₹* to record a collection: it goes into the worker's own "Vasooli <date>" note, never straight into the khata – the owner ✓-publishes it. **v4.5:** every WhatsApp message (entry, publish, reminder) carries a small payment photo – amount due, the entries, a UPI QR with the amount filled in, the UPI ID and the shop name (Settings → Khata: *WhatsApp par amount + QR wali photo*); the khata page has a *QR photo* button to share it by hand. Cloud rules: `firestore.rules`; tests: `tests/team-test.js` (owner + 2 phones on an in-memory Firestore).

- **v4.0 – professional look** – one calm design across the app (brand blue from the icon, line icons instead of emoji, light settings pages, proper dark mode), faster typing in very long notes (the calculation restarts just above the edited line), long khata lists load in parts.
- **Edit / delete any khata entry** – also entries that came from a note (that note line is then marked ⊘ / ✓ and is never published again), long-press to select many and delete together (with Undo), "Delete ki gayi entries" to bring one back, and **Naye sire se shuru** – the owner can clear the whole khata in one go (carry balances forward as opening balance, or everything to zero, or remove the khata too), with a full copy kept for "Reset wapas lein".
- **Bank-style statement PDF** – header strip, party statement title, phone and period, a box with Opening balance / Total Debit / Total Credit / Net balance (Dr / Cr), entries table with tinted Debit and Credit columns and running balance, Grand Total, UPI QR and "Report Generated" footer. The khata picture and the note PDF use the same layout.

- **Worker mode** – hand the phone to a worker: owner PIN (+ recovery code), 26 permissions you switch on/off (new entries, changing old lines, notes, tabs, khata, balances, publish, messages, manual entries, undo, reports, history, recycle bin, backup, settings…), old lines locked, every entry remembers who made it, activity log of what the worker did or tried.

- **PDF** – any note (one tab or all tabs) and any khata report as an A4 PDF; "Sabka baaki" PDF. **Customer link** – every SMS / WhatsApp can carry a link: the customer sees their whole hisaab, a **Pay** button (PhonePe / GPay / Paytm / any UPI) and a UPI QR. The data travels inside the link (after #), nothing is stored on a server; the page is `docs/k/` (needs GitHub Pages on). UPI QR also on khata pictures and PDFs.

- **Google Drive backup** – choose "Drive" once in Android's Save screen; the app rewrites that backup file automatically (every few hours when changed, and when you leave the app). Notes, tabs and khata are all in it. New phone: install → "Wapas laayein" → pick the file. An empty phone never overwrites a good backup.

- **Khata book** – names in your notes (`gopi 12+7`) go into each person's khata. New names show ⚠ with one-tap "create khata". Nothing is posted until you press **📤 Publish**; then only the changes go in and an SMS (straight from your SIM) or WhatsApp message goes to each person. Every tab has its own reason (Udhaar, Jama, Nagad, Cash sale, Kharcha or your own) and formula (`x*120`, `x/2`, `x+10`…); `#jama` at the end of a line changes one line's reason. Khatabook-style screens: balances, entries with running balance, reports with picture / text share, reminders.
- **One-tap publish for everybody** – "Sabko: SMS / WhatsApp", all new names get a khata in one go, undo the last publish, notes with unpublished entries are listed in the khata book, remind everybody who owes money, UPI ID in messages, daily automatic backup on the phone (last 7 days).

- **Sheet tabs like Excel** – many tabs inside one file at the bottom; slide the tab bar, swipe the note left/right to change tab, long-press a tab to drag it, tap the active tab for rename / colour / duplicate / delete (with undo), ▦ shows all tabs with search and the grand total.

| | |
|---|---|
| **Smart lines** | `name 13+27`, `Milk 2 × 28`, `Rent: ₹5,000`, `2500 + 18%`, `18% of 2500`, `rent = 15000` → `rent * 12`, `line2 + line3`, `ans / 2`, `sum`, `avg`, `// comment`, `5 km to mile`, scientific functions |
| **Editing like any notes app** | Long-press select / copy / paste across lines, keyboard word suggestions, name suggestions from earlier entries, sum of selected lines, Copy all (lines / results / WhatsApp table / report) |
| **Dates & folders** | New files start with today's date, a new day adds its date automatically, tap 📅 to change a date · folders, pin, sort, recycle bin (30 days) |
| **Update inside the app** | Settings → Check for update downloads and installs the newest APK |
| **Editing** | Undo/redo, Enter splits a line, Backspace joins lines, paste many lines at once, line menu (move / duplicate / delete) |
| **Keypad** | 123 keypad, scientific ƒ(x) tab, **★ Keys tab with your own buttons** (long-press a key to edit it) |
| **Total** | Sum, Average, Min, Max, Count, Manual or your own formula (`total * 1.18`) |
| **Files** | Many files, search, rename, duplicate, delete, "Save file" dialog |
| **Share** | Bold, sharp table image (auto 1–4 columns so 100 entries fit), WhatsApp table text, CSV, backup/restore with folders |
| **Custom** | Every feature can be switched on/off, and the toolbar and sidebar buttons can be chosen and reordered. You can also set the theme (light/dark/black), accent colour, operator colour, font, italic, font size, result column (width, left/right, divider), number format (1,00,000 / 100,000 / 100.000), decimal places, your own functions and constants (`gst(x) = x * 1.18`), and custom CSS |
| **Security** | PIN app lock, fingerprint, no screenshots |

## 🛠 Make your own changes

The app is `src/index.html` plus the modules in `src/*.js`; the build puts everything into one page. Edit it (or ask Claude to) on a `dev/…` branch: GitHub then runs all checks without releasing anything. A push to `main` builds and releases a new APK.

```bash
npm install
npm run build        # src/index.html → docs/ (web app)
npm test             # automatic tests (needs: npx playwright install chromium)
npm run sync         # build + copy into the Android project
```

### Build by hand, with options
**Actions → Build Android APK → Run workflow**. You can choose:
- APK type: `release` or `debug`
- the version name
- whether to publish it on the Releases page
- whether to run the tests first

### Use as a website too (optional)
Go to **Settings → Pages**, choose Source **Deploy from a branch**, set Branch **main** and folder **/docs**, and save. The app then opens at `https://mahi85180.github.io/calcnote-freedom/` and works offline after the first visit.

### Signing key
Releases are signed with a private key that is in this repository only in encrypted form (`android/signing/release.p12.gpg`); the password is the repository secret `SIGNING_PASSWORD`. **Keep the password and the secret** – without them no update can be installed over the app any more. The old key `android/app/calcnote-freedom.keystore` is public; `android/signing/lineage` hands over from it to the private one, so updates install normally, and Android 9 and newer refuse anything signed only with the old key afterwards. Android 7 and 8 cannot change keys. See `scripts/sign.sh`.

## Checks

| | |
|---|---|
| `npm test` | the app in a browser: notes, khata, publishing, messages, worker mode, team sync with random edits on several phones |
| `tests/rules-test.js` | `firestore.rules` on the Firestore emulator (who may read / write what) |
| `tests/live-test.js` | the real Firebase SDK against the emulators |
| `tests/android-test.js` | real Android 10–16 (emulators): update over the old release, SMS in the background, app killed half way, stop, permissions, update file |

All of them run on GitHub for every push to a `dev/…` branch (`.github/workflows/check.yml`); logs and pictures land on the branch `ci-check`.

`firestore.rules` is not deployed by GitHub: paste it into the Firebase console (*Firestore → Rules → Publish*) or run `firebase deploy --only firestore:rules`.

## Project layout
```
src/index.html              page, notes, calculator, storage, lock
src/khata.js                khata book, publishing          src/send.js      messages, live customer page, WhatsApp
src/vasooli.js              vasooli, day page, check-up     src/pdf.js       PDFs, pictures, QR
src/team.js                 sync with Firebase              src/staff.js     worker page, cash, activity
src/worker.js, guard.js     worker mode, phone protections  src/backup.js    Google Drive backup
src/khata-view.html         the page a customer opens       firestore.rules  server rules
scripts/build.js            builds docs/ (inlines everything, PWA files)
docs/                       built web app (also used by the Android app)
android/                    Android (Capacitor) project, native parts in Java
vendor/                     Firebase SDK bundle (how to rebuild: vendor/README.md)
.github/workflows/          check.yml (dev branches) · android.yml (main: test → APK → release)
```

Licenses: math.js (Apache-2.0), Capacitor (MIT). This app: MIT.
