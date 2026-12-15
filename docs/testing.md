# Testing and packaging AudioFlow

For installation, follow the [README](../README.md#install). Contributors can work directly in the extension folder. There is no compilation step.

## Local checks

Use Node.js 18 or newer with npm and Python 3.9 or newer. Run these commands from the repository root. All scripts use standard libraries.

| Command | Purpose |
| --- | --- |
| `npm test` | Run automated tests of playback decisions, browser messaging, site controls, popup interactions and theme contrast. |
| `npm run check:offline` | Generate `AudioFlow-Check.html`. Open it and select **Run playback check** to test two quiet tones. Browser tab messaging is simulated. |
| `npm run fixture` | Start the local player lab at [127.0.0.1:8765](http://127.0.0.1:8765/). Use the installed extension to test separate tabs. Stop the server with Ctrl+C. |
| `npm run package` | Build a versioned ZIP in `dist/` with the manifest at the archive root. |

## Before a release

- Check that the versions in [package.json](../package.json) and [manifest.json](../extension/manifest.json) match. Run the automated tests and build a fresh ZIP.
- Extract the package to a clean directory. Load it unpacked in a separate test profile in Chrome and Brave. Refresh the media tabs.
- Test a song from each supported service against an unmuted video. Check pause, resume, manual pause, closing the video, and two simultaneous videos.
- Start a muted feed video. Unmute it, mute it again and check both playback modes. In **One at a time**, verify that a deliberate Play click can switch back.
- Check the theme after reopening the popup and verify that keyboard navigation reaches all controls.
- Attach the tested ZIP to the release. Include browser versions, known limitations and update instructions in the release notes.

## Reporting a problem

Include your browser and operating system versions, AudioFlow version, music service, other media site, selected mode, resume delay and exact steps to reproduce. Explain what happened and what you expected. Mention whether refreshing both tabs helped. Omit private URLs, account details and browsing history.
