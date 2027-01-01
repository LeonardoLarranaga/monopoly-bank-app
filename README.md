# monopoly-bank-app

A phone web app that replaces Monopoly paper money. Money moves by scanning QR codes.

`index.html` is the whole app. `apple-touch-icon.png` beside it is only the home screen icon.

## Put it online
Either host works. The camera needs the `https://` address.

**GitHub Pages** (the repository must be public on a free account)
1. `index.html` is already at the top level of this repository.
2. In Settings, Pages, choose "Deploy from a branch", then `main` and `/ (root)`.

**Netlify**
1. Copy `index.html` and `apple-touch-icon.png` into an empty folder.
2. Sign in and drag that folder onto https://app.netlify.com/drop

## Play
1. The banker chooses Bank, adds 2 to 8 names (tap "That's me" if also playing), sets the starting
   balance (M1,500 unless changed) and shows the join code.
2. Each player chooses Player, scans it and taps their name.
3. A code is for the player it names, and other phones refuse it. The bank's Pay and a player's
   Pay a player also offer Everyone: one code that each of the others scans once.
4. Pass GO pays M200 unless the banker changes it, at setup or later under Players & settings.
5. A phone plays a sound when money arrives, on top of any music playing. An iPhone set to
   silent stays silent.
6. Made a code for the wrong person? "Cancel this code" takes it back, as long as it hasn't been scanned.

The EN / ES switch in the banner sets each phone's language. Phones set to Spanish start in Spanish.

## Change it
Edit `src/app.html`, then run `node build.js` to rebuild `index.html`.
Text is in the `TEXT` table there, as English and Spanish pairs.
The sound is `sounds/received.mp3`; replace the file and rebuild to change it.
The logo is `logo.svg`, also built into the page.
The build inlines what is in `vendor/`: qrcode-generator (MIT), jsQR (Apache-2.0), the Oswald and
Inter fonts (SIL OFL) and Font Awesome icons (CC BY 4.0).

## Test it
`node test/e2e.js` plays a game across several browser sessions. It needs Node and
[Playwright](https://playwright.dev) with Chromium.
