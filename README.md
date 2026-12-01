# Driver Alert: phone app (PWA)

Drowsiness and distraction alert that runs **on the phone**: the phone camera watches the
driver, detection happens on the phone, and alerts (alarm, voice, vibration) start immediately.
If the driver does not respond, an emergency screen opens with the real GPS location and
one-tap SMS / WhatsApp / Call buttons (and an optional automatic Telegram message).

It is a PWA (installable web app). It installs on Android like a normal app, and it can also be
turned into an `.apk` (see step 4).

## What the app does

| Feature | How |
|---|---|
| Face tracking | MediaPipe Face Landmarker (runs on the phone, no video leaves it) |
| Drowsiness | Eyes closed for 1.5 s (EAR) |
| Tired | PERCLOS: eyes closed 20% or more of the last minute |
| Yawning | Mouth wide open for 1.2 s (MAR) |
| Head down / looking away | Nose position compared with the calibrated "looking at road" position |
| Calibration | First 6 seconds: learns this driver's eyes and sitting position |
| Alerts | Level 1 soft beep, level 2 loud alarm + voice + vibration, level 3 emergency screen |
| Emergency | Real GPS, SMS / WhatsApp / Call buttons, optional Telegram (automatic) |
| History | Saved on the phone, CSV download |
| Low light warning | Shown when the camera image is too dark |
| Works offline | After the first visit (service worker) |
| Demo | Settings > Simulate buttons run the whole chain without a face |

## 1. Try it on the laptop first

In this folder:
```
python -m http.server 8000
```
Open `http://localhost:8000` in Chrome. (`localhost` is allowed to use the camera.)
Tap **Start monitoring** and allow the camera.

The first time, the face model (about 4 MB) downloads from Google, so internet is needed once.

## 2. Put it online (needed for the phone: the camera only works on https)

The easiest free way is GitHub Pages.

1. Create a **new repository** on GitHub, for example `driver-alert-app`.
   It must be **Public**: GitHub Pages on a free account does not work for private repositories.
   Nothing secret is in this app (phone number and tokens are saved only on each phone).
2. Upload everything from this folder to the repository root (keep the folders `js`, `vendor`, `icons`).
   Easiest: **Add file > Upload files**, drag all files and folders in, **Commit changes**.
   (The `vendor/wasm` file is about 15 MB, which is fine for GitHub.)
3. Repository **Settings > Pages > Build and deployment**: Source = *Deploy from a branch*,
   Branch = `main`, folder = `/ (root)`, **Save**.
4. After 1 to 2 minutes the app is at `https://<your-username>.github.io/driver-alert-app/`.

## 3. Install on the phone (Android, Chrome)

1. Open that https link in Chrome on the phone.
2. Allow **camera** and **location** when asked.
3. Chrome menu (three dots) > **Add to Home screen / Install app**
   (or use the **Install app** button in Settings if it appears).
4. Open **Driver Alert** from the home screen.
5. Settings tab: enter the driver name and the emergency contact number, **Save**.
6. Monitor tab: **Start monitoring**. Look straight at the road for 6 seconds (calibration).

Mount the phone in a holder in front of the driver, at eye level, face fully visible,
screen on. Keep the app open in the foreground.

## 4. Make an .apk (optional)

1. Open https://www.pwabuilder.com and enter your app link from step 2.
2. Press **Package for stores > Android**, download the package, and install the `.apk` on the phone.
   (Keep the signing key file that PWABuilder gives you; you need it for future updates.)
3. Publishing on the Play Store needs a Google Play developer account (one-time fee).

The `.apk` is the same web app inside an Android shell. Everything above (camera, GPS, alerts) works the same.

## Emergency message: what to expect

* The phone does not allow a web app to send an SMS or WhatsApp silently.
  So the emergency screen shows **Send SMS**, **WhatsApp** and **Call** buttons with the message
  and the Google Maps location already filled in. Someone has to tap them.
* **Telegram is automatic** (no tap): Settings > Telegram bot token + chat id.
  Create a bot with `@BotFather` (search "BotFather" in Telegram) > `/newbot`, copy the token,
  send any message to your bot, then open
  `https://api.telegram.org/bot<TOKEN>/getUpdates` to read your chat id.
* One emergency message per minute at most.
* Use **Settings > Simulate drowsy** to test the whole flow. Test messages start with `[TEST]`.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css` | The screens |
| `js/detector.js` | Detection logic: EAR, MAR, PERCLOS, head pose, calibration, alert levels |
| `js/alerts.js` | Beep, voice, vibration |
| `js/notify.js` | GPS location, message, SMS / WhatsApp / Call links, Telegram |
| `js/store.js` | Settings and history saved on the phone |
| `js/synthetic.js` | Fake face landmarks for tests and the Simulate buttons |
| `js/app.js` | Connects camera, model, detector and screens |
| `vendor/` | MediaPipe Tasks Vision 1.2.3 (Apache-2.0, from npm `@mediapipe/tasks-vision`) |
| `manifest.webmanifest`, `sw.js`, `icons/` | Makes it installable and offline |
| `tests/test_logic.mjs` | Automatic tests (`node tests/test_logic.mjs`) |

If you edit any app file, change `VERSION` at the top of `sw.js` (for example to `driver-alert-v2`),
so phones pick up the new version.

**Offline face model (optional):** download
`https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`
and save it as `models/face_landmarker.task` in this folder. The app then uses it instead of downloading.

## Tuning (Settings tab)

* Eyes closed for (seconds): default 1.5
* Head down sensitivity: default 0.08 (lower = triggers sooner)
* Head turn sensitivity: default 0.14 (lower = triggers sooner)

## Limitations (say these in the PPT)

* The app must stay open with the screen on. If the screen locks or the app goes to the background,
  the browser stops the camera, so monitoring stops. (The app asks the phone to keep the screen awake.)
* Head pose is estimated from face points, so it is approximate. Thresholds can be tuned.
* Low light, sunglasses and a bad camera angle reduce accuracy.
* Emergency SMS / WhatsApp need one tap (phone restriction). Telegram is automatic.
* GPS is the phone's real GPS, but it needs location permission.
* Tested in a desktop browser with a test camera. Test on your own phone before the demo.
