<div align="center">
  <img src="extension/icons/128.png" width="64" alt="">
  <h1>AudioFlow</h1>
  <p><strong>Pause your music when a video starts. Pick up where you left off when it stops.</strong></p>
  <p>For desktop Chrome and Brave · No account or build required</p>
  <p><a href="#install">Install</a> · <a href="#controls">Controls</a> · <a href="#troubleshooting">Troubleshooting</a> · <a href="#privacy">Privacy</a></p>
</div>

Play a playlist on **Spotify Web Player**, **YouTube Music**, or **SoundCloud**. Start a lecture in another tab and AudioFlow pauses your music. Pause the lecture and your playlist resumes after one second. Muted videos can keep scrolling without interrupting the music.

## Install

1. Near the top of this GitHub page, select **Code → Download ZIP**. Extract the ZIP and move the extracted folder somewhere permanent, such as Documents.
2. Open a new tab. Type `chrome://extensions` in Chrome or `brave://extensions` in Brave and press Enter.
3. Turn on **Developer mode** and click **Load unpacked**.
4. Inside the extracted project, select the **`extension`** folder. It contains [manifest.json](extension/manifest.json). Selecting the entire repository will cause a missing manifest error.
5. **Refresh your open music and video tabs.** For easy access, open the browser’s Extensions menu and pin AudioFlow.

Keep the folder in place. The browser reads the extension directly from it. If you downloaded a packaged AudioFlow ZIP from a release, extract it and select the folder containing `manifest.json` directly.

### Try it in 30 seconds

1. Start a song on [Spotify](https://open.spotify.com/), [YouTube Music](https://music.youtube.com/) or [SoundCloud](https://soundcloud.com/).
2. In another tab in the same browser profile, play an unmuted video. Your music should pause.
3. Pause the video. The music should come back after a second. A song you paused yourself stays paused.

## Controls

Open AudioFlow from the browser toolbar. **Auto-pause** is on by default.

| To do this | Choose |
| --- | --- |
| Let videos interrupt your music and resume it afterward | **Auto-pause** |
| Switch players manually without automatic resume | **One at a time**. Start a player to pause the others. |
| Use a different music website | Open that tab and select **Use this tab for music**. Select it again to undo. The choice ends when you reload or leave the page. |
| Change when your music returns | **Resume music** → **Right away**, a delay from 0.5 to 10 seconds, or **Never** |
| Skip just the next automatic resume | **Keep paused** while AudioFlow is holding your music |
| Exclude a supported player | Expand **Music sites** or **Included sites** and turn off that site |
| Switch between dark and light mode | Click the sun or moon next to the power switch. Dark is the default and your preference is saved locally. |

## Troubleshooting

- **Nothing happens after installation or an update.** Reload both tabs, check that AudioFlow is on and make sure the extension has site access to both pages.
- **An X video keeps playing over music.** Unmute the video and check its volume. In Auto-pause, only the music tab should be marked as music.
- **Music stays paused.** Check for other tabs still playing audio. Check **Resume music** and press Play in the music tab if the browser blocked automatic playback.
- **A player is missed.** AudioFlow works with browser media players. Desktop music apps, browser settings pages and some custom web players are outside its reach.

### Update or remove

For an update, replace the files in your existing `extension` folder with the new version, open the extensions page and click **Reload** on AudioFlow. Refresh open media tabs. Unpacked installations require manual updates.

To uninstall, click **Remove** on AudioFlow’s extension card. You can then delete the downloaded folder.

## Privacy

AudioFlow runs locally. It requests storage access and runs scripts on HTTP and HTTPS pages, including embedded frames, so it can detect and control playback across tabs. The browser may show a broad site-access warning for this reason.

Settings and the theme stay in your browser profile. Temporary playback state uses browser session storage. The extension does not record audio, send analytics or store page URLs or track titles in its playback history.

## Development

The [extension](extension/) folder is ready to load directly. See the [testing and packaging guide](docs/testing.md) to run the tests, build an installable ZIP or report a playback problem.

[MIT license](LICENSE)
