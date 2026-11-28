# Recording kit

A web page for recording short Mandarin phrases and for rating recordings. It is plain HTML, CSS and JavaScript: no build step, no server code, no tracking.

Open it at <RECORDING_LINK> (a GitHub Pages address that ends in `/`). Use a current browser with a microphone; the page needs HTTPS, or `localhost` when run on your own computer.

- Record: open `<RECORDING_LINK>?plan=sessions/<name>.csv`, or choose the plan CSV on the first screen. The page records one item at a time and finishes with a zip file you send back.
- Label: open `<RECORDING_LINK>?mode=label` (or the Label tab) and choose the batch zip you were given. The page saves a labels file you send back.

Privacy: the page sends nothing anywhere. It makes no network requests except for its own files, and a Content-Security-Policy in `index.html` makes the browser refuse any other address. Recordings and ratings stay in your browser until you export them yourself.

The files are served exactly as they are in this folder.

Files
- `index.html`, `js/app.js`: landing screen and mode switch.
- `js/record-ui.js`, `js/export-ui.js`, `js/label-ui.js`: the screens.
- `js/capture.js`, `js/recorder-worklet.js`: microphone capture with no automatic gain, echo or noise processing, saved as mono WAV; `js/capture-status.js`: the countdown, microphone line and version line the two pages show.
- `js/wav.js`, `levels.js`, `csv.js`, `plan.js`, `reference-index.js`, `manifest.js`, `export.js`, `batch.js`, `labels.js`, `fixture.js`, `warmup.js` (the 30 s warm-up gate), `browser.js`, `sha256.js`: pure helper modules.
- `fixture.html`: a tone-generator page that checks the browser applies no automatic gain control.
- `vendor/jszip-3.10.1.min.js`: the zip library (MIT; licence in `vendor/JSZIP-LICENSE.txt`).
- `js/version.js`: the tool version, written into every export.
