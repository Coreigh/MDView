# Local data storage

mdview keeps a copy of your current document in your browser's sessionStorage,
localStorage, and IndexedDB so that a refresh, a browser restart, or an
accidental tab close does not lose your work. Nothing leaves your device; no
analytics, no telemetry, no server-side storage, no account.

**sessionStorage - `mdview:session`.** Per-tab, per-origin. Cleared
automatically when you close the tab. Holds the editor text, the loaded
file's name and last-modified timestamp, and a save timestamp. Used for
silent restore after a page refresh: if you reload the page (F5, Ctrl+R,
Cmd+R), the editor's content comes back without prompting.

**localStorage - `mdview:lastKnown`.** Per-origin, persistent across
browser restarts until you click *Dismiss* on the restore banner. Holds the
same shape as the sessionStorage snapshot but written only when the editor
is non-empty or a file is loaded. Used to offer the "Restore previous
document?" prompt on a fresh tab.

**IndexedDB - database `mdview`, object store `fileHandles`.** Per-origin,
persistent. Holds the browser-managed File System Access handle so that
*Save* can write back to your original file without re-prompting. Cleared
when you open a different file, when the browser revokes the handle
permission, or when permission re-acquisition fails on reload.

**What is stored:** the editor text you typed; the loaded file's name and
last-modified timestamp; and (when applicable) the File System Access
handle. Snapshots are written on a 500 ms debounce while you type, plus on
file open, save, and URL load.

**What is NOT stored:** no analytics, no telemetry, no cookies, no
fingerprinting, no third-party tracking pixels, no server-side records.

**Erasing your data.** Click *Dismiss* on the restore banner to clear
`mdview:lastKnown`. To clear everything (sessionStorage, localStorage,
IndexedDB), use your browser's site-data controls for this site - for
example, the "Site data" / "Cookies and other site data" controls in
Chrome, Firefox, Safari, or Edge. Closing the tab clears
`mdview:session` automatically. Clearing your editor's content (with the
loaded file's metadata still attached) also clears the saved snapshots.