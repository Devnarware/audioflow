# AudioFlow playback review

**9.4 / 10** on 14 December 2026. Functionality earned **7.05 / 7.50** and UI/UX earned **2.35 / 2.50**. The previous rating was 8.4. The rating reflects observed behavior and remaining gaps. All 66 automated tests passed after the SoundCloud change. The attached test log is separate from the live observations below.

## Chrome results

I used the existing AudioFlow Temporary Test profile on macOS and verified the unpacked extension path before reloading. Evidence came from the player controls, elapsed time, Chrome audio indicators and the installed popup. I did not record system audio. No build was published.

| Check | What happened |
|---|---|
| Local audio check | The standalone file played two local audio elements and reported 1.02 seconds for a one-second resume delay. This checks the audio elements with simulated tab messaging. |
| YouTube Music and a Java lecture | A public song paused when [the course](https://www.youtube.com/watch?v=grEKMHGYyns) played. After pausing the lecture, the song advanced from 0:31 to 0:36. No popup action was needed. |
| Closing the lesson | On the final build, the track was paused at 0:12, then advanced to 0:13 after closing the playing lecture. |
| Two foreground players | Pausing the lecture while the [second video](https://media.w3.org/2010/05/sintel/trailer.mp4) remained active kept the song paused at 0:44. It advanced to 0:52 after the last video stopped. |
| User choices | Keep music paused held at 0:14. Manually pausing before another interruption held at 0:15. Muted playback left music playing. Unmuting paused it. |
| One at a time | Starting the video paused the song. Manually restarting the song paused the video. The popup showed one player active. |
| Spotify preview | The original version missed a [public single-track Spotify preview](https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT). After the fix, playback was detected, the video paused the preview and stopping the video resumed it. The player changed from Pause to Play and back to Pause, and Chrome reported audio again. |
| Spotify Web Player | The full-track player requested an account. This remains unverified. Preview playback and full-track playback can use different controls. |
| SoundCloud | Added as an enabled-by-default music source. Native audio pause and resume passed the extension test harness. A live SoundCloud browser test is still needed. |
| Popup | Checked the installed dark popup, switched modes, marked and unmarked a tab, and expanded the site controls with Tab and Space. No error button appeared on Chrome’s extension card during the final check. |

## Score breakdown

| Area | Earned | Possible | Reason |
|---|---:|---:|---|
| Pause and resume | 2.00 | 2.00 | Real playback and timing checks passed. The 100-cycle simulation made 75 pauses and 75 resumes, leaving 25 manually paused cycles alone. |
| Player choice | 1.35 | 1.50 | Switching back and forth worked in Chrome. Deducted 0.15 because rapid site-driven restarts and user input can still be difficult to distinguish. |
| Recovery | 1.15 | 1.25 | Closing the lecture worked live. Simulated worker restart, cached navigation, rejection and cancellation passed. Deducted 0.10 because losing contact with a player can require a manual restart. |
| Settings and privacy | 1.00 | 1.00 | Settings persisted across reloads. The session excludes page and track URLs. The extension uses content scripts on HTTP and HTTPS pages. |
| Configuration and service detection | 0.75 | 0.75 | The unpacked extension loaded from the correct path. Host matching and icon tests passed. Ordinary YouTube stayed separate from YouTube Music. |
| Browser and services | 0.80 | 1.00 | Awarded 0.40 for Chrome, 0.30 for live YouTube Music and 0.10 for the Spotify preview. Deducted 0.20 for full Spotify playback pending sign-in. |
| Clicks for common actions | 1.00 | 1.00 | Automatic pause and resume took no clicks. Marking, cancellation and mode changes took one action each in the popup. |
| Clarity | 0.70 | 0.75 | Corrected a stale status after a mode change and verified it live. Deducted 0.05 because first-time users have not tested the wording. |
| Visuals and accessibility | 0.65 | 0.75 | Both color palettes passed contrast tests. Verified the dark popup and basic keyboard control. Deducted 0.10 for light-theme rendering, high zoom and screen-reader checks still outstanding. |

## Fixes from the live run

- The popup now distinguishes a pause caused by One at a time from a music pause. Repeating the original sequence displayed “Music tab ready” and left the player paused.
- Spotify now has a fallback when there is no attached active media player. It checks the primary Play or Pause control on the top-level Spotify tab and verifies the change. The single-track preview can show two matching controls when paused. It clicks only the original. The fallback expects English labels and a recognizable track. Full tracks, other languages and third-party embedded players need separate testing.

## Changes after testing

- A new music selection replaces an earlier pending resume, including during the delay. Music players already running together before the same interruption retain their individual holds.
- A failed pause can recover on a later lesson. The same interruption cannot start a retry loop.
- A new trusted gesture can switch players immediately in One at a time. Only that mode briefly listens after a pause, for up to 750 ms. It does not read key values.
- A departing lesson can release its hold when entering the back-forward cache. Stale departures cannot delete a replacement document.
- In a simulated 22-tab session with two media tabs, resume checks fell from 22 to 2. All frames in those two tabs were still checked.
- SoundCloud is now recognized as a music source and has a switch in Music sites. Its native HTML audio path passes automated pause and resume tests. The live site has not yet been checked.
- The popup combines delay and Never in one menu. Music sites contains the less-used service switches. Keep music paused affects only the current interruption.
- The enabled switch was below 3:1 contrast on the dark background. Both palettes now pass the automated control and text contrast checks.

## Repeatable checks

Run `npm test` from the audioflow directory with Node.js 18 or newer. The test suite uses built-in modules and needs no package installation. The saved results accompany this review. The tests cover code paths and simulated browser interactions. They do not record desktop audio or require screen sharing.

Run `npm run check:offline` to rebuild AudioFlow-Check.html. The standalone version uses the popup, observer and worker code with two local HTML audio elements. It simulates tab identity, storage and extension messaging. Opening the file and selecting Run playback check plays two brief quiet tones, then stops both. Chrome measured 1.02 s for the one-second test during this review. The rebuilt file also passed its simulated check. The live service tests used the installed extension.

## Remaining checks

Test a full signed-in Spotify track against the same lecture, including manual pause and a track change. Check a first-time user’s ability to find the controls, both color themes at increased zoom, and keyboard and screen-reader feedback. Check rapid site-driven restarts and recovery after a tab becomes unavailable. The score should only change when there is evidence for the remaining points.

The test ended with all playback stopped, Pause music selected and a one-second delay. The existing temporary profile retains the unpacked build.
