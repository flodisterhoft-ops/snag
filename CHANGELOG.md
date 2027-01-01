# Changelog

Every published Snag update is recorded here. The same release notes are shown
inside Snag before an update is installed.

## 1.8.19 — 2026-12-31

- Fix: Instagram reels can be saved as MP4 again. Instagram now sends many reels as VP9 streams, which Snag only offered as MKV, and it no longer says what its ready-made MP4 file contains, so Snag left that file out. Snag now reads the file's header itself and offers it at its own quality, usually 720p: H.264 with sound, which plays everywhere.
- Instagram's other qualities, including 1080p, can be saved as MP4 too. Those hold VP9, which plays on Windows, Android and in VLC; iPhones, some TVs and editors may not open it. Hover over the format to see which codec you get.
- The same fix helps Facebook videos that were MKV only or showed no formats, and direct links to an MP4 file.
- Instagram videos show their length when you are not signed in. Trimming used to treat them as one minute long.
- A post with several videos shows all of them, in Snag and in Chrome: pick one, or save them all at once. This covers Instagram, X and web pages with more than one video. Photos in the same post are skipped.
- Fix: a second Instagram video from the same account was taken for the first one and never downloaded, because Instagram gives them all the same title. File names from Instagram now end with the video's ID.
- Fix: **Whole playlist** saves the whole playlist, each video in the quality you chose or the nearest it has. It used to save a single video into a folder called "NA". A link to a playlist opens within seconds instead of timing out, and canceling keeps the videos that are already finished.
- Portrait videos go by their usual names: a 1080 × 1920 reel is 1080p. Snag called it 1920p, and the Chrome extension 2K.
- Fix: on YouTube, Snag sometimes saved the volume-levelled copy of the sound. It now takes the original.
- Fix: the quick download window saved only the first of several audio languages.
- Chrome extension: the Snag button works on Instagram when you are signed in. It was missing in the feed and in the reels viewer, and sat on the wrong video in a post with several.
- Chrome extension: on X, the button on a post that quotes another one opens the video you clicked. It used to open the quoted video.

## 1.8.18 — 2026-12-26

- Snag and its Chrome extension can now download videos that have no audio track. If the source has sound, Snag still checks that the selected format can keep it.
- The picker recognizes a single direct MP4 or WebM on an HTML video page even when the site omits the resolution and codec.
- The Chrome extension pauses its search for videos in hidden tabs and on sites where you turned off the Snag button. It resumes when you return or turn the button back on.

## 1.8.17 — 2026-10-23

- Security: Snag no longer trusts eMudhra's emSign certificate authorities, some of whose keys were compromised. Until now an attacker on your network could have posed as GitHub to fake Snag's update check or hand Snag a fake update. The Node.js and Chromium built into Snag still trusted them, and Snag can't move to fixed versions until Electron ships them.

## 1.8.16 — 2026-10-23

- Security: Snag now includes yt-dlp 2026.10.21. Earlier versions bundled a yt-dlp that still trusted eMudhra's emSign certificate authority after some of its keys were compromised, so an attacker on your network could pose as YouTube or any other site and send yt-dlp altered data.

## 1.8.15 — 2026-09-29

- Chrome extension: videos that sites build from web components now get the download tab too. On Reddit the tab appears on videos in the feed and on post pages, and downloads that post rather than the feed page. The panel shows the post's title and preview while it reads the video.
- Chrome extension: download cards no longer cover YouTube's miniplayer, a chat bubble or anything else a page keeps in the bottom-right corner. They stack above it, or beside it when there is no room above, and move back to the corner once it is gone.
- Chrome extension: YouTube's miniplayer gets the download tab again. YouTube no longer puts the video's link in the miniplayer, so the tab never appeared there. Once the miniplayer moves on to the next video in a queue or through autoplay, the tab stays hidden rather than risk downloading the previous one. The panel opened from the miniplayer or from a channel's featured video now shows that video's title right away instead of "YouTube".

## 1.8.14 — 2026-09-29

- Chrome extension: the download button is now a tab attached to the video's top-right corner, following the player's rounded edge, instead of a circle floating over the picture. It is brighter while the pointer is over the video. When the player has its own buttons in that corner, the tab moves along the top edge next to them, or below them onto the right edge. Thumbnails get the same tab in their top-left corner.
- Chrome extension: the button no longer floats on top of the page's own menus and dialogs. When YouTube's Settings menu, the Share dialog, a cookie banner or any other pop-up covers its spot, it steps aside until the pop-up closes.
- Chrome extension: the switch that hides the button on a site is now a checkbox in the right-click menu, **Show the Snag button on this site**, that shows whether it is on. A site where it is off shows "off" on the Snag toolbar icon, and switching it shows a short note on the page, so a stray click can no longer make the button vanish without a trace. The switch now also covers videos embedded in that site.
- Chrome extension fixes:
  - **Try again** after a failed read really reads the video again, instead of showing the same error.
  - A video that takes long to read says so, instead of trying to start Snag or asking you to reload the page.
  - The button on YouTube's miniplayer and on a channel's featured video downloads that video, not the whole feed or channel.
  - Closing the panel by clicking somewhere else, such as YouTube's search box, no longer pulls the focus back to Snag's button.
  - While Snag is closed, the extension stops looking for it in the background every second. **Open Snag** reacts faster, and a download card no longer gives up after a single missed update.
  - Web pages can no longer start downloads by faking clicks on Snag's button or panel.

## 1.8.13 — 2026-09-29

- MP4 now means H.264 whenever the site has it, in Snag and in the Chrome panel. The recommended MP4 choice used to take the smallest stream, which on YouTube is AV1 even at 1080p, and many TVs, older Macs and video editors cannot open AV1. YouTube's 1440p and 4K only exist as AV1, and the hint now says so. MKV and WebM still take the smallest file.
- The format list shows YouTube's regular 1080p H.264 stream with its size, instead of an HLS copy whose size is unknown.
- Settings, the format picker and the Chrome panel no longer call WAV and FLAC lossless for downloads: they cannot add back quality the source never had. **Original** keeps a site's own audio with no re-encoding.
- Settings → Speed marks **Fast** as the recommended Connection boost; it already fills a gigabit line.

## 1.8.12 — 2026-09-29

- New **Convert** tab: drop local videos or audio files anywhere in the main window, choose a format, and convert with the bundled FFmpeg. Audio formats: MP3, M4A, WAV, FLAC, OGG, and Opus. Video formats: MP4, MKV, MOV, and WebM.
- Batch conversion includes progress, cancellation, retry, and buttons to open or locate results. Save beside each source or choose another folder. Originals and existing exports are preserved.
- Files whose streams already fit the chosen format are repacked instead of re-encoded: an H.264 MKV from OBS becomes an MP4 in seconds with no quality loss, and AAC audio becomes M4A the same way. Converted videos keep every audio track, so multi-language downloads keep their dubs.
- **Faster YouTube downloads.** YouTube videos now come down in several pieces at once, as set under Settings → Speed → Connection boost. Until now YouTube always used a single connection whatever the setting said. On a gigabit line a 4K video downloaded twice as fast (51 → 104 MB/s). If a piece keeps failing, the download now stops with an error instead of saving a file with a gap in it.
- The aria2 engine is no longer used for YouTube, which slowed it down to 3–12 MB/s. YouTube uses the built-in engine; other sites still go through aria2 when it is selected.
- Fix: the speed limit now holds on YouTube and streaming sites. Each parallel piece used to be limited on its own, so a 5 MB/s cap could run at 12 MB/s or more. While a limit is on, the built-in engine fetches one piece at a time.
- Fix: **Show in folder** said "Failed to open path", and Play, Share, Open when done and Share when done found no file, for videos whose names contain characters such as ｜, – or non-Latin letters. yt-dlp was reporting file names in the Windows code page with those characters missing; Snag now has it report them in UTF-8. For downloads saved before this fix, Show in folder finds the renamed file or opens the folder it was saved in.

## 1.8.11 — 2026-09-03

- Fix: a YouTube or other video page left open while Snag refreshed its Chrome extension no longer waits 40 seconds and incorrectly says the desktop app failed to start. The panel now explains that Snag was updated and offers a **Reload page** button; newly opened or refreshed pages continue connecting automatically.

## 1.8.10 — 2026-09-02

- Files you delete or move out of your downloads folder no longer sit in Snag's list pretending to be there. Snag checks the list against the disk when it starts and every time its window comes forward, and drops the finished downloads whose file is gone — the same thing that already happened when Snag deleted the file for you. A file that was only renamed is followed instead of dropped, and a folder Snag cannot reach at all (an unplugged drive, an offline network share) keeps its downloads in the list.
- Settings → Speed has a new "Speed is shown in" choice: MB/s (megabytes, the new default), Mbps (megabits, the number your internet plan is sold in), MiB/s (yt-dlp's own units) or both at once. It applies to the queue, the Chrome panel and the corner progress card, which used to be stuck showing MiB/s.
- The Chrome download card shows the size of the video next to "Downloading", and the finished size when it is saved.
- Sizes in the queue are written the same way everywhere ("354 MB") instead of repeating whichever unit yt-dlp or aria2 happened to print.

## 1.8.9 — 2026-09-02

- Fix: a Store app added under "Share with" (Blip, for example) showed a generic icon and could fail to start, because Windows blocks icon extraction and direct launches inside its WindowsApps folder. Snag now reads the app's own logo from its package and starts it through its execution alias.
- Queue cards show the size of the finished file on their third line (the real size on disk, so merged video and audio are counted together), and merged audio tracks are named in full ("English + German audio") on the Download page and in the Chrome panel. The "shares when done" note is gone.
- Deleting a downloaded file from the queue asks inline with two small Yes / No pills under the buttons instead of a system dialog.
- Chrome extension: quality rows with 60 fps and three containers keep their file size inside the panel, the Download button has room for its whole "1080p · MKV · 79.0 MB" line, and the share chooser lines up with the bottom of the panel, next to the Share button.

## 1.8.8 — 2026-09-02

- Chrome extension: hovering MP4, MKV, or WebM in the panel (and MP3, M4A, Opus, Original on the Audio tab) shows what each format is good for, and the recommended one carries a small green star, like in Settings.
- Chrome extension: the selected container chip is drawn with one clean outline; the sliding highlight that left uneven, doubled edges on the left and right is gone. The audio format pills use matching rounded corners.
- Chrome extension: the share chooser is a second card in the panel's style, level with the panel's top edge, instead of a small menu next to the Share button.

## 1.8.7 — 2026-09-02

- Queue cards read cleaner: the status word (Completed, Downloading, Paused, …) sits on the right above the buttons, and finished downloads no longer list the file path under the title; the "Show in folder" button's tooltip still shows where the file went.
- Chrome extension: the Share button in the panel opens a small chooser that slides out beside the panel (to the left when the panel sits at the window edge), listing Telegram, the Windows share panel, and your own apps with their logos, instead of a row of chips inside the panel.
- Settings: every format and engine option shows a short explanation the moment the pointer rests on it, and the recommended option (Built-in, MP4, MP3) carries a small green star inside its button instead of a caption above.
- Fix: the Windows share panel never opened from the Share buttons ("Windows could not open the Share panel for this file"); the helper script used a path command that Windows PowerShell 5.1 rejects. The message now also says when the file is gone or the file type has no Share entry.
- The share-app menu in the queue and on the Download page is no longer cut off at the bottom of the window or the list: it floats above everything and opens upward when there is no room below.
- Settings: the share apps are compact rows (logo, name, switch) with a centered "Add an app" button instead of wide cards with descriptions; "Recommended" is a green caption above the suggested download engine, video container, and audio format instead of a tag inside the button; the naming pattern presets and the file-name preview share one line.
- Simpler Download page: everything sits in one card that fits the window without scrolling. The quality table shows every resolution as a row and the MP4, MKV, and WebM file sizes side by side, so you click the size you want; **All formats** still opens the detailed stream table. Options moved to a side column as check rows (Trim, Subtitles, Whole playlist, Open when done, Share when done) with the save folder and one large Download button underneath; the chosen quality, container, and size are summarized above the button.
- **Share buttons everywhere, with your own apps.** Next to Download on the Download page, in the quick dialog, and in the Chrome panel there is a small Share button: the file downloads and is then handed to a share app. The queue's Share button does the same for finished files. **Settings → General → Sharing & playback** lists the apps: Telegram (when installed), the Windows share panel (Phone Link, Bluetooth, Mail, WhatsApp, …), and any program you add yourself; with more than one enabled and "Ask which app every time" on, a row of apps slides out first.
- **Play button in the queue.** Finished downloads get a Play button that opens the file in VLC when it is installed, otherwise in the Windows default player; "Open when done" uses the same player.
- The quick dialog uses the same table and keeps its Download button in view while the list scrolls.
- Chrome extension: every YouTube thumbnail (recommendations, search results, the home grid, playlists) gets a small Snag button in its top-left corner while you hover it, so any video can be downloaded without opening it. Links to YouTube videos on other sites get the same button.
- Chrome extension: the button on a player no longer slides under YouTube's fixed top bar when you scroll, and it goes below the whole group of overlay controls (mute, captions) instead of squeezing in between them; a corner without controls (Shorts) keeps it in the top-right corner.
- Chrome extension: when Snag is not running, the panel starts it (`snag://open`, Chrome may ask once to allow it) and continues by itself once the app is up, instead of stopping at an "Open Snag" button.
- Chrome extension: pressing Download makes the thumbnail fly into a small progress toast in the bottom-right corner of the page (speed, ETA, percent, cancel), which turns into a green check when the file is saved and fades away; the panel closes right away.
- Fix: the local connection between the Chrome extension and Snag was broken in 1.8.5 (every request stalled), so the in-page panel kept saying "Snag isn't running" even while it was; the extension talks to Snag again and reloads itself once it sees this version. It now also reloads whenever Snag refreshes the extension folder, not only on a version change.
- Chrome extension: the picker panel is back to its normal size (only the corner progress toast grows on wide screens). It now opens from the button that was clicked and stays attached to that spot on the page: it scrolls with the page and folds away once it has scrolled out of view, leaving the plain button.
- Faster reading of YouTube links: analysis asks the default player clients first (about a third quicker) and only falls back to the wider client set when that fails, and hovering a video card for a moment already starts reading it so the panel is usually ready when clicked. Dubbed audio tracks are unaffected (verified on a 24-language video).
- Chrome extension: on YouTube's home page and sidebars the card's own button (top-left) now stays put for the whole hover, including while the inline preview plays; the preview no longer gets a second button that appeared late, jumped to the bottom-right corner, or flickered between spots. Card-sized links are no longer mistaken for overlay controls. The buttons are round now, in the style of YouTube's own overlay buttons, with the green arrow kept.
- Chrome extension: the button keeps its home in the top-right corner. When a player shows controls there (mute and captions on hover previews), it moves left to sit beside them instead of dropping below, and it is placed by the visible part of a cropped preview rather than the hidden video box. The panel and the progress toast grow with the screen (up to 1.6x on wide 4K desktops), and the toast names the finishing step ("Merging video and audio", "Converting audio", "Embedding subtitles", ...), as does the queue.
- Fix: finished files whose names contain an en dash or other non-ASCII characters (many YouTube titles) could not be opened, played, or shared from the queue, because yt-dlp reported the file name in the Windows code page and characters were lost. yt-dlp now writes UTF-8, and Snag repairs the stored names of earlier downloads on start. Error messages in the queue wrap instead of being cut off.
- Settings, clearer: the download engine and connection boost explain themselves and show the live connection count, video and audio formats are one-line choices with a “recommended” tag and a tooltip per option, preferred audio languages use the same pill-and-drawer picker as subtitles, share apps are cards with their logos (custom apps show their own icon and the picker opens in the Start Menu, resolving shortcuts), and the player can be switched between VLC and the Windows player.
- The share menus in the queue and on the Download page are stacked lists with app logos and an “Add an app…” entry.
- Settings: the save-folder button sits on its row, the redundant "Maximum speed" preset is gone (the Normal/Fast/Turbo/Max choice covers it), preferred languages list English, German, and Russian first, and the default subtitle language is a pill that opens a language drawer instead of a text field.
- **aria2 download engine** (Settings → Speed → Download engine): Snag now bundles aria2c and can fetch plain files (Vimeo, X, direct links, hosts that cap each connection) with up to 16 connections at once, following the Connection boost setting. Speed limit, cookies, pause and resume, and the progress display keep working; YouTube-style DASH and HLS streams stay on the built-in engine, which already downloads those in parallel.
- Taskbar and tray: Snag's taskbar button shows a progress bar and a numbered badge while downloads run (paused downloads show the yellow paused bar), and the tray icon gets a dot.

## 1.8.5 — 2026-09-01

- Trim before downloading: **Download only a section** shows an in-app preview player with draggable in/out handles, exact timecode fields, frame nudges, and a precise-cut option, then downloads just that range (file names carry the time range).
- Signed-in downloads: **Settings → Browser → Use my browser logins** lets age-restricted, members-only, and subscriber videos download. The Snag extension exports the logins of supported sites to Snag over the paired local connection; Firefox and a cookies.txt file are the other sources. Nothing leaves the machine and **Forget saved logins** deletes the export.
- SponsorBlock: per category, keep, mark as a chapter, or cut sponsors, self-promotion, intros, outros, previews, interaction reminders, non-music sections, and filler.
- Queue: pause and resume (partial files continue where they stopped), drag cards to reorder the download order, Pause all / Resume all, and **Open when done**.
- Paste several links at once and queue them all with your defaults; the finished files name the jobs.
- Finished-download toasts now have **Open** and **Show in folder** buttons.
- Clipboard watch: a link copied anywhere while Snag is open is offered immediately, and video links are analyzed ahead of time.
- Global shortcut Ctrl+Shift+D analyzes the clipboard link from anywhere.
- yt-dlp updates itself quietly in the background (never during a download); turn it off under Engine.
- Light theme (System / Dark / Light under General) and the quick dialog remembers the size you resize it to.
- One-button Chrome extension setup: **Install in Chrome** (or Edge/Brave, whichever is your default browser) prepares everything, copies the folder path, opens the browser's extensions page, and shows a live checklist that turns green by itself once the extension connects. The first-launch prompt uses the same flow. A `pack:extension` script and the `CHROME_WEB_STORE_PUBLISHED` switch prepare a fully automatic install once the extension is published in the Chrome Web Store.
- Reorganize Settings into six short tabs (General, Speed, Files, Languages, Browser, Engine) instead of one long page; links from the extension and from notices open the right tab.
- Chrome panel: it now stays pinned where it opened instead of drifting with the page and vanishing when you scroll, and no longer jumps around while YouTube finishes laying out the page.
- Chrome button: it avoids covering player controls (YouTube Shorts keeps mute, captions, and more in the top-right corner) by moving down the video edge when something clickable is underneath, waits for the player to hold still before appearing, and stays inside the visible part of a partly scrolled video.
- Faster panel: the video title and thumbnail show instantly from the page, hovering the button starts the analysis, and analyses are shared between the extension, the quick dialog, and the app for ten minutes so a second look at the same video is immediate.
- The extension's background timer now idles on pages without a video.
- Detect when Snag was started inside another app's sandbox (for example from a terminal embedded in an AI assistant). Windows silently keeps such a session's files in that app's private folder, so the Chrome extension folder Snag showed did not exist for Chrome and `snag://` links never reached the real registry. Snag now shows the folder Chrome can actually open, explains what happened, and offers **Restart Snag normally**; a normal restart also imports the settings, download history, and pairing token from the sandboxed session and keeps any extension copy Chrome loaded from there up to date.
- Show whether the Chrome extension is connected (with its last heartbeat) directly in Settings, add **Open extensions page** and **Show folder** shortcuts, and copy the folder path through the app so it works even when the window is not focused.
- Open the extensions page in Microsoft Edge or Brave when Google Chrome is not installed.
- Stop the extension setup prompt from reappearing after **Not now** every time a setting changes.
- Let the custom yt-dlp path contain spaces again (it was trimmed on every keystroke), and stop **Custom** file-name patterns from silently gaining a trailing space in every file name.
- Keep the speed-limit field editable while typing; the value is applied when you leave the field.
- Home and the quick dialog now follow a changed default folder until you pick a different one.
- Close the quick download dialog with Esc; stack its folder and download controls so the path stays readable.
- Attach the folder picker to the window that opened it instead of a possibly hidden window.
- Analyze playlist links faster by probing the playlist alongside the video.
- Do not grant cross-origin access on the local API to anything but the extension, so websites cannot detect Snag.
- Re-validate settings on every save, let long Settings descriptions wrap, and remove leftover styles from earlier designs.

## 1.8.4 — 2026-07-26

- Regenerate the Chrome extension's identity key so it is held by the Snag project rather than an outside contributor. The extension's pinned ID changes as a result.
- If Chrome is open when Snag updates, the extension switches to its new identity automatically — you may just see a leftover disabled "Snag for Chrome" entry in `chrome://extensions`, which is safe to remove.
- If Chrome was closed during the update and the extension shows an error on the next launch, remove the old entry and use **Load unpacked** on Snag's extension folder once (Snag's Settings screen shows the folder location). Pairing keeps working either way; per-site disable preferences reset.

## 1.8.3 — 2026-07-12

- Replace the Chrome audio picker’s full language list with a clean preferred-language prompt for new users.
- Open Snag’s Settings directly from that prompt and show only configured preferred languages afterward.

## 1.8.2 — 2026-07-12

- Make download buttons on large YouTube homepage hover previews analyze the linked video instead of the homepage.
- Canonicalize YouTube preview links to avoid unnecessary playlist analysis.
- Keep repeated browser handoffs moving even when the same URL is sent twice.
- Release the hidden quick-download window after ten idle minutes to reduce background memory use.
- Validate saved settings without overwriting deliberately empty language selections.
- Let the Chrome extension start Snag and hand the video to the app without opening duplicate pickers.
- Restrict local API pairing to Snag's pinned Chrome extension ID. Existing users may need to load Snag's refreshed extension folder once because Chrome treats the pinned identity as a new extension.

## 1.8.1 — 2026-07-12

- Open MKV downloads as playable Telegram media without re-encoding or changing the original file.
- Prevent rapid duplicate Telegram share requests.
- Prefetch YouTube format details when the in-video button appears so the quality picker opens much faster when clicked.

## 1.8.0 — 2026-07-12

- Redesign the Chrome quality picker into a compact single-decision panel: a quality list with inline MP4/MKV/WEBM chips, a sliding Video/Audio toggle, and a Download button that collapses into in-place progress.
- Default the video container automatically — MKV when merging multiple audio languages, MP4 otherwise — instead of asking every time.
- Add a Cancel action to the in-page download progress view.
- Move audio-language preferences out of the picker and into Settings as selectable pills, applied automatically whenever a video offers those languages.

## 1.7.2 — 2026-07-11

- Restore the update dialog after it is hidden while a download continues.
- Recover completed installers from the updater cache after Snag restarts.
- Revalidate cached update versions so a rapid follow-up release is not mistaken for the latest one.
- Record updater activity in `updater.log` for easier diagnosis.

## 1.7.1 — 2026-07-11

- Compact Chrome file-type tiles into two lines with size as the primary text.
- Move the Download action beside the Video/Audio toggle and fill the remaining width.
- Show only the top three quality sections initially, with lower tiers behind More qualities.

## 1.7.0 — 2026-07-11

- Detect the Chrome extension through an authenticated heartbeat.
- Prompt first-time users with guided setup, Not now, and Don’t show again choices.
- Add separate Clear list and confirmed Delete downloaded files queue actions.
- Add per-download permanent deletion with confirmation.
- Add Windows file sharing so Telegram, WhatsApp, and other registered share targets can receive the actual downloaded file.

## 1.6.3 — 2026-07-11

- Prepare the stable Chrome-extension folder automatically on first app launch.
- Refresh it on every later launch, without a Settings button press.
- Clarify that Chrome's Load unpacked approval is required only once.

## 1.6.2 — 2026-07-11

- Show each release's “What’s new” notes in the in-app update dialog.
- Add automatic Chrome-extension reloads after future Snag app upgrades.
- Package this changelog with the desktop application.

## 1.6.1 — 2026-07-11

- Group MP4, MKV, and WebM choices inside full-width quality cards.
- Make the Chrome Download button match the quality-card width.

## 1.6.0 — 2026-07-11

- Morph the Chrome button into an in-page quality picker.
- Add live download percentage, speed, ETA, processing, and completion states.
- Recommend MP4 normally and MKV for multiple audio tracks.
- Only mark a file “Smallest” when the difference is meaningful.

## 1.5.3 — 2026-07-11

- Restore the missing Windows notification-area icon with a packaged fallback.

## 1.5.2 — 2026-07-11

- Repair Chrome pairing, YouTube overlay stability, language favorites, and accessibility.

## 1.5.1 — 2026-07-11

- Add direct X/Twitter feed-video support.
