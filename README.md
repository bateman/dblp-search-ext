# dblp Search <img src="store/icons/dblp-128x128.png" width="30">

![Chrome Web Store Version](https://img.shields.io/chrome-web-store/v/onilpcgmnpikffebghpncnnapebndpaj?style=flat-square)
![Chrome Web Store Users](https://img.shields.io/chrome-web-store/users/onilpcgmnpikffebghpncnnapebndpaj?style=flat-square)
![Chrome Web Store](https://img.shields.io/chrome-web-store/stars/onilpcgmnpikffebghpncnnapebndpaj?style=flat-square)
![Chrome Web Store](https://img.shields.io/chrome-web-store/rating-count/onilpcgmnpikffebghpncnnapebndpaj?style=flat-square)
![Chrome Release](https://img.shields.io/github/actions/workflow/status/bateman/dblp-search-ext/chrome-release.yml?style=flat-square&label=Chrome%20release)

![Edge Add-on Version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fpgaajpodajaanapcpehobkdmkjpbhobd&query=$.version&label=edge%20add-on&prefix=v&style=flat-square&logo=microsoftedge&logoColor=white&color=blue)
![Edge Add-on Users](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fpgaajpodajaanapcpehobkdmkjpbhobd&query=$.activeInstallCount&label=users&suffix=%20users&style=flat-square&color=green)
![Edge Add-on Rating](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fpgaajpodajaanapcpehobkdmkjpbhobd&query=$.averageRating&label=rating&suffix=/5&style=flat-square&color=brightgreen)
![Edge Add-on Stars](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fpgaajpodajaanapcpehobkdmkjpbhobd&query=$.ratingCount&label=stars&style=flat-square&color=brightgreen)
![Edge Release](https://img.shields.io/github/actions/workflow/status/bateman/dblp-search-ext/edge-release.yml?style=flat-square&label=Edge%20release)


![Mozilla Add-on Version](https://img.shields.io/amo/v/dblp-search?style=flat-square)
![Mozilla Add-on Users](https://img.shields.io/amo/users/dblp-search?style=flat-square&color=brightgreen)
![Mozilla Add-on Downloads](https://img.shields.io/amo/dw/dblp-search?style=flat-square)
![Mozilla Add-on Rating](https://img.shields.io/amo/rating/dblp-search?style=flat-square)
![Mozilla Add-on Stars](https://img.shields.io/amo/stars/dblp-search?style=flat-square)
![Firefox Release](https://img.shields.io/github/actions/workflow/status/bateman/dblp-search-ext/firefox-release.yml?style=flat-square&label=Firefox%20release)

![GitHub manifest version](https://img.shields.io/github/manifest-json/v/bateman/dblp-search-ext?style=flat-square&label=MANIFEST)
![GitHub Release](https://img.shields.io/github/v/release/bateman/dblp-search-ext?style=flat-square&label=GitHub%20release)


![GitHub code size in bytes](https://img.shields.io/github/languages/code-size/bateman/dblp-search-ext?style=flat-square)
![GitHub language count](https://img.shields.io/github/languages/count/bateman/dblp-search-ext?style=flat-square)
![GitHub top language](https://img.shields.io/github/languages/top/bateman/dblp-search-ext?style=flat-square)
![CodeFactor Grade](https://img.shields.io/codefactor/grade/github/bateman/dblp-search-ext?style=flat-square&label=CodeFactor%20grade)
![Codacy grade](https://img.shields.io/codacy/grade/507a40898dd34cf49c538edff519c588?style=flat-square&label=Codacy%20grade)
![GitHub License](https://img.shields.io/github/license/bateman/dblp-search-ext?style=flat-square)


A simple cross-browser extension to ease the process of searching publications on [dblp.org](https://dblp.org) and copying, downloading their BibTeX entries, or saving them straight to [Zotero](https://www.zotero.org).

<p align="center">
    <img src="store/screenshots/Screenshot-1.png">
</p>

<p align="center">
    <a href="https://chromewebstore.google.com/detail/dblp-search/onilpcgmnpikffebghpncnnapebndpaj?pli=1">
        <img src="store/images/chrome-web-store.png" alt="Avaliable in the Chrome Web Store" width="200">
    </a>
    <a href="https://addons.mozilla.org/addon/dblp-search">
        <img src="store/images/firefox-addons.png" alt="Avaliable as a Firefox Add-on" width="200">
    </a>
    <a href="https://microsoftedge.microsoft.com/addons/detail/dblp-search/pgaajpodajaanapcpehobkdmkjpbhobd">
        <img src="store/images/microsoft-store.png" alt="Avaliable in the Microsoft Edge Add-ons Store" width="200">
    </a>
</p>

## Features

- **Search Papers**: Enter the paper's title in the input field or highlight any text on the current web page, then click the search button. The extension will search dblp.org for matching publications and display the results.
- **Copy BibTeX Entries**: Next to each search result, there's a 'Copy BibTeX' button. Click this button to copy the BibTeX entry for the corresponding publication to your clipboard.
- **Download BibTeX Entries**: Next to the copy button, a 'Download BibTeX' button saves the entry as a `.bib` file named after its citation key. Not available in Safari, which does not let extensions save files (the button, the `D` key, and the menu item are hidden there).
- **Save to Zotero**: A 'Save to Zotero' button imports the entry directly into the [Zotero](https://www.zotero.org) desktop app through Zotero's local connector API. By default the entry goes to the library or collection currently selected in the Zotero window (the status message names it); in Options you can instead pin a fixed destination — any of your editable libraries (personal or group) or collections, listed live from Zotero. Zotero must be running; on first use, the browser asks for permission to connect to Zotero on your computer (127.0.0.1). The button can be hidden in Options. The imported entry honors your citation-key and field-removal settings, so add-ons like Better BibTeX pick up the same citation key you would have copied.
- **Sort & Filter Results**: Click the Title, Authors, Year, or Venue column headers to sort; click again to reverse, and a third time to restore dblp's relevance order. The Type header filters results by publication type, with the count of each type.
- **Color-Coded Entries**: Results are color-coded by publication type (proceedings, books, journals, etc.), matching the dblp.org scheme.
- **Keyboard Navigation**: Use ↑/↓ to move between results, and `C` to copy BibTeX, `D` to download BibTeX, `Z` to save to Zotero, `B` to open the dblp page, `O` to open the DOI, and `I` to copy the DOI for the selected result. `Shift+F10` opens the actions menu of the selected result.
- **Batch BibTeX export**: Check individual results or **All on page** to select the visible entries. Shift+↑/↓, Shift+click, Ctrl/Cmd+click and Space on a focused row also work. Sorting keeps your selection, while filtering drops hidden papers. **Copy selected** or `C` copies the entries in display order. Where downloads are supported, choose **One .bib file** or **Separate files**, then **Download selected**. Rows keep their individual actions.
- **Long selections**: Keep the popup open or use **Open in new tab** before selecting papers. Entries use your normal citation and field settings. Repeated keys get a numbered suffix such as `-2` within the batch. **Cancel export** stops further requests and downloads. Files already handed to the browser stay in its download list.
- **Context Menu**: Right-click selected text on any page to "Search highlighted text on dblp" or "Resolve DOI".
- **Customizable BibTeX Citation Keys**: Replace dblp default citation keys with a custom format. Use the drag-and-drop builder in Options to arrange fields (Author, Year, Venue, Title) and separators (dash, underscore) in any order. Additional formatting options include capitalizing the author's name and uppercasing the venue (e.g., `Calefato2023ESEM`, `calefato_2023_esem`).
- **Results Count**: The extension shows the number of search results found. The extension automatically filters out useless CoRR Abs entries.
- **Pagination**: Navigate through search results using the Previous/Next buttons below the results. Pagination state persists across browser sessions.
- **Save Search State**: The content of the input text field and results are saved in the local storage. This allows you to leave the page and come back later without losing your search results.
- **Configurable Popup Width**: Set the default popup width (560-800 px) in Options; narrower widths automatically hide some table columns.
- **Configurable Results per Page**: Set the number of results per page in Options (default 30, capped at 1000).
- **API**: Versions 2+ are faster and more reliable as they rely on the official DBLP.org API to execute the queries.
- **Remove duplicates**: Useless, duplicated CoRR abs entries are filtered out.
- **Remove BibTeX fields**: When copying or downloading BibTeX entries, the extension can remove the `timestamp`, `bibsource`, `biburl`, and `url` fields.

## Usage

1. Install the extension to your Chromium browser (e.g., Chrome, Edge, ...), Firefox, or Safari.
2. Click on the extension icon to open the pop-up.
3. Enter the title of the paper you want to search for in the input field. Alternatively, highlight some text on the current web page.
4. Click the 'Search' button to start the search.
5. The search results will be displayed in the pop-up. Next to each result, click the 'Copy BibTeX' button to copy its BibTeX entry to your clipboard, the 'Download BibTeX' button to save it as a `.bib` file, or the 'Save to Zotero' button to import it into the running Zotero desktop app.

## Contributions

Contributions are welcome! Please submit a pull request or create an issue to contribute to this project.

### Build Commands

```bash
make build             # Build all extensions (alias for build/all)
make build/chrome      # Build Chrome extension ZIP
make build/firefox     # Build Firefox XPI addon and sources
make build/safari      # Build Safari app-extension (macOS + Xcode required)
make build/edge        # Build Edge extension (same as Chrome)
make build/all         # Build all extensions (Safari is skipped outside macOS)
make build/clean       # Clean build directory and stamps
make test              # Run the unit-test suite
make test/live         # Run the live tests against the dblp API
```

> [!NOTE]
> Safari can only be built on macOS with Xcode installed; elsewhere `make build` builds the other extensions and skips Safari.

### Manual installation

**Google Chrome**

1. Open Google Chrome and navigate to `chrome://extensions`.

2. Enable Developer mode by clicking the toggle switch next to "Developer mode".

3. Click "Load unpacked" and select the project folder (the one containing `manifest.json`), or a folder where you unzipped the archive from `build/chrome`.

> [!NOTE]
> A single `manifest.json` serves every browser, so Chrome lists two expected manifest warnings under "Errors": the unrecognized `browser_specific_settings` key (Firefox-only) and the ignored `background.scripts` key (Firefox uses it instead of `service_worker`). Likewise, `web-ext lint` reports `background.service_worker` as unsupported in Firefox. Requires Chrome/Edge 121+ and Firefox 140+ (Firefox for Android 142+).

**Edge**

Same as above, the only difference is that you need to navigate to `edge://extensions`.

**Firefox** 

1. Open Firefox and navigate to `about:debugging`.

2. Click "This Firefox" and "Load Temporary Add-on...".

3. Select the `.xpi` file in `build/firefox` (or `manifest.json` in `build/firefox/src/<addon-folder>`).

### Development Commands

```bash
make run/chrome        # Launch Chrome with the extension loaded (dev mode)
make run/firefox       # Launch Firefox with the extension (via web-ext)
make run/safari        # Launch Safari with the extension (macOS only)
make run/edge          # Launch Edge with the extension
make info              # Show development environment info, including the browsers found
```

The run targets work on macOS and Linux. Each browser runs with a throwaway profile in `build/profiles`, so your own browser can stay open; `make build/clean` deletes the profiles. All run targets keep the terminal until the browser is closed; Ctrl-C closes it. Chrome and Edge load `build/chromium-dev`, a folder of symlinks to the sources, so reloading the extension in the browser picks up your changes. Firefox runs through `web-ext` with a fresh profile that is deleted when you close it with Ctrl-C, and reloads the add-on when `make build/firefox` updates it.

| Variable | Purpose |
|----------|---------|
| `DEFAULT_URL="https://example.com"` | Opening page |
| `CHROME_BIN`, `EDGE_BIN`, `FIREFOX_BIN` | Browser executable to launch (found automatically when unset) |
| `APPS_DIR` | macOS folder searched for the browser apps (default `/Applications`, e.g. `APPS_DIR=~/Applications`) |
| `BROWSER_ARGS="..."` | Extra flags passed to the browser |

> [!NOTE]
> * `run/chrome` and `run/edge` also run through `web-ext` (`--target=chromium`), which loads the extension with the DevTools protocol: Google Chrome ignores the `--load-extension` flag since version 137. Any Chrome works: Google Chrome, Chrome for Testing, or Chromium.
> * On macOS, Firefox Developer Edition is preferred over Firefox. `web-ext` runs through `npx`, so it needs no global install.
> * Unlike Chrome, Edge does not run in development mode

### Release Workflow

To release a new version:

```bash
make release/check     # 1. Check if commits exist since last tag
make bump/patch        # 2. Bump version (or bump/minor, bump/major)
git add -A && git commit -m "Bump version to X.Y.Z"  # 3. Commit changes
make release           # 4. Push commits and tag (triggers CI/CD)
```

Available commands:

```bash
make release/check     # Check if a new release is needed
make bump/patch        # Bump patch version (1.0.0 -> 1.0.1)
make bump/minor        # Bump minor version (1.0.0 -> 1.1.0)
make bump/major        # Bump major version (1.0.0 -> 2.0.0)
make tag/apply         # Create local tag from manifest version
make release           # Push commits and tag to origin (alias: tag/push)
make tag/delete        # Delete the tag for the current version
```

Version is stored in `manifest.json` and `package.json` (both are kept in sync by `make bump/*`).

### Testing

The project has an automated unit-test suite ([Vitest](https://vitest.dev)) covering the model, controller, and the BibTeX, DOI, and validation utilities:

```bash
make test              # Run the unit tests once
make test/watch        # Run the unit tests in watch mode
```

Tests live in `tests/unit/`. Dependencies are installed automatically on first run (`npm ci`).

The Firefox package is also checked with Mozilla's [`web-ext lint`](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/#web-ext-lint) (run through `npx`, needs network); CI runs it next to the unit tests:

```bash
make test/lint          # Build the Firefox addon and lint it (fails on errors)
```

The unit tests mock every network request, so they cannot notice when dblp itself changes. A small live suite in `tests/live/` runs the real search and BibTeX download against dblp's API server, `api.dblp.org` (2 requests, spaced by the extension's rate limiter), and checks that the extension can parse the results and process the BibTeX entry:

```bash
make test/live         # Run the live tests against the dblp API (needs network)
```

The `dblp Live Check` workflow runs it every Monday and can be started by hand from the Actions tab. It is not part of `make test` or of the release workflows, so a dblp outage never blocks CI.

Manual testing in the browser is still recommended for UI changes:

1. Run `make run/chrome` (or firefox/safari/edge)
2. Test the modified functionality in the browser
3. Check the browser console for errors (pop-up and background service worker)

### Debugging

**Popup console**: Right-click extension icon → Inspect popup

**Background service worker**:
- Chrome: `chrome://extensions` → Find extension → "Service worker" link
- Firefox: `about:debugging` → This Firefox → Inspect

**Storage inspection**: In console, run `browser.storage.local.get(null, console.log)`

## Donations

<a href="https://www.paypal.com/donate?hosted_button_id=3BDBMD2HKRUKS"><img src="store/images/paypal-donate-button.png" title="Donate with PayPal" width=200 /></a>
<a href="https://www.paypal.com/donate?hosted_button_id=3BDBMD2HKRUKS"><img src="store/images/paypal-qr-code.png" title="Donate with PayPal" width=100 /></a>


## License

This project is licensed under the MIT license, see the [LICENSE](LICENSE) file.

## Credits
Developed by Fabio Calefato ([@bateman](https://github.com/bateman)).
