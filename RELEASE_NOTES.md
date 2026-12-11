## Jukebox 26.1
Jukebox 26.1 is here, bringing smarter native storage and desktop integration in Tauri, favorite discs, a manageable playback history, full data controls in Settings, and automatic in-app updates—so queue up your discs and enjoy a leaner, smoother Jukebox experience!

> **Warning:** Because the application identifier changed in this release, you must manually uninstall the previous version and install 26.1 cleanly.

### Overview
- Favorite discs and catalog filtering
- Manageable playback history
- Automatic background update checks with separate channels and an in-app update window
- Path-based local disc storage in Tauri and temporary in-memory playback fallback
- Native save dialog for playlist and theme exports
- Clear playback history and full app data reset in settings
- Preserved web storage and export behavior

### Favorite discs and catalog filtering
Each disc card in the catalog now includes a heart button to mark or unmark it as a favorite. A new Favorites filter button in the catalog toolbar lets you view only your favorited discs.

### Manageable playback history
Jukebox now records played tracks in a persistent playback history panel below the playback queue, which is also accessible from the floating navigation bar in reduced UI mode. You can search entries by code, title, or artist, replay any track, add it back to the queue, or remove individual entries.

### In-app update window with release notes and progress bar
When a new version is available, a window appears directly inside the app. You can see the new version number, read the release notes, and choose to update immediately with a live progress bar before the app restarts, or dismiss it for later.

### Automatic background update checks
The app now checks for new versions automatically in the background shortly after opening, without slowing down startup. If you are offline or the update server cannot be reached, the check stops quietly without showing any error messages.

### Separate update channels for Jukebox and Jukebox Labs
Jukebox and Jukebox Labs stay cleanly separated when checking for updates. Jukebox Labs looks for the latest experimental updates, while Jukebox only looks for stable releases so one app never overwrites the other.

### Path-based local disc storage in Tauri
Adding, editing, or relinking local discs in the Tauri desktop app now uses the native file picker to capture the actual system path. Only the file path (`filePath`) and track metadata are stored in IndexedDB, avoiding duplicating full audio files into the local database.

### Temporary in-memory playback fallback
Local tracks in Tauri prioritize direct playback from their stored file path. If the asset protocol is unavailable or fails to load a track, the app reads the file temporarily in memory for playback without persisting any audio data to IndexedDB.

### Native save dialog for playlist and theme exports
Exporting playlists (`.jbx`) or themes (`.jbt`) in Tauri now opens the native Windows File Explorer save dialog, allowing you to choose the destination folder and filename instead of automatically saving to Downloads.

### Full app data reset in settings
At the bottom of Settings, a red-background section lets you erase all Jukebox app data, including discs, playlists, playback history, custom themes, and saved preferences. Confirming the action in the modal clears `localStorage`, `sessionStorage`, and IndexedDB, then automatically reloads the application.

### Clear playback history option in settings
A new option has been added to Settings directly below the delete all playlists section to clear the entire playback history. Clicking the delete button opens a confirmation modal displaying the number of recorded plays before clearing the history store.

### Preserved web storage and export behavior
The web version remains unchanged, continuing to store local audio files in IndexedDB and trigger standard browser downloads when exporting playlists or themes.

### Other changes
- Tweaked the Jukebox app icon