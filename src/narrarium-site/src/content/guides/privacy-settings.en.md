# Settings, privacy and recovery

Narrarium does not store your book or credentials on Narrarium servers. GitHub stores the book; your Drive stores private settings and app data; configured AI providers process AI requests.

## Staying signed in to Google Drive and OneDrive

Account & Sync connects with **long-lived credentials** when the Narrarium token service is available, so you do not have to sign in again every hour. The service is a Cloudflare Worker that keeps the Google and Microsoft client secrets and renews tokens for your browser; it stores nothing. Your browser keeps the refresh token, only if you chose **Remember connection on this device**, sealed with a key that cannot be exported. It never goes into synced data, exports or logs. This protects the stored copy, not against a script running in the page.

- **Google:** no expiry until you revoke access (the app must be published, otherwise 7 days). **Microsoft:** 90 days, renewed at every use.
- **Disconnect** forgets the credentials on this device and revokes Google's; Microsoft's can only be revoked from your Microsoft account.
- Without the service nothing changes: the usual one-hour (Google) or 24-hour (Microsoft) sign-in applies and no offer appears.

## What Narrarium asks Google for

At every Google sign-in Narrarium asks only for **non-sensitive** permissions: who you are (`openid`, `profile`, `email`), `drive.appdata` (a hidden app folder) and `drive.file` (only the files and folders Narrarium creates in your Drive: the **Narrarium** folder with your account data and the folder your exports go to). Google needs no verification for them and shows no “unverified app” warning. The sign-in also tells Google not to add the permissions this account allowed under older versions (`include_granted_scopes=false`), so the old full-Drive permission is not dragged back into the consent.

- **Full access to Drive** (the restricted `drive` scope) is never asked at sign-in. It is asked only if you choose something that needs it: exporting into a folder that already existed, or recovering the chats of an older version that Google hides from Narrarium. The screen says why, Google will warn that the app is not verified for it, and the permission is kept only while the page is open; take it back at myaccount.google.com/connections.
- **When a sign-in ends**, the Google card says “Sign in to Google Drive again on this device”, why it ended (session credentials last about an hour; long-lived credentials renew in the background through the sign-in service) and offers the switch to long-lived credentials where the service is available. Your data stays safe on this device.
- **Check Google configuration** (in the Google card) shows the permissions the site asks for, the number of the Google Cloud project of its client id (never the rest), and the checklist for the owner of the project: **Audience** must be “In production” (in “Testing” only test users can sign in, and the sign-in expires after 7 days); the client id must belong to that project; the scopes in the console (Data access) must match the list; remove old grants at myaccount.google.com/connections before trying again.

## Automatic sync and “All synced”

At the top of **Account & Sync** the switch **Automatic sync for all services** turns the automatic sync on or off for every connected service at once. Each service also has its own switch: setting it makes that service ignore the general one (**Follow the general setting** gives it back). Connections made before this setting existed keep the value they had.

When everything is synced a service card says **All synced · last check 09:30** and shows no main **Sync** button: it appears only when there is something to do (changes not sent, newer data on the service, an error). **Check now** stays as a quiet button to look for changes made on another device.

## Settings

**The first opening.** The first time you open Narrarium on a device, and after a new version, the app has to download its files. If that takes more than a moment a screen with a ghost shows what is happening in three steps, **Downloading the app**, **Getting the app ready** and **Opening the page**, each ticked when the page reports that it is done, with a bar that never says 100% before the first page is on screen. Tap the ghost to change its colour while you wait: it changes nothing else. The next openings are much faster and rarely show it. If the app's own file cannot be downloaded (a weak or lost connection) the screen says so and **Try again** reloads the page.

**App and updates.** **Settings › App and updates** says which version this device runs, which one the site serves, what the app files are doing (installing, waiting for you, installed) and when it last checked; **Check for updates** looks now and answers in words, also when something went wrong: you are offline, the site did not answer, a file of the new version could not be installed (it names the file and tries again by itself) or the save before the update failed (then **Update anyway** goes on, and what is not saved stays in the working copy of the book on your device). When a new version waits, a small **Update** chip in the top bar brings back the prompt you closed. Pressing **Update** covers the app with a splash with a ghost, «Updating the app»: it saves what you were editing, downloads every page of the new version now (with how many files are in), switches to it and restarts by itself, so that afterwards each page opens at once, also without a connection; if it cannot finish, it says so and you can use the app and try again. **Reinstall the app files** is the way out that always works: it deletes the app files your device keeps and loads them again from the site; your books and settings are not touched. The same button is on the page that appears when something fails to load. If this page says «This page runs an older version», one press of **Reload now** ends on the new version: the app asks the site for it and, when that does not come, reinstalls the app files by itself (and says so); offline it changes nothing, and it never goes over an autopilot that runs here or over what you have not saved.

**Appearance.** **Settings › Appearance** (also the **Appearance** card on the Settings page) lets you choose the colours of the app. Pick a **Primary colour** (buttons, links and the focus ring) and a **Secondary colour** (what is selected, hovered or highlighted); any colour will do: type its hex code (**#0f766e** or **#0f7**), move the **Hue**, **Saturation** and **Lightness** sliders, tap one of the twelve ready-made colours, or open the **System picker**. The light and the dark theme stay: both use your colours, and **Preview** shows the two side by side, also before you apply anything. Pick the state under **Colours on this device**:

- **Default colours** are the ones Narrarium comes with.
- **My account's colours** are saved with your settings: **Apply** saves them and every device of your account shows them (the others get them with their next sync). A device with colours of its own keeps them.
- **Colours for this device only** are kept in this browser and never synced: your account and your other devices are not changed. The editor starts from your account's colours, and nothing changes until you press **Apply**.

A colour that is hard to read is never refused. The theme shows it a little darker (light theme) or lighter (dark theme) than the one you chose, so that text stays readable, and the preview says it under each theme (for example «Primary colour: shown as #6e6200», and that it is shown darker in the light theme). To go back, press **Use the default** under a colour (a palette may have only one of the two), choose **Default colours** for this device, or press **Clear these colours**: after you confirm, the colours of your account are removed (every device without colours of its own goes back to the default) or this device's own colours are removed (it follows your account again). If the colours cannot be saved to your account (you are offline, for example) the page says so and nothing changes.

Configure AI Integrations, AI Router, Deep Search, Copilot tools, GitHub credentials, speech and local repository synchronization. Book-specific settings control branches, dedicated PATs, reader/export metadata and Drive export destinations.

## Migration and deletion

The migration page copies Narrarium cloud data between Google and Microsoft accounts. Cloud-data deletion does not delete GitHub repositories.

## Recovery

Repository tools provide backup ZIP, remote-wins pull, local-source-of-truth repair, reclone and incomplete-clone healing. Keep GitHub and local backups for important projects.
