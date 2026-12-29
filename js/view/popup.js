/**
 * @file popup.js
 * @description Main UI component for the extension popup. Handles search input,
 * results display, BibTeX copying, and pagination.
 */

import { updateStatus, clearStatus } from "./commons.js";
import { isValidURL, parseSearchWithDefaults, clampPopupWidth } from "../utils/validation.js";
import { processBibtexData, buildBibtexFilename } from "../utils/bibtex.js";
import { prepareBibtexBatch, joinBibtexEntries, buildBibtexFiles } from "../utils/bibtexBatch.js";
import {
  isValidZoteroTargetId,
  isZoteroPermissionDeclared,
  requestZoteroPermission,
  zoteroPermissionFailureMessage,
} from "../utils/zotero.js";

console.log("popup.js loaded");
const browser = window.msBrowser || window.browser || window.chrome;

// Index of the row with keyboard focus (the "active" row), -1 for none
let selectedRowIndex = -1;

// The checkboxes and keyboard shortcuts share one selection.
const selectedRows = new Set();
let activeBatch = null;

// Row a Shift+click or Shift+arrow range starts from
let selectionAnchor = -1;

// Publication types in filter-menu order, with their label and color
const PUB_TYPES = [
  { type: "article", label: "Journal article", color: "#c32b72" },
  { type: "inproceedings", label: "Conference paper", color: "#196ca3" },
  { type: "book", label: "Book", color: "#ffd500" },
  { type: "incollection", label: "Book chapter", color: "#ef942d" },
  { type: "editor", label: "Edited volume", color: "#33c3ba" },
  { type: "misc", label: "Other", color: "#606b70" },
  { type: "refwork", label: "Reference work", color: "#96ad2c" },
  { type: "data", label: "Data or artifact", color: "#885522" }
];

// Track current sort and filter settings
let currentSort = { field: "none", direction: "asc" };
// Publication types unchecked in the type filter (empty = show all)
const hiddenTypes = new Set();

// Store original publications for filtering/sorting
let originalPublications = [];

// Cached "Save to Zotero" option state, refreshed from storage whenever the
// results table is rebuilt. Used by the keyboard shortcut and context menu,
// which run synchronously and cannot wait for a storage read.
let zoteroEnabled = true;

// Safari does not offer extensions the downloads API, and ignores the download
// attribute of links in extension pages (it opens the file in a new tab
// instead), so "Download BibTeX" is offered only where the API exists.
const downloadsSupported = Boolean(
  browser.downloads && typeof browser.downloads.download === "function"
);

// Fallback timeout (ms) for the search spinner. The spinner normally clears as
// soon as a search response arrives; this is only a safety net so it can never
// hang forever if a response message is lost. The model aborts after 10s, so
// 15s comfortably covers a worst-case round trip.
const SEARCH_STATUS_FALLBACK_MS = 15000;

// Track if filter dropdown should stay open after rebuild
let keepFilterDropdownOpen = false;

// Number of the latest search or page request. Replies to older requests are
// dropped, so a slow earlier search cannot overwrite a newer one.
let latestSearchId = 0;

// The query of the results on screen, as submitted. Paging uses it rather than
// the search box, which may have been edited or refilled since.
let submittedTitle = "";

// How long (ms) the "Results cleared" status offers to undo the clear
const UNDO_CLEAR_MS = 6000;

// After this many row shortcuts the keyboard tip starts collapsed
const HINT_COLLAPSE_AFTER_USES = 5;

// Row shortcuts used so far (storage key "shortcutUses"), read at startup
let shortcutUses = 0;

// =====================================
// Event Listeners
// =====================================

document.addEventListener("DOMContentLoaded", function () {
  setupBatchActions();

  // Restore popup width from storage
  restorePopupWidth();

  // Prime the cached Save to Zotero option state
  refreshZoteroButtonVisibility();

  // How often the row shortcuts were used decides whether the tip starts open
  browser.storage.local.get({ shortcutUses: 0 }, function (items) {
    shortcutUses = Number(items.shortcutUses) || 0;
  });

  // if the content of the popup was saved in the local storage, then restore it
  restoreResultsFromStorage();

  document.getElementById("optionsButton").addEventListener("click", openOptions);
  document.getElementById("emptyOptionsLink").addEventListener("click", openOptions);

  const queryInputField = document.getElementById("paperTitle");
  if (queryInputField) {
    queryInputField.focus();
  }

  // Get the highlighted text from the current tab
  browser.tabs.query({ active: true, currentWindow: true }, function (tabs) {
    const tab = tabs[0]; // Now 'tab' is defined
    if (
      tab.url &&
      (tab.url.startsWith("http://") || tab.url.startsWith("https://"))
    ) {
      browser.scripting
        .executeScript({
          target: { tabId: tab.id },
          func: function () {
            return window.getSelection().toString();
          },
        })
        .then(function (result) {
          if (result && result.length > 0) {
            const highlightedText = result[0].result.trim();
            if (highlightedText) {
              queryInputField.value = highlightedText;
            }
          }
        })
        .catch(function (error) {
          console.error(
            "Error executing the copy highlighted text script:",
            error
          );
        });
    }
  });

  // Search DBLP when the search button is clicked
  document
    .getElementById("searchButton")
    .addEventListener("click", function () {
      submitSearch(queryInputField);
    });

  // Search DBLP when the user presses the Enter key
  queryInputField.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      submitSearch(queryInputField);
    }
  });

  // Open the popup.html in a new tab when the openInTab button is clicked
  document.getElementById("openInTab").addEventListener("click", function () {
    browser.tabs.create({ url: browser.runtime.getURL("html/popup.html") });
  });

  // Clear the results when the clear button is clicked
  document.getElementById("clearButton").addEventListener("click", function () {
    // Read the results being cleared first, so the clear can be undone
    browser.storage.local.get({ search: null }, function (items) {
      browser.storage.local.set({
        search: {
          paperTitle: "",
          status: "",
          totalHits: 0,
          sentHits: 0,
          excludedCount: 0,
          publications: [],
          currentOffset: 0,
        },
      });
      offerUndoClear(items.search);
    });
    // Drop the reply of a search still in flight, so it can't refill the table
    latestSearchId++;
    submittedTitle = "";
    requestClearResults(true);
  });

  // Keyboard navigation and shortcuts
  document.addEventListener("keydown", handleKeyboardShortcuts);
});

/**
 * Opens the extension's options page
 */
function openOptions() {
  Promise.resolve(browser.runtime.openOptionsPage()).catch(function (err) {
    console.error("Could not open the options page: ", err);
  });
}

/**
 * Checks if keyboard shortcuts should be ignored based on active element
 * @returns {boolean} True if shortcuts should be ignored
 */
function shouldIgnoreShortcuts() {
  const activeTag = document.activeElement ? document.activeElement.tagName : "";
  // Buttons are left out: after a click the button keeps focus, and the
  // arrow and letter shortcuts must keep working on the selected row
  return activeTag === "SELECT" ||
    (activeTag === "INPUT" && document.activeElement.id !== "select-visible");
}

/**
 * Handles jumping from search input to first result row
 * @param {KeyboardEvent} event - The keyboard event
 * @param {NodeList} rows - The result table rows
 * @param {HTMLInputElement} queryInputField - The search input field
 * @returns {boolean} True if the event was handled
 */
function handleSearchInputArrowKeys(event, rows, queryInputField) {
  if (document.activeElement !== queryInputField) {
    return false;
  }
  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length > 0) {
    event.preventDefault();
    selectRow(0);
    rows.item(0).scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  return true;
}

// Row shortcut letters and their actions (the context menu shows the same
// letters). Each action takes the active row.
const ROW_SHORTCUTS = new Map([
  ["c", copySelectionOrRow],
  ["d", downloadSelectedRowBibtex],
  ["z", saveSelectedRowZotero],
  ["b", openSelectedRowDblp],
  ["o", openSelectedRowDoi],
  ["i", copyRowDoi],
]);

/**
 * Executes the row shortcut of a key press on the active row
 * @param {KeyboardEvent} event - The keyboard event
 * @param {NodeList} rows - The result table rows
 */
function executeRowShortcut(event, rows) {
  const action = hasModifierKey(event) ? null : ROW_SHORTCUTS.get(event.key.toLowerCase());
  if (!action || selectedRowIndex < 0 || selectedRowIndex >= rows.length) {
    return;
  }
  action(rows.item(selectedRowIndex));
  recordShortcutUse();
}

/**
 * Counts row shortcut uses until the keyboard tip starts collapsed
 */
function recordShortcutUse() {
  if (shortcutUses < HINT_COLLAPSE_AFTER_USES) {
    shortcutUses++;
    browser.storage.local.set({ shortcutUses: shortcutUses });
  }
}

/**
 * Handles the row keys: arrows (with Shift to extend the selection) and
 * Shift+F10 or the context-menu key to open the row actions menu
 * @param {KeyboardEvent} event - The keyboard event
 * @param {NodeList} rows - The result table rows
 * @returns {boolean} True if the event was handled
 */
function handleRowNavigationKeys(event, rows) {
  if (event.key === " " && document.activeElement.matches("tr[data-index]")) {
    event.preventDefault();
    if (!event.repeat) selectRow(selectedRowIndex, "toggle");
    return true;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    navigateRows(rows, event.key === "ArrowDown" ? 1 : -1, event.shiftKey);
    return true;
  }
  if (isContextMenuKey(event) && selectedRowIndex >= 0) {
    event.preventDefault();
    openContextMenuAtRow(rows.item(selectedRowIndex));
    return true;
  }
  return false;
}

/**
 * Checks for the keys that open a context menu from the keyboard
 * @param {KeyboardEvent} event - The keyboard event
 * @returns {boolean} True for Shift+F10 and the context-menu key
 */
function isContextMenuKey(event) {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

/**
 * Main keyboard shortcut handler
 * @param {KeyboardEvent} event - The keyboard event
 */
function handleKeyboardShortcuts(event) {
  if (handleOverlayKeys(event)) {
    return;
  }
  const rows = document.querySelectorAll("#results-table tbody tr[data-index]");
  const queryInputField = document.getElementById("paperTitle");

  if (handleSearchInputArrowKeys(event, rows, queryInputField)) {
    return;
  }

  if (shouldIgnoreShortcuts() || rows.length === 0) {
    return;
  }

  if (handleRowNavigationKeys(event, rows)) {
    return;
  }
  executeRowShortcut(event, rows);
}

/**
 * Gives keys to the open context menu or type filter first
 * @param {KeyboardEvent} event - The keyboard event
 * @returns {boolean} True if the menu or the filter took the key
 */
function handleOverlayKeys(event) {
  return handleContextMenuKeys(event) || handleFilterDropdownKeys(event);
}

/**
 * Closes the open type filter on Escape and returns focus to its button
 * @param {KeyboardEvent} event - The keyboard event
 * @returns {boolean} True if the filter was closed
 */
function handleFilterDropdownKeys(event) {
  if (event.key !== "Escape" || !document.querySelector(".filter-dropdown.show")) {
    return false;
  }
  closeFilterDropdowns();
  const filterBtn = document.querySelector(".filter-btn");
  if (filterBtn) {
    filterBtn.focus();
  }
  return true;
}

/**
 * Checks whether a keyboard event carries a modifier that makes it a browser
 * chord (Ctrl+C, Cmd+Z, ...) rather than a row shortcut
 * @param {KeyboardEvent} event - The keyboard event
 * @returns {boolean} True when a chord modifier is pressed
 */
function hasModifierKey(event) {
  return event.ctrlKey || event.metaKey || event.altKey;
}

// =====================================
// Core Functions
// =====================================

/**
 * Sends a message to the background script and handles the response
 * @param {Object} dictObject - Message object to send
 * @param {string} dictObject.script - Identifier of the sending script
 * @param {string} dictObject.type - Message type
 * @param {function(Object): void} [onResult] - Called with the reply's result
 */
function sendMessage(dictObject, onResult) {
  browser.runtime.sendMessage(dictObject, function (response) {
    if (browser.runtime.lastError) {
      console.error("Popup.js message error:", browser.runtime.lastError.message);
      return;
    }
    if (!response) {
      console.warn("Popup.js received no response from background script");
      return;
    }
    if (response.success === false) {
      console.error(
        `Popup.js received an error from '${response.script}': ${response.error}`
      );
      updateStatus(`Error: ${response.error}`, 5000);
    } else {
      console.log(
        `Popup.js received a response from '${response.script}': ${response.response}`
      );
      if (onResult && response.result) {
        onResult(response.result);
      }
    }
  });
}

/**
 * Sends a search or page request and displays its result, unless a newer
 * request was sent in the meantime
 * @param {Object} message - REQUEST_SEARCH_PUBLICATIONS, REQUEST_NEXT_PAGE or
 *   REQUEST_PREVIOUS_PAGE message
 */
function sendSearchRequest(message) {
  cancelBatch();
  latestSearchId++;
  const searchId = latestSearchId;
  sendMessage(message, function (response) {
    if (searchId === latestSearchId) {
      displaySearchResult(response);
    } else {
      console.log("Popup.js dropped the result of a replaced search.");
    }
  });
}

/**
 * Displays the result of a search or page request and saves it to storage
 * @param {Object} message - RESPONSE_SEARCH_PUBLICATIONS message built by view.js
 */
function displaySearchResult(message) {
  // Result (or error) is in: stop the search spinner.
  clearStatus();
  // Ensure all values have valid defaults to prevent NaN/undefined display
  const responseStatus = message.responseStatus || "OK";
  const totalHits = typeof message.totalHits === "number" ? message.totalHits : 0;
  const sentHits = typeof message.sentHits === "number" ? message.sentHits : 0;
  const excludedCount = typeof message.excludedCount === "number" ? message.excludedCount : 0;
  const currentOffset = typeof message.currentOffset === "number" ? message.currentOffset : 0;
  const publications = Array.isArray(message.publications) ? message.publications : [];
  const errorMessage = message.errorMessage || "";

  console.log(
    "Popup.js updating publications count: ",
    responseStatus,
    totalHits,
    sentHits,
    excludedCount,
    currentOffset
  );
  updatePublicationsCount(responseStatus, totalHits, errorMessage, sentHits, excludedCount);
  console.log("Popup.js updating publications table.");
  buildAndDisplayTable(publications);
  updatePaginationControls(totalHits, sentHits, currentOffset, excludedCount);
  saveResultsToStorage(
    submittedTitle,
    responseStatus,
    totalHits,
    sentHits,
    excludedCount,
    publications,
    currentOffset
  );
}

/**
 * Searches dblp for the text of the search box. An empty box sends nothing.
 * @param {HTMLInputElement} queryInputField - The search box
 */
function submitSearch(queryInputField) {
  const title = queryInputField.value.trim();
  if (!title) {
    queryInputField.focus();
    return;
  }
  submittedTitle = title;
  requestSearchDblp(toDblpQuery(title));
}

/**
 * Turns search text into the query sent to dblp
 * @param {string} title - The search text
 * @returns {string} The query, with whitespace as "+"
 */
function toDblpQuery(title) {
  return title.trim().replace(/\s/g, "+");
}

/**
 * Shows "Results cleared" with an Undo button that puts the cleared results
 * back. Nothing is offered when there were no results.
 * @param {Object|null} previous - The stored search that was cleared
 */
function offerUndoClear(previous) {
  if (!previous || !Array.isArray(previous.publications) || previous.publications.length === 0) {
    return;
  }
  updateStatus("Results cleared.", UNDO_CLEAR_MS);
  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "status-action";
  undo.textContent = "Undo";
  undo.addEventListener("click", function () {
    clearStatus();
    browser.storage.local.set({ search: previous }, restoreResultsFromStorage);
  });
  document.getElementById("status").appendChild(undo);
}

/**
 * Requests a publication search from the background script
 * @param {string} q - The search query string
 * @param {number} [offset=0] - Pagination offset
 */
function requestSearchDblp(q, offset = 0) {
  // Update status to let user know search has started. The spinner persists
  // until the response arrives (cleared in displaySearchResult); the fallback
  // timeout only guards against a lost response.
  updateStatus("Searching...", SEARCH_STATUS_FALLBACK_MS);
  // Clear existing results, but not the paperTitle
  requestClearResults(false);
  // Send message to background.js
  sendSearchRequest({
    script: "popup.js",
    type: "REQUEST_SEARCH_PUBLICATIONS",
    query: q,
    offset: offset,
  });
}

/**
 * Resets filter and sort settings to defaults
 */
function resetFiltersAndSort() {
  currentSort = { field: "none", direction: "asc" };
  hiddenTypes.clear();
  originalPublications = [];
  keepFilterDropdownOpen = false;
}

/**
 * Clears the current search results and optionally the search input
 * @param {boolean} [clearTitle=true] - Whether to also clear the search input field
 */
function requestClearResults(clearTitle = true) {
  console.log("Clearing existing results...");
  if (clearTitle) {
    document.getElementById("paperTitle").value = "";
  }
  // The getting-started text shows after Clear, not while a search runs
  document.getElementById("empty-state").hidden = !clearTitle;
  resetFiltersAndSort();
  updatePublicationsCount("RESET", 0);
  clearResultsTable();
  updatePaginationControls(0, 0, 0);
}

/**
 * Describes the CoRR abs (arXiv) entries hidden from the results, so the
 * count line explains why fewer rows are shown than were found. The model
 * only counts them in the current response, hence "on this page" when the
 * results span several pages.
 * @param {number} totalHits - Total number of matching publications
 * @param {number} sentHits - Number of publications in the current response
 * @param {number} excludedCount - CoRR abs entries hidden from the current response
 * @returns {string} e.g. " · 3 arXiv preprints hidden", or "" when none
 */
function describeHiddenEntries(totalHits, sentHits, excludedCount) {
  if (excludedCount <= 0) {
    return "";
  }
  const preprints = excludedCount === 1 ? "preprint" : "preprints";
  const where = totalHits > sentHits ? " on this page" : "";
  return ` · ${excludedCount} arXiv ${preprints} hidden${where}`;
}

/**
 * Describes a successful search for the count line
 * @param {number} totalHits - Total number of matching publications
 * @returns {string} e.g. "128 results for “sentiment”", or a no-results hint
 */
function describeResultCount(totalHits) {
  if (totalHits === 0) {
    return `No results for “${submittedTitle}”. Try fewer words, or check the spelling.`;
  }
  return `${totalHits} ${totalHits === 1 ? "result" : "results"} for “${submittedTitle}”`;
}

/**
 * Updates the publication count display in the UI
 * @param {string} responseStatus - HTTP response status or "RESET"
 * @param {number} totalHits - Total number of matching publications
 * @param {string} [errorMessage=""] - Human-readable error detail when the search failed
 * @param {number} [sentHits=0] - Number of publications in the current response
 * @param {number} [excludedCount=0] - CoRR abs entries hidden from the current response
 */
function updatePublicationsCount(
  responseStatus,
  totalHits,
  errorMessage = "",
  sentHits = 0,
  excludedCount = 0
) {
  const count = document.getElementById("count");
  if (count) {
    let message = "";
    if (responseStatus === "RESET") {
      count.classList.remove("error");
    } else if (responseStatus !== "OK") {
      // On failure, show the cause instead of a misleading "found 0, shown 0"
      message = errorMessage || `Query failed (${responseStatus}).`;
      count.classList.add("error");
    } else {
      message = describeResultCount(totalHits) +
        describeHiddenEntries(totalHits, sentHits, excludedCount);
      count.classList.remove("error");
    }
    count.textContent = message;
  }
}


/**
 * Clears the results table content
 */
function clearResultsTable() {
  cancelBatch();
  resetSelectedRow();
  const results = document.getElementById("results");
  if (results) {
    results.textContent = "";
  }
}

/**
 * Creates a table cell with a type icon
 * @param {string} type - Publication type
 * @returns {HTMLTableCellElement} The created cell
 */
function createTypeCell(type) {
  const cell = document.createElement("td");
  const img = document.createElement("img");
  const safeType = normalizeType(type);
  const label = PUB_TYPES.find((t) => t.type === safeType).label;
  img.className = safeType;
  img.title = label;
  img.alt = label;
  img.src = "../images/pub-type.png";
  cell.appendChild(img);
  return cell;
}

/**
 * Creates a table cell with a linked title, followed by the first author and
 * venue (shown only once the narrow popup hides their columns)
 * @param {Object} result - Publication data
 * @returns {HTMLTableCellElement} The created cell
 */
function createTitleCell(result) {
  const cell = document.createElement("td");
  const link = document.createElement("a");
  link.href = isValidURL(result.permaLink) ? result.permaLink : "#";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = result.permaLink || "";
  link.textContent = result.title;
  // Rows are reached with the arrow keys; B opens this link
  link.tabIndex = -1;
  cell.appendChild(link);

  const meta = describeTitleMeta(result.authors, result.venue);
  if (meta) {
    const metaLine = document.createElement("span");
    metaLine.className = "title-meta";
    metaLine.textContent = meta;
    cell.appendChild(metaLine);
  }
  return cell;
}

/**
 * Describes the first author and venue, e.g. "A. Smith et al. · ICSE"
 * @param {string[]} authors - The authors
 * @param {string} venue - The venue
 * @returns {string} The description, or "" when both are missing
 */
function describeTitleMeta(authors, venue) {
  const list = Array.isArray(authors) ? authors : [];
  const authorPart = list.length > 1 ? `${list[0]} et al.` : list.join("");
  return [authorPart, venue].filter(Boolean).join(" · ");
}

/**
 * Checks whether a publication's doi field holds a DOI
 * @param {string} doi - The doi field ("N/A" when missing)
 * @returns {boolean} True for a real DOI
 */
function isDoi(doi) {
  return Boolean(doi) && doi !== "N/A";
}

/**
 * Creates a table cell with the DOI link; without a DOI, the link goes to
 * the publisher page dblp lists, and without either the cell shows a dash
 * @param {string} doi - DOI identifier ("N/A" when missing)
 * @param {string} doiURL - DOI or publisher URL
 * @returns {HTMLTableCellElement} The created cell
 */
function createDoiCell(doi, doiURL) {
  const cell = document.createElement("td");
  if (!isValidURL(doiURL)) {
    const none = document.createElement("span");
    none.className = "no-doi";
    none.title = "No DOI";
    none.textContent = "\u2014"; // —
    cell.appendChild(none);
    return cell;
  }
  const link = document.createElement("a");
  link.href = doiURL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.tabIndex = -1;
  link.textContent = isDoi(doi) ? doi : "Publisher";
  link.title = isDoi(doi) ? `Open DOI ${doi}` : "No DOI: open the publisher page";
  cell.appendChild(link);
  return cell;
}

/**
 * Creates an access indicator cell
 * @param {string} access - Access type (open/closed)
 * @returns {HTMLTableCellElement} The created cell
 */
function createAccessCell(access) {
  const cell = document.createElement("td");
  cell.className = "center";
  const img = document.createElement("img");
  img.className = "access";
  const validAccess = ["open", "closed"].includes(access) ? access : "closed";
  img.src = `../images/${validAccess}-access.png`;
  img.title = `This publication is ${validAccess} access`;
  img.alt = validAccess === "open" ? "Open access" : "Closed access";
  cell.appendChild(img);
  return cell;
}

/**
 * Creates a BibTeX action button (copy or download)
 * @param {string} bibtexLink - URL to fetch BibTeX
 * @param {string} className - CSS class for the button
 * @param {string} title - Tooltip text
 * @param {string} iconSrc - Path to the button icon
 * @returns {HTMLButtonElement} The created button
 */
function createBibtexButton(bibtexLink, className, title, iconSrc) {
  const button = document.createElement("button");
  button.className = className;
  button.title = title;
  button.setAttribute("aria-label", title);
  // Rows are reached with the arrow keys and act with C, D and Z, so the
  // buttons stay out of the Tab order
  button.tabIndex = -1;
  if (isValidURL(bibtexLink)) {
    button.dataset.url = bibtexLink;
  }
  const img = document.createElement("img");
  img.src = iconSrc;
  img.alt = "";
  button.appendChild(img);
  return button;
}

/**
 * Creates a BibTeX actions cell with copy and download buttons
 * @param {string} bibtexLink - URL to fetch BibTeX
 * @returns {HTMLTableCellElement} The created cell
 */
function createBibtexCell(bibtexLink) {
  const cell = document.createElement("td");
  cell.className = "center";
  cell.appendChild(
    createBibtexButton(
      bibtexLink, "copyBibtexButton", "Copy BibTeX", "../images/copy.png"
    )
  );
  if (downloadsSupported) {
    cell.appendChild(
      createBibtexButton(
        bibtexLink, "downloadBibtexButton", "Download BibTeX", "../images/download.png"
      )
    );
  }
  const zoteroButton = createBibtexButton(
    bibtexLink, "saveZoteroButton", "Save to Zotero", "../images/zotero.png"
  );
  if (!zoteroEnabled) {
    zoteroButton.style.display = "none";
  }
  cell.appendChild(zoteroButton);
  return cell;
}

/**
 * Creates a publication row for the results table
 * @param {Object} result - Publication data
 * @param {number} index - Row index
 * @returns {HTMLTableRowElement} The created row
 */
function createPublicationRow(result, index) {
  const row = document.createElement("tr");
  row.dataset.index = index;
  // Roving focus: only one row is in the Tab order
  row.tabIndex = index === 0 ? 0 : -1;
  row.setAttribute("aria-selected", "false");
  row.dataset.dblpUrl = result.permaLink || "";
  row.dataset.doiUrl = result.doiURL || "";
  row.dataset.doi = isDoi(result.doi) ? result.doi : "";
  row.dataset.bibtexUrl = result.bibtexLink || "";

  const typeCell = createTypeCell(result.type);
  typeCell.prepend(createRowSelector(result, index));
  row.appendChild(typeCell);
  row.appendChild(createTitleCell(result));

  const authorsCell = document.createElement("td");
  const authors = Array.isArray(result.authors) ? result.authors : [];
  const authorsText = authors.join(", ");
  const authorsInner = document.createElement("div");
  authorsInner.className = "authors-cell";
  authorsInner.textContent = authorsText;
  authorsCell.appendChild(authorsInner);
  authorsCell.title = authorsText;
  row.appendChild(authorsCell);

  const yearCell = document.createElement("td");
  yearCell.textContent = result.year;
  row.appendChild(yearCell);

  const venueCell = document.createElement("td");
  venueCell.textContent = result.venue;
  venueCell.title = result.venue || "";
  row.appendChild(venueCell);

  row.appendChild(createDoiCell(result.doi, result.doiURL));
  row.appendChild(createAccessCell(result.access));
  row.appendChild(createBibtexCell(result.bibtexLink));

  // Add click handler to select row: Shift extends, Ctrl/Cmd toggles
  row.addEventListener("click", function (e) {
    // Links, buttons and checkboxes handle their own clicks.
    if (e.target.closest("a, button, input")) {
      return;
    }
    selectRow(index, selectionModeOf(e));
  });

  // Shift+click selects rows, not text
  row.addEventListener("mousedown", function (e) {
    if (e.shiftKey) {
      e.preventDefault();
    }
  });

  // Tabbing into the table selects the row that gets focus
  row.addEventListener("focus", function () {
    if (selectedRowIndex !== index && row.matches(":focus-visible")) {
      selectRow(index);
    }
  });

  // Add right-click handler to open the actions context menu
  row.addEventListener("contextmenu", function (e) {
    showContextMenu(e, row);
  });

  return row;
}

/**
 * Maps a publication type to a known type, treating unknown ones as "misc"
 * @param {string} type - The publication type
 * @returns {string} A type listed in PUB_TYPES
 */
function normalizeType(type) {
  return PUB_TYPES.some((t) => t.type === type) ? type : "misc";
}

/**
 * Gets the sortable value for a publication based on field
 * @param {Object} pub - The publication object
 * @param {string} field - The field to sort by
 * @returns {string|number} The sortable value
 */
function getSortValue(pub, field) {
  const sortKey = SORT_KEYS.get(field);
  return sortKey ? sortKey(pub) : "";
}

// Sort key of each sortable column
const SORT_KEYS = new Map([
  ["year", (pub) => parseInt(pub.year, 10) || 0],
  ["venue", (pub) => (pub.venue || "").toLowerCase()],
  ["title", (pub) => (pub.title || "").toLowerCase()],
  ["author", (pub) =>
    Array.isArray(pub.authors) && pub.authors.length > 0 ? pub.authors[0].toLowerCase() : ""],
]);

/**
 * Compares two values for sorting
 * @param {string|number} valA - First value
 * @param {string|number} valB - Second value
 * @param {string} direction - Sort direction ("asc" or "desc")
 * @returns {number} Comparison result
 */
function compareValues(valA, valB, direction) {
  let comparison = 0;
  if (valA < valB) {
    comparison = -1;
  } else if (valA > valB) {
    comparison = 1;
  }
  return direction === "desc" ? -comparison : comparison;
}

/**
 * Applies current sort and filter settings to publications
 * @param {Object[]} publications - Original array of publication objects
 * @returns {Object[]} Filtered and sorted publications array
 */
function applyFiltersAndSort(publications) {
  if (!publications || publications.length === 0) {
    return [];
  }

  // Apply filters
  let filtered = publications.filter(function(pub) {
    return !hiddenTypes.has(normalizeType(pub.type));
  });

  // Apply sorting
  if (currentSort.field !== "none") {
    filtered = filtered.slice().sort(function(a, b) {
      const valA = getSortValue(a, currentSort.field);
      const valB = getSortValue(b, currentSort.field);
      return compareValues(valA, valB, currentSort.direction);
    });
  }

  return filtered;
}

/**
 * Gets the sort indicator character for a column
 * @param {string} field - The field name
 * @returns {string} Sort indicator character
 */
function getSortIndicator(field) {
  if (currentSort.field !== field) {
    return "\u2195"; // ↕ (unsorted)
  }
  return currentSort.direction === "asc" ? "\u2191" : "\u2193"; // ↑ or ↓
}

/**
 * Gets the aria-sort value of a column
 * @param {string} field - The field name
 * @returns {string} "ascending", "descending" or "none"
 */
function getAriaSort(field) {
  if (currentSort.field !== field) {
    return "none";
  }
  return currentSort.direction === "asc" ? "ascending" : "descending";
}

/**
 * Handles click on a sortable column header. Each column cycles through its
 * first direction (newest first for Year, A-Z for the others), the reverse,
 * and back to dblp's relevance order.
 * @param {string} field - The field to sort by
 */
function handleSortClick(field) {
  const firstDirection = field === "year" ? "desc" : "asc";
  if (currentSort.field !== field) {
    currentSort = { field: field, direction: firstDirection };
  } else if (currentSort.direction === firstDirection) {
    currentSort.direction = firstDirection === "asc" ? "desc" : "asc";
  } else {
    currentSort = { field: "none", direction: "asc" };
  }
  rebuildTableWithFilters();
  // The header was rebuilt: keep focus on the column's sort button
  const button = document.querySelector(`.sort-btn[data-field="${field}"]`);
  if (button) {
    button.focus();
  }
}

/**
 * Creates a sortable table header cell
 * @param {string} text - Header text
 * @param {string} field - Field name for sorting
 * @returns {HTMLTableCellElement} The header cell
 */
function createSortableHeader(text, field) {
  const th = document.createElement("th");
  th.scope = "col";
  th.className = "sortable-header";
  th.setAttribute("aria-sort", getAriaSort(field));

  const button = document.createElement("button");
  button.type = "button";
  button.className = "sort-btn";
  button.dataset.field = field;
  button.title = `Sort by ${text}; click again to reverse, a third time for dblp's relevance order`;

  const textSpan = document.createElement("span");
  textSpan.textContent = text;
  button.appendChild(textSpan);

  const indicator = document.createElement("span");
  indicator.className = "sort-indicator";
  indicator.setAttribute("aria-hidden", "true");
  indicator.textContent = getSortIndicator(field);
  button.appendChild(indicator);

  button.addEventListener("click", function() {
    handleSortClick(field);
  });

  th.appendChild(button);
  return th;
}

/**
 * Counts the publications of each type
 * @param {Object[]} publications - The publications
 * @returns {Map<string, number>} Count per (normalized) type
 */
function countTypes(publications) {
  const counts = new Map();
  publications.forEach(function (pub) {
    const type = normalizeType(pub.type);
    counts.set(type, (counts.get(type) || 0) + 1);
  });
  return counts;
}

/**
 * Creates one checkbox item of the type filter
 * @param {Object} ft - The type, from PUB_TYPES
 * @param {number} count - Results of this type on the page
 * @returns {HTMLLabelElement} The item
 */
function createFilterItem(ft, count) {
  const item = document.createElement("label");
  item.className = "filter-dropdown-item";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.dataset.type = ft.type;
  checkbox.checked = !hiddenTypes.has(ft.type);

  checkbox.addEventListener("change", function(e) {
    e.stopPropagation();
    if (this.checked) {
      hiddenTypes.delete(ft.type);
    } else {
      hiddenTypes.add(ft.type);
    }
    rebuildFilterAndFocus(`input[data-type="${ft.type}"]`);
  });

  const colorBox = document.createElement("span");
  colorBox.className = "filter-color-box";
  colorBox.style.backgroundColor = ft.color;

  const label = document.createElement("span");
  label.textContent = ft.label;

  const countSpan = document.createElement("span");
  countSpan.className = "filter-count";
  countSpan.textContent = `(${count})`;

  item.appendChild(checkbox);
  item.appendChild(colorBox);
  item.appendChild(label);
  item.appendChild(countSpan);
  return item;
}

/**
 * Rebuilds the table after a filter change, keeping the filter open and
 * focus on the control that changed it
 * @param {string} selector - Selector of the control, inside the filter
 */
function rebuildFilterAndFocus(selector) {
  keepFilterDropdownOpen = true;
  rebuildTableWithFilters();
  const control = document.querySelector(".filter-dropdown " + selector);
  if (control) {
    control.focus();
  }
}

/**
 * Creates the "Show all" button of the type filter
 * @returns {HTMLButtonElement} The button
 */
function createShowAllButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "filter-show-all";
  button.textContent = "Show all types";
  button.addEventListener("click", function () {
    hiddenTypes.clear();
    rebuildFilterAndFocus("input");
  });
  return button;
}

/**
 * Closes the type filter dropdowns
 */
function closeFilterDropdowns() {
  document.querySelectorAll(".filter-dropdown.show").forEach(function(d) {
    d.classList.remove("show");
  });
  document.querySelectorAll(".filter-btn").forEach(function(btn) {
    btn.setAttribute("aria-expanded", "false");
  });
}

/**
 * Creates the type column header with filter dropdown. The filter lists the
 * types on this page, with their counts, plus any type hidden earlier.
 * @returns {HTMLTableCellElement} The header cell with filter
 */
function createTypeFilterHeader() {
  const th = document.createElement("th");
  th.scope = "col";
  th.className = "filter-header";

  const wrapper = document.createElement("div");
  wrapper.className = "filter-header-wrapper";

  const filterBtn = document.createElement("button");
  filterBtn.type = "button";
  filterBtn.className = "filter-btn" + (hiddenTypes.size > 0 ? " active" : "");
  filterBtn.title = "Filter by type";
  filterBtn.setAttribute("aria-label", "Filter by type");
  filterBtn.setAttribute("aria-haspopup", "true");
  filterBtn.setAttribute("aria-expanded", String(keepFilterDropdownOpen));
  filterBtn.textContent = "\u25BC"; // ▼

  const dropdown = document.createElement("div");
  dropdown.className = "filter-dropdown" + (keepFilterDropdownOpen ? " show" : "");
  keepFilterDropdownOpen = false;

  const counts = countTypes(originalPublications);
  PUB_TYPES.filter((ft) => counts.has(ft.type) || hiddenTypes.has(ft.type))
    .forEach(function(ft) {
      dropdown.appendChild(createFilterItem(ft, counts.get(ft.type) || 0));
    });
  if (hiddenTypes.size > 0) {
    dropdown.appendChild(createShowAllButton());
  }

  filterBtn.addEventListener("click", function(e) {
    e.stopPropagation();
    const wasOpen = dropdown.classList.contains("show");
    closeFilterDropdowns();
    if (!wasOpen) {
      dropdown.classList.add("show");
      filterBtn.setAttribute("aria-expanded", "true");
    }
  });

  // Close on click outside (using wrapper to scope the handler)
  dropdown.addEventListener("click", function(e) {
    e.stopPropagation();
  });

  wrapper.appendChild(filterBtn);
  wrapper.appendChild(dropdown);
  th.appendChild(wrapper);

  return th;
}

// Global click handler to close filter dropdowns and context menu (added once)
document.addEventListener("click", function() {
  closeFilterDropdowns();
  hideContextMenu();
});

/**
 * Rebuilds the table with current filter and sort settings
 */
function rebuildTableWithFilters() {
  // Rows get new indices when sorting or filtering. Match by publication
  // URL instead, and drop entries the user has filtered out.
  const selected = new Set(getSelectedRowElements().map((row) => row.dataset.bibtexUrl));
  const filtered = applyFiltersAndSort(originalPublications);
  displayTableWithPublications(filtered);
  if (selected.size) selectMatchingRows((row) => selected.has(row.dataset.bibtexUrl));
}

/**
 * Creates the table header row with sort/filter controls
 * @returns {HTMLTableSectionElement} The thead element
 */
function createTableHeader() {
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");

  // Type column with filter dropdown
  headerRow.appendChild(createTypeFilterHeader());

  // Sortable columns: Title, Authors, Year, Venue
  headerRow.appendChild(createSortableHeader("Title", "title"));

  headerRow.appendChild(createSortableHeader("Authors", "author"));
  headerRow.appendChild(createSortableHeader("Year", "year"));
  headerRow.appendChild(createSortableHeader("Venue", "venue"));

  // Non-sortable columns: DOI, Access, BibTeX
  const nonSortableHeaders = ["DOI", "Access", "BibTeX"];
  nonSortableHeaders.forEach(function(headerText) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = headerText;
    headerRow.appendChild(th);
  });

  thead.appendChild(headerRow);
  return thead;
}

/**
 * Displays publications in the table (internal function)
 * @param {Object[]} publications - Array of publication objects to display
 */
function displayTableWithPublications(publications) {
  const results = document.getElementById("results");
  if (!results) return;

  // Reset keyboard navigation selection
  resetSelectedRow();

  // Clear existing content
  results.textContent = "";

  // Don't show anything if no original publications
  if (!originalPublications || originalPublications.length === 0) {
    return;
  }
  document.getElementById("empty-state").hidden = true;

  // Create table (always show header so filters remain accessible). Rows are
  // selected with the arrow keys, so the table is a grid of selectable rows.
  const table = document.createElement("table");
  table.id = "results-table";
  table.setAttribute("role", "grid");
  table.setAttribute("aria-label", "Search results");
  table.setAttribute("aria-multiselectable", "true");

  // Create header with integrated sort/filter controls
  table.appendChild(createTableHeader());

  // Create body
  const tbody = document.createElement("tbody");
  if (!publications || publications.length === 0) {
    // Show message row when all results are filtered out
    const emptyRow = document.createElement("tr");
    const emptyCell = document.createElement("td");
    emptyCell.colSpan = 8;
    emptyCell.className = "no-results-message";
    emptyCell.textContent = "No publications match the current filters.";
    emptyRow.appendChild(emptyCell);
    tbody.appendChild(emptyRow);
  } else {
    publications.forEach((result, index) => {
      tbody.appendChild(createPublicationRow(result, index));
    });
  }
  table.appendChild(tbody);

  // Add keyboard shortcuts hint above the table
  results.appendChild(createKeyboardHint());

  results.appendChild(table);
  syncBatchActions();

  // Clamp the authors column to the height of each row's title
  clampAuthorsToTitleHeight(table);

  // Add event listeners for copy, download, and save-to-Zotero buttons
  addCopyBibtexButtonEventListener();
  addDownloadBibtexButtonEventListener();
  addSaveZoteroButtonEventListener();

  // Sync the Save to Zotero buttons with the current option value
  refreshZoteroButtonVisibility();
}

/**
 * Limits the authors cell height to the height of the title in the same row.
 * Authors wrap onto multiple lines and are truncated with an ellipsis when
 * they exceed the number of lines occupied by the title.
 * @param {HTMLTableElement} table - The results table
 */
function clampAuthorsToTitleHeight(table) {
  const rows = table.querySelectorAll("tbody tr");
  rows.forEach(function (row) {
    const titleLink = row.querySelector("td:nth-child(2) a");
    const authorsInner = row.querySelector("td:nth-child(3) .authors-cell");
    if (!titleLink || !authorsInner) return;

    const titleHeight = titleLink.getBoundingClientRect().height;
    const lineHeight = parseFloat(getComputedStyle(authorsInner).lineHeight);
    if (!titleHeight || !lineHeight) return;

    const lines = Math.max(1, Math.floor(titleHeight / lineHeight));
    authorsInner.style.webkitLineClamp = String(lines);
    authorsInner.style.lineClamp = String(lines);
  });
}

/**
 * Builds and displays the publications results table using safe DOM methods
 * @param {Object[]} publications - Array of publication objects to display
 */
function buildAndDisplayTable(publications) {
  // Store original publications for filtering/sorting
  originalPublications = publications || [];

  // Apply filters and sort, then display
  const filtered = applyFiltersAndSort(originalPublications);
  displayTableWithPublications(filtered);
}


/**
 * Restores previous search results from browser local storage
 */
function restoreResultsFromStorage() {
  browser.storage.local.get(
    {
      search: {
        paperTitle: "",
        status: "",
        totalHits: 0,
        sentHits: 0,
        excludedCount: 0,
        publications: [],
        currentOffset: 0,
      },
    },
    function (items) {
      console.log("Restoring results from storage: ", items);
      const searchData = parseSearchWithDefaults(items);

      if (searchData.publications.length === 0) {
        document.getElementById("empty-state").hidden = false;
        return;
      }
      submittedTitle = searchData.paperTitle;

      updatePublicationsCount(
        searchData.status,
        searchData.totalHits,
        "",
        searchData.sentHits,
        searchData.excludedCount
      );
      buildAndDisplayTable(searchData.publications);
      updatePaginationControls(
        searchData.totalHits,
        searchData.sentHits,
        searchData.currentOffset,
        searchData.excludedCount
      );
      const queryInputField = document.getElementById("paperTitle");
      if (queryInputField) {
        queryInputField.value = searchData.paperTitle;
        queryInputField.focus();
      }
    }
  );
}

/**
 * Saves search results to browser local storage for persistence
 * @param {string} paperTitle - The search query
 * @param {string} status - Response status
 * @param {number} totalHits - Total number of matching publications
 * @param {number} sentHits - Number of publications in current response
 * @param {number} excludedCount - Number of excluded publications
 * @param {Object[]} publications - Array of publication objects
 * @param {number} currentOffset - Current pagination offset
 */
function saveResultsToStorage(
  paperTitle,
  status,
  totalHits,
  sentHits,
  excludedCount,
  publications,
  currentOffset
) {
  console.log(
    "Saving results to storage: ",
    paperTitle,
    status,
    totalHits,
    sentHits,
    excludedCount,
    currentOffset
  );
  browser.storage.local.set({
    search: {
      paperTitle: paperTitle,
      status: status,
      totalHits: totalHits,
      sentHits: sentHits,
      excludedCount: excludedCount,
      publications: publications,
      currentOffset: currentOffset,
    },
  });
}

/**
 * Restores popup width from browser local storage
 */
function restorePopupWidth() {
  browser.storage.local.get(
    {
      options: {
        popupWidth: 800,
      },
    },
    function (items) {
      document.body.style.width = clampPopupWidth(items.options.popupWidth) + "px";
    }
  );
}

/**
 * Adds click event listeners to all BibTeX copy buttons
 */
function addCopyBibtexButtonEventListener() {
  document.querySelectorAll(".copyBibtexButton").forEach((button) => {
    button.addEventListener("click", function () {
      const url = this.getAttribute("data-url");
      window.copyBibtexToClipboard(url, this);
    });
  });
}

/**
 * Adds click event listeners to all BibTeX download buttons
 */
function addDownloadBibtexButtonEventListener() {
  document.querySelectorAll(".downloadBibtexButton").forEach((button) => {
    button.addEventListener("click", function () {
      const url = this.getAttribute("data-url");
      window.downloadBibtex(url, this);
    });
  });
}

/**
 * Adds click event listeners to all Save to Zotero buttons
 */
function addSaveZoteroButtonEventListener() {
  document.querySelectorAll(".saveZoteroButton").forEach((button) => {
    button.addEventListener("click", function () {
      const url = this.getAttribute("data-url");
      window.saveBibtexToZotero(url, this);
    });
  });
}

// =====================================
// Keyboard Navigation Functions
// =====================================

/**
 * Navigates through result rows using arrow keys
 * @param {NodeList} rows - List of table row elements
 * @param {number} direction - Direction to navigate (1 for down, -1 for up)
 * @param {boolean} [extend=false] - Extend the selection (Shift held)
 */
function navigateRows(rows, direction, extend = false) {
  // With no row selected yet, always start from the first row
  const target = selectedRowIndex === -1 ? 0 : selectedRowIndex + direction;
  const index = Math.min(Math.max(target, 0), rows.length - 1);
  selectRow(index, extend ? "range" : "single");
  rows.item(index).scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/**
 * Resets the selection (called when table is rebuilt)
 */
function resetSelectedRow() {
  selectedRowIndex = -1;
  selectionAnchor = -1;
  selectedRows.clear();
  document.getElementById("batch-actions").hidden = true;
}

/**
 * Gets the selection mode of a click from its modifier keys
 * @param {MouseEvent} event - The click
 * @returns {string} "range" (Shift), "toggle" (Ctrl/Cmd) or "single"
 */
function selectionModeOf(event) {
  if (event.shiftKey) {
    return "range";
  }
  return event.ctrlKey || event.metaKey ? "toggle" : "single";
}

/**
 * Selects the rows from the anchor to the given row
 * @param {number} index - The row the range ends at
 */
function selectRange(index) {
  if (selectionAnchor < 0) {
    selectionAnchor = selectedRowIndex >= 0 ? selectedRowIndex : index;
  }
  selectedRows.clear();
  const from = Math.min(selectionAnchor, index);
  const to = Math.max(selectionAnchor, index);
  for (let i = from; i <= to; i++) {
    selectedRows.add(i);
  }
}

/**
 * Updates the selected set for a row selected in the given mode
 * @param {number} index - The row
 * @param {string} mode - "single", "range" or "toggle"
 */
function updateSelectedSet(index, mode) {
  if (mode === "range") {
    selectRange(index);
    return;
  }
  if (mode === "toggle" && selectedRows.has(index)) {
    selectedRows.delete(index);
  } else if (mode === "toggle") {
    selectedRows.add(index);
  } else {
    selectedRows.clear();
    selectedRows.add(index);
  }
  selectionAnchor = index;
}

/**
 * Selects a row and makes it the active, focused row
 * @param {number} index - The index of the row to select
 * @param {string} [mode="single"] - "single", "range" (Shift) or "toggle" (Ctrl/Cmd)
 */
function selectRow(index, mode = "single") {
  const rows = document.querySelectorAll("#results-table tbody tr[data-index]");
  if (index < 0 || index >= rows.length) {
    return;
  }
  updateSelectedSet(index, mode);
  selectedRowIndex = index;
  syncRowSelection(rows);
  // The caller scrolls when needed: scrolling would close an opening menu
  rows.item(index).focus({ preventScroll: true });
}

function syncRowSelection(rows) {
  rows.forEach(function (row, i) {
    const selected = selectedRows.has(i);
    row.classList.toggle("selected", selected);
    row.setAttribute("aria-selected", String(selected));
    row.tabIndex = i === Math.max(0, selectedRowIndex) ? 0 : -1;
    const box = row.querySelector(".row-selector");
    box.checked = selected && !box.disabled;
  });
  syncBatchActions();
}

function createRowSelector(result, index) {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.className = "row-selector";
  box.tabIndex = -1; // The grid has one tab stop. Space toggles its focused row.
  box.setAttribute("aria-label", "Select " + result.title);
  box.disabled = !isValidURL(result.bibtexLink);
  box.addEventListener("click", (event) => selectRow(index, event.shiftKey ? "range" : "toggle"));
  return box;
}

function selectMatchingRows(matches) {
  const rows = document.querySelectorAll("#results-table tbody tr[data-index]");
  selectedRows.clear();
  rows.forEach((row, i) => {
    if (matches(row) && !row.querySelector(".row-selector").disabled) selectedRows.add(i);
  });
  selectedRowIndex = selectedRows.values().next().value ?? -1;
  selectionAnchor = selectedRowIndex;
  syncRowSelection(rows);
}

function setupBatchActions() {
  document.getElementById("select-visible").addEventListener("change", (event) => {
    selectMatchingRows(() => event.target.checked);
  });
  document.getElementById("copy-selected").addEventListener("click", () => {
    exportRows(getSelectedRowElements(), "copy");
  });
  document.getElementById("download-selected").addEventListener("click", () => {
    exportRows(getSelectedRowElements(), document.getElementById("download-format").value);
  });
  document.getElementById("cancel-export").addEventListener("click", () => {
    cancelBatch();
    updateStatus("Export cancelled.", 2500);
  });
}

function syncBatchActions() {
  const available = document.querySelectorAll("#results-table .row-selector:enabled").length;
  const count = document.querySelectorAll("#results-table .row-selector:checked").length;
  document.getElementById("batch-actions").hidden = available === 0 && !activeBatch;
  const all = document.getElementById("select-visible");
  all.checked = count > 0 && count === available;
  all.indeterminate = count > 0 && count < available;
  document.getElementById("selection-count").textContent = count + " selected";
  document.getElementById("copy-selected").disabled = !count || !!activeBatch;
  const download = document.getElementById("download-selected");
  download.disabled = !count || !!activeBatch;
  download.hidden = !downloadsSupported || !!activeBatch;
  document.getElementById("download-format").hidden = download.hidden;
  document.getElementById("cancel-export").hidden = !activeBatch;
}

function cancelBatch() {
  if (activeBatch) {
    activeBatch.abort();
    activeBatch = null;
    syncBatchActions();
  }
}

/**
 * Gets the selected rows, in table order
 * @returns {HTMLTableRowElement[]} The selected rows
 */
function getSelectedRowElements() {
  const rows = document.querySelectorAll("#results-table tbody tr[data-index]");
  return Array.from(rows).filter((row, i) => selectedRows.has(i));
}

/**
 * The focused row may have just been toggled off. Copy the checked rows.
 * @param {HTMLTableRowElement} row - The active row
 */
function copySelectionOrRow(row) {
  if (activeBatch) return;
  const selected = getSelectedRowElements();
  if (selected.length > 1) {
    exportRows(selected, "copy");
  } else {
    copySelectedRowBibtex(selected[0] || row);
  }
}

async function copyBatch(entries, signal) {
  await writeToClipboard(joinBibtexEntries(entries));
  signal.throwIfAborted();
  const unit = entries.length === 1 ? "entry" : "entries";
  updateStatus(`Copied ${entries.length} BibTeX ${unit} to the clipboard`, 3000);
}

/**
 * Capture the current selection in display order before the first async step.
 * Use the same background queue and user preferences as the single-row actions.
 */
async function exportRows(rows, format) {
  const urls = rows.map((r) => r.dataset.bibtexUrl).filter((url) => isValidURL(url));
  if (activeBatch || !urls.length) {
    return;
  }
  activeBatch = new AbortController();
  const { signal } = activeBatch;
  syncBatchActions();
  try {
    const entries = await prepareBibtexBatch(urls, fetchAndProcessBibtex, (i, total) => {
      updateStatus(`Preparing BibTeX ${i} of ${total}...`, 0);
    }, signal);
    signal.throwIfAborted();
    if (format === "copy") {
      await copyBatch(entries, signal);
    } else {
      await downloadBatch(buildBibtexFiles(entries, format === "separate"), signal);
    }
  } catch (err) {
    if (!signal.aborted) handleBibtexError(err);
  } finally {
    if (!signal.aborted) {
      activeBatch = null;
      syncBatchActions();
    }
  }
}

async function downloadBatch(files, signal) {
  let started = 0;
  for (const { data, filename } of files) {
    const saved = await downloadBibtexFile(data, filename);
    signal.throwIfAborted();
    if (!saved) {
      updateStatus(`Error: Started ${started} of ${files.length} downloads. Could not download ${filename}.`, 6000);
      return;
    }
    started++;
  }
  const message = started === 1 ? `Downloaded ${files[0].filename}` : `Started ${started} BibTeX downloads`;
  updateStatus(message, 3000);
}

/**
 * Copies BibTeX for the selected row (silently does nothing when it has none)
 * @param {HTMLTableRowElement} row - The selected row element
 */
function copySelectedRowBibtex(row) {
  const bibtexUrl = row.dataset.bibtexUrl;
  if (bibtexUrl && isValidURL(bibtexUrl)) {
    window.copyBibtexToClipboard(bibtexUrl, row.querySelector(".copyBibtexButton"));
  }
}

/**
 * Downloads BibTeX for the selected row (silently does nothing when it has
 * none, or when the browser cannot download, as in Safari)
 * @param {HTMLTableRowElement} row - The selected row element
 */
function downloadSelectedRowBibtex(row) {
  if (!downloadsSupported) {
    return;
  }
  const bibtexUrl = row.dataset.bibtexUrl;
  if (bibtexUrl && isValidURL(bibtexUrl)) {
    window.downloadBibtex(bibtexUrl, row.querySelector(".downloadBibtexButton"));
  }
}

/**
 * Saves BibTeX for the selected row to Zotero
 * @param {HTMLTableRowElement} row - The selected row element
 */
function saveSelectedRowZotero(row) {
  if (!zoteroEnabled) {
    return;
  }
  const bibtexUrl = row.dataset.bibtexUrl;
  if (bibtexUrl && isValidURL(bibtexUrl)) {
    window.saveBibtexToZotero(bibtexUrl, row.querySelector(".saveZoteroButton"));
  } else {
    updateStatus("No BibTeX available", 2000);
  }
}

/**
 * Opens DBLP page for the selected row
 * @param {HTMLTableRowElement} row - The selected row element
 */
function openSelectedRowDblp(row) {
  const dblpUrl = row.dataset.dblpUrl;
  if (dblpUrl && isValidURL(dblpUrl)) {
    browser.tabs.create({ url: dblpUrl });
  } else {
    updateStatus("No dblp link available", 2000);
  }
}

/**
 * Opens DOI page for the selected row (silently does nothing when it has none)
 * @param {HTMLTableRowElement} row - The selected row element
 */
function openSelectedRowDoi(row) {
  const doiUrl = row.dataset.doiUrl;
  if (doiUrl && isValidURL(doiUrl)) {
    browser.tabs.create({ url: doiUrl });
  }
}


// =====================================
// Context Menu Functions
// =====================================

// Available actions in the row right-click context menu, with their
// shortcut letters (see ROW_SHORTCUTS)
const CONTEXT_MENU_ITEMS = [
  { action: "copy", key: "c", label: "Copy BibTeX", icon: "../images/copy.png" },
  { action: "download", key: "d", label: "Download BibTeX", icon: "../images/download.png" },
  { action: "zotero", key: "z", label: "Save to Zotero", icon: "../images/zotero.png" },
  { action: "dblp", key: "b", label: "Open on dblp", icon: "../images/open-in-tab.png" },
  { action: "doi", key: "o", label: "Open DOI or publisher page", icon: "../images/open-in-tab.png" },
  { action: "copydoi", key: "i", label: "Copy DOI", icon: "../images/copy.png" },
];

// Reusable context menu element and its current target row
let contextMenuEl = null;
let contextMenuTargetRow = null;

/**
 * Returns the relevant URL on a row for a given context menu action
 * @param {HTMLTableRowElement} row - The target row element
 * @param {string} action - The action identifier
 * @returns {string} The URL associated with the action (may be empty)
 */
function getRowUrlForAction(row, action) {
  switch (action) {
    case "copy":
    case "download":
    case "zotero":
      return row.dataset.bibtexUrl;
    case "copydoi":
      // Not a URL: a DOI is available when the row has one
      return row.dataset.doi ? "https://doi.org/" + row.dataset.doi : "";
    case "dblp":
      return row.dataset.dblpUrl;
    case "doi":
      return row.dataset.doiUrl;
    default:
      return "";
  }
}

/**
 * Creates a single context menu item button
 * @param {Object} item - The item descriptor (action, key, label, icon)
 * @returns {HTMLButtonElement} The created menu item
 */
function createContextMenuItem(item) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "context-menu-item";
  button.setAttribute("role", "menuitem");
  button.tabIndex = -1;
  button.dataset.action = item.action;
  button.dataset.key = item.key;

  const img = document.createElement("img");
  img.src = item.icon;
  img.alt = "";
  button.appendChild(img);

  const label = document.createElement("span");
  label.textContent = item.label;
  button.appendChild(label);

  const kbd = document.createElement("kbd");
  kbd.textContent = item.key.toUpperCase();
  kbd.setAttribute("aria-hidden", "true");
  button.appendChild(kbd);

  button.addEventListener("click", function (e) {
    e.stopPropagation();
    const row = contextMenuTargetRow;
    hideContextMenu(true);
    if (row) {
      ROW_SHORTCUTS.get(item.key)(row);
    }
  });

  return button;
}

/**
 * Copies a row's DOI to the clipboard
 * @param {HTMLTableRowElement} row - The row
 */
function copyRowDoi(row) {
  const doi = row.dataset.doi;
  if (!doi) {
    updateStatus("No DOI available", 2000);
    return;
  }
  cancelBatch();
  writeToClipboard(doi)
    .then(() => updateStatus(`Copied DOI ${doi} to the clipboard`, 2500))
    .catch(handleBibtexError);
}

/**
 * Builds the context menu element once and appends it to the document body
 * @returns {HTMLDivElement} The context menu element
 */
function buildContextMenu() {
  const menu = document.createElement("div");
  menu.id = "context-menu";
  menu.className = "context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Row actions");
  CONTEXT_MENU_ITEMS.forEach(function (item) {
    if (item.action !== "download" || downloadsSupported) {
      menu.appendChild(createContextMenuItem(item));
    }
  });
  document.body.appendChild(menu);
  return menu;
}

/**
 * Enables or disables menu items based on the target row's available URLs,
 * and hides the Zotero item when the option is disabled
 * @param {HTMLTableRowElement} row - The target row element
 */
function updateContextMenuItemStates(row) {
  contextMenuEl.querySelectorAll(".context-menu-item").forEach(function (button) {
    const url = getRowUrlForAction(row, button.dataset.action);
    button.disabled = !(url && isValidURL(url));
    if (button.dataset.action === "zotero") {
      button.style.display = zoteroEnabled ? "" : "none";
    }
  });
}

/**
 * Positions the context menu at the cursor, keeping it within the viewport
 * @param {HTMLDivElement} menu - The context menu element
 * @param {number} x - Cursor X coordinate (clientX)
 * @param {number} y - Cursor Y coordinate (clientY)
 */
function positionContextMenu(menu, x, y) {
  // Show invisibly first to measure its size before clamping
  menu.style.visibility = "hidden";
  menu.classList.add("show");
  const rect = menu.getBoundingClientRect();

  let left = x;
  let top = y;
  if (left + rect.width > window.innerWidth) {
    left = window.innerWidth - rect.width - 4;
  }
  if (top + rect.height > window.innerHeight) {
    top = window.innerHeight - rect.height - 4;
  }

  menu.style.left = Math.max(left, 0) + "px";
  menu.style.top = Math.max(top, 0) + "px";
  menu.style.visibility = "visible";
}

/**
 * Prepares the context menu for a row: selects the row (keeping a multiple
 * selection it belongs to) and updates the items
 * @param {HTMLTableRowElement} row - The target row
 */
function prepareContextMenu(row) {
  if (!contextMenuEl) {
    contextMenuEl = buildContextMenu();
  }
  contextMenuTargetRow = row;
  const index = parseInt(row.dataset.index, 10);
  if (!selectedRows.has(index)) {
    selectRow(index);
  }
  updateContextMenuItemStates(row);
}

/**
 * Opens the context menu for a row at the cursor position. A contextmenu
 * event the keyboard fired (not the right mouse button) opens it at the row.
 * @param {MouseEvent} event - The contextmenu event
 * @param {HTMLTableRowElement} row - The row that was right-clicked
 */
function showContextMenu(event, row) {
  event.preventDefault();
  // Ctrl+click is a right-click on macOS
  if (event.button !== 2 && !event.ctrlKey) {
    openContextMenuAtRow(row);
    return;
  }
  prepareContextMenu(row);
  positionContextMenu(contextMenuEl, event.clientX, event.clientY);
}

/**
 * Opens the context menu below a row and focuses its first item, for
 * Shift+F10 and the context-menu key
 * @param {HTMLTableRowElement} row - The target row
 */
function openContextMenuAtRow(row) {
  prepareContextMenu(row);
  const rect = row.getBoundingClientRect();
  positionContextMenu(contextMenuEl, rect.left + 24, rect.bottom);
  moveContextMenuFocus(1);
}

/**
 * Checks whether the context menu is open
 * @returns {boolean} True while the menu shows
 */
function isContextMenuOpen() {
  return Boolean(contextMenuEl) && contextMenuEl.classList.contains("show");
}

/**
 * Moves focus to the next or previous usable menu item, wrapping around
 * @param {number} direction - 1 for next, -1 for previous
 */
function moveContextMenuFocus(direction) {
  const items = Array.from(contextMenuEl.querySelectorAll(".context-menu-item"))
    .filter((item) => !item.disabled && item.style.display !== "none");
  if (items.length === 0) {
    return;
  }
  const current = items.indexOf(document.activeElement);
  const start = current === -1 && direction < 0 ? 0 : current;
  const next = (start + direction + items.length) % items.length;
  items[next].focus({ preventScroll: true });
}

/**
 * Finds the action for a key pressed while the context menu is open
 * @param {KeyboardEvent} event - The keyboard event
 * @returns {function(): void|null} The action, or null to ignore the key
 */
function getContextMenuKeyAction(event) {
  switch (event.key) {
    case "Escape":
    case "Tab":
      return () => hideContextMenu(true);
    case "ArrowDown":
      return () => moveContextMenuFocus(1);
    case "ArrowUp":
      return () => moveContextMenuFocus(-1);
    default:
      return getContextMenuLetterAction(event);
  }
}

/**
 * Finds the menu item of a shortcut letter pressed while the menu is open
 * @param {KeyboardEvent} event - The keyboard event
 * @returns {function(): void|null} Clicks the item, or null when none matches
 */
function getContextMenuLetterAction(event) {
  if (hasModifierKey(event)) {
    return null;
  }
  const item = Array.from(contextMenuEl.querySelectorAll(".context-menu-item"))
    .find((button) => button.dataset.key === event.key.toLowerCase());
  if (!item || item.disabled || item.style.display === "none") {
    return null;
  }
  return () => item.click();
}

/**
 * While the context menu is open, the keys go to it: arrows move between
 * items, Enter or the item's letter runs it, Escape and Tab close it
 * @param {KeyboardEvent} event - The keyboard event
 * @returns {boolean} True when the menu is open
 */
function handleContextMenuKeys(event) {
  if (!isContextMenuOpen()) {
    return false;
  }
  const action = getContextMenuKeyAction(event);
  if (action) {
    event.preventDefault();
    action();
  }
  return true;
}

/**
 * Hides the context menu and clears its target row
 * @param {boolean} [restoreFocus=false] - Move focus back to the row
 */
function hideContextMenu(restoreFocus = false) {
  if (!isContextMenuOpen()) {
    return;
  }
  contextMenuEl.classList.remove("show");
  contextMenuEl.style.visibility = "";
  if (restoreFocus && contextMenuTargetRow) {
    contextMenuTargetRow.focus({ preventScroll: true });
  }
  contextMenuTargetRow = null;
}

// Dismiss the context menu on scroll or window resize (Escape is handled
// by handleContextMenuKeys). Firefox fires "resize" in extension popups
// whenever it re-measures the popup, even when the size stays the same (as
// it does right after the menu opens), so only an actual change of the
// viewport size closes the menu.
let lastViewportSize = window.innerWidth + "x" + window.innerHeight;
window.addEventListener("scroll", function () {
  hideContextMenu();
}, true);
window.addEventListener("resize", function () {
  const viewportSize = window.innerWidth + "x" + window.innerHeight;
  if (viewportSize !== lastViewportSize) {
    lastViewportSize = viewportSize;
    hideContextMenu();
  }
});

// Dismiss the menu when right-clicking anywhere outside a results row. The
// row's own contextmenu handler runs first and re-opens it, so this only
// closes a stranded menu (e.g. when right-clicking blank space or the header).
document.addEventListener("contextmenu", function (event) {
  if (!event.target.closest("#results-table tbody tr")) {
    hideContextMenu();
  }
});


// =====================================
// Action Button Feedback
// =====================================

/**
 * Marks a copy/download/Zotero button as working: its icon pulses until
 * finishButtonFeedback() is called. The button may be null (none visible)
 * or detached by a table rebuild meanwhile; both are harmless.
 * @param {HTMLButtonElement|null} button - The action button
 */
function startButtonFeedback(button) {
  if (button) {
    button.classList.remove("action-done");
    button.classList.add("action-busy");
  }
}

/**
 * Stops the working pulse and, when the action succeeded, plays a short
 * green flash. Failures only stop the pulse: the status line explains them.
 * @param {HTMLButtonElement|null} button - The action button
 * @param {boolean} succeeded - Whether the action succeeded
 */
function finishButtonFeedback(button, succeeded) {
  if (!button) {
    return;
  }
  button.classList.remove("action-busy");
  if (!succeeded) {
    return;
  }
  button.classList.add("action-done");
  button.addEventListener("animationend", function onDone(event) {
    // Ignore animations of child elements, which also bubble up here
    if (event.target === button) {
      button.classList.remove("action-done");
      button.removeEventListener("animationend", onDone);
    }
  });
}

// =====================================
// Copy BibTeX Functions
// =====================================

/**
 * Asks the background script to download a BibTeX entry from dblp. Every
 * dblp request runs there, so they all share one rate-limit queue.
 * @param {string} url - dblp BibTeX URL
 * @returns {Promise<string>} The raw BibTeX; rejects with the background's
 *   error, keeping its name ("AbortError", "HttpError") for handleBibtexError
 */
function fetchBibtex(url) {
  return new Promise((resolve, reject) => {
    browser.runtime.sendMessage(
      { script: "popup.js", type: "REQUEST_FETCH_BIBTEX", url: url },
      function (response) {
        if (browser.runtime.lastError || !response) {
          const detail = browser.runtime.lastError
            ? browser.runtime.lastError.message
            : "no response";
          reject(new Error("Could not reach the background script: " + detail));
          return;
        }
        if (!response.success) {
          const error = new Error(response.error);
          error.name = response.errorName || "Error";
          reject(error);
          return;
        }
        resolve(response.bibtex);
      }
    );
  });
}

/**
 * Fetches BibTeX from URL and applies the user's processing options.
 * @param {string} url - URL to fetch BibTeX from
 * @returns {Promise<{data: string, citationKey: string|null}>} Processed result
 */
function fetchAndProcessBibtex(url) {
  return fetchBibtex(url)
    .then(
      (data) =>
        new Promise((resolve, reject) => {
          browser.storage.local.get(
            {
              options: {
                keyRenaming: true,
                citationKeyFields: ["author", "year", "venue"],
                authorCapitalize: false,
                venueUppercase: false,
                removeTimestampBiburlBibsource: true,
                removeUrl: false,
              },
            },
            function (items) {
              try {
                resolve(processBibtexData(data, items.options));
              } catch (err) {
                reject(err);
              }
            }
          );
        })
    );
}

/**
 * Reports a BibTeX fetch/processing error to the user.
 * @param {Error} err - The error that occurred
 */
function handleBibtexError(err) {
  console.error("BibTeX action failed: ", err);
  updateStatus(describeBibtexError(err), 6000);
}

/**
 * Explains a BibTeX fetch, processing or clipboard error, and what to do
 * @param {Error} err - The error that occurred
 * @returns {string} The status message
 */
function describeBibtexError(err) {
  if (err.name === "AbortError") {
    return "Error: dblp did not send the BibTeX in time. Try again in a moment.";
  }
  if (err.name === "HttpError" || err.name === "ClipboardError") {
    return "Error: " + err.message;
  }
  if (err.message && err.message.indexOf("Invalid BibTeX") === 0) {
    return "Error: " + err.message;
  }
  return "Error: Could not get the BibTeX from dblp. Check your connection and try again.";
}

/**
 * Writes text to the clipboard, naming a failure "ClipboardError"
 * @param {string} text - The text to copy
 * @returns {Promise<void>} Settles when the text is copied
 */
function writeToClipboard(text) {
  return navigator.clipboard.writeText(text).catch(function (cause) {
    console.error("Could not copy BibTeX to clipboard: ", cause);
    const error = new Error(
      "Could not copy to the clipboard. Click inside the popup and try again."
    );
    error.name = "ClipboardError";
    throw error;
  });
}

/**
 * Fetches BibTeX from URL, applies user options, and copies to clipboard
 * @param {string} url - URL to fetch BibTeX from
 * @param {HTMLButtonElement|null} [button] - Copy button to animate
 */
window.copyBibtexToClipboard = function (url, button) {
  cancelBatch();
  startButtonFeedback(button);
  fetchAndProcessBibtex(url)
    .then(({ data, citationKey }) =>
      writeToClipboard(data).then(() => {
        finishButtonFeedback(button, true);
        updateStatus(`Copied ${citationKey || "BibTeX"} to the clipboard`, 2500);
      })
    )
    .catch((err) => {
      finishButtonFeedback(button, false);
      handleBibtexError(err);
    });
};

/**
 * Schedules revocation of a blob object URL after the browser has had time to
 * read it. Revoking synchronously can abort an in-flight download.
 * @param {string} blobUrl - The object URL to revoke
 */
function revokeBlobUrlLater(blobUrl) {
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
}

/**
 * Saves BibTeX via the downloads API (Chrome, Edge, Firefox). The download is
 * owned by the browser, so it survives the popup closing.
 * @param {string} data - Processed BibTeX
 * @param {string} filename - Suggested filename
 * @returns {Promise<boolean>} Whether the browser accepted the download
 */
async function downloadBibtexFile(data, filename) {
  const blob = new Blob([data], { type: "application/x-bibtex" });
  const blobUrl = URL.createObjectURL(blob);
  try {
    await browser.downloads.download({
      url: blobUrl,
      filename,
      saveAs: false,
    });
    return true;
  } catch (err) {
    console.error("Could not download BibTeX: ", err);
    return false;
  } finally {
    revokeBlobUrlLater(blobUrl);
  }
}

/**
 * Fetches BibTeX from URL, applies user options, and downloads it as a .bib
 * file named after the citation key.
 * @param {string} url - URL to fetch BibTeX from
 * @param {HTMLButtonElement|null} [button] - Download button to animate
 */
window.downloadBibtex = function (url, button) {
  startButtonFeedback(button);
  fetchAndProcessBibtex(url)
    .then(({ data, citationKey }) => {
      const filename = buildBibtexFilename(citationKey);
      return downloadBibtexFile(data, filename).then((saved) => {
        if (saved) {
          updateStatus(`Downloaded ${filename}`, 2500);
        } else {
          updateStatus("Error: Could not download BibTeX", 3000);
        }
        return saved;
      });
    })
    .then((saved) => finishButtonFeedback(button, saved))
    .catch((err) => {
      finishButtonFeedback(button, false);
      handleBibtexError(err);
    });
};

// =====================================
// Save to Zotero Functions
// =====================================

// Blocks concurrent saves: a double-click (or repeated Z presses) would
// otherwise import the same entry twice, duplicating it in Zotero
let zoteroSaveInFlight = false;

/**
 * Builds the keyboard hint shown above the results table, mentioning the D
 * shortcut only where downloads work and the Z shortcut only while saving to
 * Zotero is enabled.
 * @returns {string} The hint text
 */
function buildKeyboardHint() {
  const downloadPart = downloadsSupported ? "D download · " : "";
  const zoteroPart = zoteroEnabled ? "Z Zotero · " : "";
  return (
    "↑↓ select · Space toggle · Shift+↑↓ select more · C copy BibTeX · " +
    downloadPart +
    zoteroPart +
    "B dblp · O open DOI · I copy DOI · Right-click or Shift+F10: menu"
  );
}


/**
 * Creates the keyboard tip above the results. It starts open until the
 * shortcuts have been used a few times, then collapsed to one line.
 * @returns {HTMLDetailsElement} The tip
 */
function createKeyboardHint() {
  const hint = document.createElement("details");
  hint.id = "keyboard-hint";
  hint.open = shortcutUses < HINT_COLLAPSE_AFTER_USES;
  const summary = document.createElement("summary");
  summary.textContent = "Keyboard shortcuts";
  const text = document.createElement("span");
  text.className = "hint-text";
  text.textContent = buildKeyboardHint();
  hint.appendChild(summary);
  hint.appendChild(text);
  return hint;
}

/**
 * Reads the Zotero option from storage, refreshes the cached flag used by
 * the keyboard shortcut and context menu, and shows or hides the Save to
 * Zotero buttons (and the Z shortcut hint) accordingly.
 */
function refreshZoteroButtonVisibility() {
  browser.storage.local.get(
    {
      options: {
        zoteroEnabled: true,
      },
    },
    function (items) {
      zoteroEnabled = items.options.zoteroEnabled !== false;
      document.querySelectorAll(".saveZoteroButton").forEach((button) => {
        button.style.display = zoteroEnabled ? "" : "none";
      });
      const hintText = document.querySelector("#keyboard-hint .hint-text");
      if (hintText) {
        hintText.textContent = buildKeyboardHint();
      }
    }
  );
}

/**
 * Reads the configured Zotero save destination from storage. An empty
 * target means "currently selected in Zotero" (no retargeting).
 * @returns {Promise<{target: string, targetName: string}>} Destination config
 */
function getZoteroSaveOptions() {
  return new Promise((resolve) => {
    browser.storage.local.get(
      {
        options: {
          zoteroTarget: "",
          zoteroTargetName: "",
        },
      },
      function (items) {
        const target = items.options.zoteroTarget;
        resolve({
          target: isValidZoteroTargetId(target) ? target : "",
          targetName: items.options.zoteroTargetName || "",
        });
      }
    );
  });
}

/**
 * Hands the processed BibTeX entry to the background service worker, which
 * performs the connector requests. The save then survives the popup closing
 * (Chrome closes action popups on any focus loss); the response only feeds
 * the status line, so losing it is harmless.
 * @param {string} bibtex - The processed BibTeX entry
 * @param {{target: string, targetName: string}} zoteroOptions - Destination
 * @returns {Promise<{ok: boolean, message: string}>} Save outcome
 */
function requestBackgroundZoteroSave(bibtex, zoteroOptions) {
  return new Promise((resolve) => {
    browser.runtime.sendMessage(
      {
        script: "popup.js",
        type: "REQUEST_SAVE_TO_ZOTERO",
        bibtex: bibtex,
        target: zoteroOptions.target,
        targetName: zoteroOptions.targetName,
      },
      function (response) {
        if (browser.runtime.lastError || !response || !response.outcome) {
          const detail = browser.runtime.lastError
            ? browser.runtime.lastError.message
            : "no response";
          console.error("Zotero save message failed: ", detail);
          resolve({
            ok: false,
            message: "Error: could not start the Zotero save",
          });
          return;
        }
        resolve(response.outcome);
      }
    );
  });
}

/**
 * Reports a permission request that did not end in "granted". When the
 * prompt itself failed on a correctly registered manifest (some browsers
 * cannot anchor the prompt to the popup), the Options page — a regular tab
 * where prompts are reliable — is opened for the user to grant access from.
 * An explicit denial is respected without opening anything.
 * @param {string} permission - "denied" or "failed"
 */
function handleZoteroPermissionFailure(permission) {
  const manifest = browser.runtime.getManifest();
  updateStatus(zoteroPermissionFailureMessage(permission, manifest), 8000);
  if (
    permission === "failed" &&
    isZoteroPermissionDeclared(manifest) &&
    browser.runtime.openOptionsPage
  ) {
    Promise.resolve(browser.runtime.openOptionsPage()).catch(function (err) {
      console.error("Could not open the options page: ", err);
    });
  }
}

/**
 * Fetches BibTeX from URL, applies user options, and has the background
 * script import it into Zotero. The permission request comes first, while
 * still inside the click or key handler, as Firefox requires.
 * @param {string} url - URL to fetch BibTeX from
 * @param {HTMLButtonElement|null} [button] - Save to Zotero button to animate
 */
window.saveBibtexToZotero = function (url, button) {
  if (zoteroSaveInFlight) {
    return;
  }
  zoteroSaveInFlight = true;
  startButtonFeedback(button);
  let saved = false;
  // The permission prompt can stay open while the user reads it; keep a
  // persistent status so the pending state is visible (replaced as soon as
  // the request settles)
  updateStatus("Waiting for permission to connect to Zotero...", 0);
  requestZoteroPermission(browser)
    .then(function (permission) {
      if (permission !== "granted") {
        handleZoteroPermissionFailure(permission);
        return;
      }
      // Persistent status; replaced by the outcome message below
      updateStatus("Saving to Zotero...", 0);
      return Promise.all([fetchAndProcessBibtex(url), getZoteroSaveOptions()])
        .then(([processed, zoteroOptions]) =>
          requestBackgroundZoteroSave(processed.data, zoteroOptions)
        )
        .then((result) => {
          saved = result.ok;
          updateStatus(result.message, result.ok ? 3000 : 6000);
        })
        .catch(handleBibtexError);
    })
    .finally(function () {
      zoteroSaveInFlight = false;
      finishButtonFeedback(button, saved);
    });
};

// =====================================
// Pagination Functions
// =====================================

/**
 * Updates the pagination controls below the results. A single page needs
 * none.
 * @param {number} totalHits - Total number of matching publications
 * @param {number} sentHits - Number of publications in current response
 * @param {number} currentOffset - Current pagination offset
 * @param {number} [excludedCount=0] - Excluded entries (e.g. CoRR abs) in the current page
 */
function updatePaginationControls(totalHits, sentHits, currentOffset, excludedCount = 0) {
  const pagination = document.getElementById("pagination-bottom");
  if (!pagination) return;

  if (totalHits === 0) {
    pagination.textContent = "";
    return;
  }

  // Get maxResults from storage to calculate pages
  browser.storage.local.get(
    {
      options: {
        maxResults: 30,
      },
    },
    function (items) {
      const maxResults = Math.min(Math.max(items.options.maxResults, 1), 1000);
      const totalPages = Math.ceil(totalHits / maxResults);
      pagination.textContent = "";
      if (totalPages <= 1) {
        return;
      }
      pagination.appendChild(
        createPaginationControls(
          currentOffset > 0,
          currentOffset + sentHits < totalHits,
          Math.floor(currentOffset / maxResults) + 1,
          totalPages,
          // Results shown on this page (fetched minus hidden arXiv preprints)
          Math.max(0, sentHits - excludedCount)
        )
      );
      addPaginationEventListeners(currentOffset, maxResults);
    }
  );
}

/**
 * Creates one pagination button
 * @param {string} text - Button text
 * @param {string} className - Class that wires the click, when enabled
 * @param {boolean} enabled - Whether the page exists
 * @returns {HTMLButtonElement} The button
 */
function createPaginationButton(text, className, enabled) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pagination-button";
  button.textContent = text;
  if (enabled) {
    button.classList.add(className);
  } else {
    button.disabled = true;
  }
  return button;
}

/**
 * Creates pagination control elements using safe DOM methods
 * @param {boolean} hasPrevPage - Whether previous page is available
 * @param {boolean} hasNextPage - Whether next page is available
 * @param {number} currentPage - Current page number (1-indexed)
 * @param {number} totalPages - Total number of pages
 * @param {number} resultsCount - Number of results shown on the current page
 * @returns {HTMLDivElement} Container element with pagination controls
 */
function createPaginationControls(
  hasPrevPage,
  hasNextPage,
  currentPage,
  totalPages,
  resultsCount
) {
  const container = document.createElement("nav");
  container.className = "pagination-controls";
  container.setAttribute("aria-label", "Result pages");

  container.appendChild(createPaginationButton("← Prev", "prevPageButton", hasPrevPage));

  const pageInfo = document.createElement("span");
  pageInfo.className = "pagination-info";
  pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
  pageInfo.title = `${resultsCount} results on this page`;
  container.appendChild(pageInfo);

  container.appendChild(createPaginationButton("Next →", "nextPageButton", hasNextPage));

  return container;
}

/**
 * Adds click event listeners to pagination buttons (prev/next)
 * @param {number} currentOffset - Current pagination offset
 * @param {number} maxResults - Number of results per page
 */
function addPaginationEventListeners(currentOffset, maxResults) {
  const query = toDblpQuery(submittedTitle);

  // Previous page button
  document.querySelectorAll(".prevPageButton").forEach((button) => {
    button.addEventListener("click", function () {
      window.scrollTo(0, 0);
      updateStatus("Loading...", SEARCH_STATUS_FALLBACK_MS);
      sendSearchRequest({
        script: "popup.js",
        type: "REQUEST_PREVIOUS_PAGE",
        query: query,
        currentOffset: currentOffset,
        maxResults: maxResults,
      });
    });
  });

  // Next page button
  document.querySelectorAll(".nextPageButton").forEach((button) => {
    button.addEventListener("click", function () {
      window.scrollTo(0, 0);
      updateStatus("Loading...", SEARCH_STATUS_FALLBACK_MS);
      sendSearchRequest({
        script: "popup.js",
        type: "REQUEST_NEXT_PAGE",
        query: query,
        currentOffset: currentOffset,
        maxResults: maxResults,
      });
    });
  });
}
