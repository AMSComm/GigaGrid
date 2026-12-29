# Changelog

All notable changes to **Gigagrid** will be documented in this file.

## [v0.5.13] - 2026-12-29

### 🐛 Bug Fixes
- **Column Header & Data Row Width Alignment**:
  - Applied `boxSizing: "border-box"` to frozen header row (Row 0) and data row cell wrappers in `Grid.tsx` to match the chrome column number header cells, eliminating the cumulative `1px`-per-column border width drift across columns (including frozen columns).

---

## [v0.5.12] - 2026-12-29

### 🚀 Features & Enhancements
- **Automatic Column Alignment & Centered Frozen Header**:
  - Inferred per-column alignment in a single pass from the initial 100-row auto-fit sample (`computeAllColumnAlignments`): numeric columns (excluding leading-zero identifiers) align **right**, fixed-format dates/times and strict fixed-length codes align **center**, and variable text aligns **left**.
  - Centered all frozen header row (Row 0) cells when Freeze Header is enabled, using pre-allocated static cell styles in `Cell.tsx` to preserve virtual-scroll performance.
- **Multi-Value List Filtering (`Is one of (list)` & `Contains any of (list)`)**:
  - Added `inList` and `containsAny` filter conditions supporting newline- or comma-separated multi-value lists—ideal when a column exceeds 1,000 unique values.
  - Backed `inList` with a pre-compiled `HashSet` (O(1) lookup) and stack-buffered ASCII lowercasing (`with_lowercased`) in Rust for zero per-row heap allocations on large files.

### 🐛 Bug Fixes
- **Column Header Filter Icon Spacing**:
  - Reserved horizontal padding (`MIN_CHROME_COL_WIDTH = 64`, `CHROME_HEADER_FILTER_RESERVE = 48`) and added symmetric header cell padding so narrow columns (1–2 digits) no longer overlap the column filter icon.
- **Default Column Filter Condition**:
  - Defaulted `ColumnFilterPopover` to `Text contains` with auto-focused input, treating an empty value identically to `None` across both frontend criteria and Rust `FilterCriterion::is_active`.

---

## [v0.5.11] - 2026-12-29

### 🎨 Visual & Typography
- **Switched Bundled Grid Font to `Gigagrid Mono` (`WOFF2`)**:
  - Replaced `UDEV Gothic` with a lightweight, Nerd-Font-free WOFF2 subset derived from `Firple VN` (`Fira Code` + `IBM Plex Sans JP`, renamed to `Gigagrid Mono` under SIL Open Font License 1.1 with attribution in `OFL-GigagridMono.txt`).
  - Reduced bundled font assets from ~7.4 MB down to **~2.1 MB** (`Regular` 1,063 KB + `Bold` 1,091 KB) while preserving full Latin, Vietnamese, and Japanese (Kana + 6,746 Kanji) glyph coverage and exact 1:2 halfwidth/fullwidth column alignment.
  - Disabled programming ligatures (`font-variant-ligatures: none`) inside the grid so operators such as `!=`, `->`, and `>=` render faithfully as raw cell text.

---

## [v0.5.10] - 2026-12-25

### 🚀 Features & Enhancements
- **Bundled Monospace Font (`UDEV Gothic`)**:
  - Embedded `UDEV Gothic` (Regular & Bold, SIL Open Font License 1.1) directly into the application bundle so the data grid renders consistently across macOS, Windows, and Linux without requiring system font installation.
  - Provides full Latin, Vietnamese, and Japanese (Hiragana, Katakana, half-width Katakana, and Kanji) coverage with accurate 1:2 halfwidth/fullwidth alignment and Canvas 2D auto-fit column width measurement.

### 🐛 Bug Fixes
- **Isolate Dialog & Popover Keyboard Shortcuts**:
  - Fixed `Cmd/Ctrl+A`, `Cmd/Ctrl+V`, `Cmd/Ctrl+C`, `Cmd/Ctrl+Z`, arrow keys, and `Enter` leaking from `ColumnFilterPopover` inputs/controls to the underlying grid (`selectAll`, `pasteSelection`, `copySelection`, `undo`, navigation, cell edit).
  - Hardened global and grid shortcut guards (`isTextInputTarget`, `shouldYieldShortcutToOverlay`, `hasOpenBlockingOverlay`) so native text selection and clipboard shortcuts stay scoped to active inputs, popovers, and modal dialogs (`ColumnFilterPopover`, `SearchPanel`, `Goto`, `UpdateDialog`).

---

## [v0.5.9] - 2026-11-12

### 🚀 Features & Enhancements
- **Google Sheets-Style Column Filtering**:
  - Transformed filtering into an intuitive column-level system matching Google Sheets / Excel UX while preserving high-speed streaming on GB-scale files.
  - **Column Header Funnel & Context Menu**: Direct funnel icon button on each column header (with active styling when filtered) and right-click context menu action "Filter this column…" on both chrome headers and frozen header rows.
  - **Block 1: Sort**: Quick one-click `Sort A → Z` and `Sort Z → A` with natural numeric and alphanumeric comparisons.
  - **Block 2: Filter by Condition**: 11 operator conditions (*Is empty, Is not empty, Text contains, Text does not contain, Text starts with, Text ends with, Text is exactly, Greater than, Greater than or equal, Less than, Less than or equal*).
  - **Block 3: Filter by Values**:
    - High-performance Rust streaming scanner retrieves unique column values with search filtering, `Select all` / `Clear` toggles, and dedicated `(Blanks)` handling for empty cells.
    - **GB-Scale Safeguard**: When a column contains >1,000 distinct values, scanner aborts in <2ms and provides clear UX guidance: *"Over 1,000 unique values. Use filter by condition or search above."*
  - **Multi-Column Logic**: Strict AND logic across columns and OR logic within selected values of any column.
  - **Global Toolbar Indicator**: Clean active filter count badge on the toolbar with a 1-click "Clear all filters" button and "Re-apply filter" shortcut (`Cmd+Shift+R`).
  - **Keyboard Shortcut**: `Cmd+Shift+F` / `Ctrl+Shift+F` instantly opens the column filter popover for the currently focused column.
- **Isolated Multi-Tab Filter Persistence**:
  - Saved column filters directly within `Tab` state, guaranteeing filter configurations, filtered row counts, and cached views persist seamlessly when switching tabs.

---

## [v0.5.8] - 2026-11-11

### 🐛 Bug Fixes
- **Preserve Filter State Across Tab Switches**:
  - Lifted filter criteria configuration (`filterRules`) and active filter count (`appliedFilterCount`) from local `Toolbar` component state to `Tab` state in `App.tsx`.
  - Prevented filter rules and active state from resetting when switching between tabs.
  - Retained toolbar filter active indicator (`Filters (N active)`) and popover condition rules when returning to previously filtered tabs.
  - Ensured the "Clear" button remains accessible and "Re-apply filter" (`Cmd+Shift+R`) preserves the current tab's active filter criteria without resetting the view.
  - Added unit test suite for filter rule transformations and multi-tab state isolation.

---

## [v0.5.7] - 2026-10-16

### 🚀 Features & Enhancements
- **Auto-Fit Column Widths on File Open**:
  - Automatically calculates and adjusts all column widths to fit content and headers immediately upon opening a file or tab.
  - Dynamically measures text metrics across sampled rows (`INITIAL_AUTOFIT_SAMPLE_ROWS = 100`) and headers using Canvas 2D font metrics, with horizontal cell padding (`CELL_HORIZONTAL_PADDING = 24px`) clamped between `MIN_COL_WIDTH = 40px` and `MAX_AUTOFIT_COL_WIDTH = 800px`.
  - Non-intrusive: Performs initial auto-fit once per tab/file open without overwriting manual column resizes or interfering during scrolling/editing.
  - **Select All Header Double-Click**: Double-clicking the top-left select-all corner header cell now automatically recalculates and auto-fits all columns across the grid (standard spreadsheet behavior).
  - **Context Menu Action**: Added "Auto-fit all columns" action to the column header right-click context menu.

---

## [v0.5.6] - 2026-10-16

### 🚀 Features & Enhancements
- **Reload from Disk**:
  - Added dedicated "Reload from disk" button with spinning reload indicator in the toolbar File operations group.
  - Global `Cmd+R` / `Ctrl+R` and `F5` shortcuts to reload the active tab from disk, intercepting browser webview reload so open tabs are never lost.
  - Added native menu item `File -> Reload from Disk` (`CmdOrCtrl+R`).
  - Safe discard protection: Prompts with confirmation dialog if the active file has unsaved edits before reloading.
  - Complete state reset: Re-indexes file from disk, updates row count and canonical column count, clears in-memory edit overlay, resets active view/sort/filter states, and refreshes the grid cache immediately.
  - Refined toolbar UX: "Re-apply filter" button now only displays when filtering is active (`filterActive`), eliminating UI confusion with reload.
- **Active Selection Header Highlighting**:
  - Added visual highlight indicators on row number gutters and column header labels matching the active cell selection range.
  - Fully integrated with sticky frozen headers and frozen first column in both light and dark themes.
- **Global Grid Select All**:
  - Global `Cmd+A` / `Ctrl+A` cell range selection across all table cells while properly preserving standard native text selection inside active text inputs, textareas, and cell editors.
  - Suppressed accidental browser text selection across gutter numbers and column headers (`user-select: none`).

---

## [v0.5.5] - 2026-10-15

### 🚀 Features & Enhancements
- **Auto-Fit Column Width on Double Click**: Double-clicking the column resize handle now automatically calculates and snaps the column width to fit its content:
  - **Dynamic Content Measurement**: Measures column headers, chrome labels, and all cached row values using Canvas 2D font metrics (`Inter 13px`) with a robust headless fallback, respecting horizontal cell padding (`CELL_HORIZONTAL_PADDING = 24px`) and bounds (`[40px, 800px]`).
  - **Multi-Column Selection Support**: When multiple columns are selected, double-clicking any selected column's resize handle auto-fits all selected columns simultaneously (matching Excel/Google Sheets behavior).
  - **Ergonomic Resize Handle**: Expanded the resize target area to 6px (`right: -3px`, `zIndex: 2`) centered directly on the column border for easy targeting without accidental drag jitter.
  - **Context Menu Action**: Added a direct "Auto-fit column width" action to the column header right-click context menu.
  - **Frozen Header Support**: Embedded the resize and auto-fit handle into the sticky pinned header row (`frozenRow`) as well as the chrome header row.

### 🐛 Bug Fixes & CI Improvements
- **Automatic Release Notes Sync in Updater**: Fixed an issue where the updater dialog displayed a static generic "Highlights" template instead of the release changelog:
  - **CI Workflow Changelog Extraction**: Enhanced `.github/workflows/release.yml` to automatically extract the release section from `CHANGELOG.md` and inject it directly into `tauri-action`'s `releaseBody`, ensuring `latest.json` contains the full changelog upon initial generation.
  - **Smart Client Fallback**: Enhanced client-side `checkForAppUpdates` in `updater.ts` to detect boilerplate "Highlights" notes and fetch the detailed release notes directly from GitHub Releases API.

---

## [v0.5.4] - 2026-10-14

### 🚀 Features & Performance Optimizations
- **Large Dataset Smooth Scrolling Optimization**: Drastically reduced scrolling stutter and CPU overhead on multi-million row files (e.g. 2M rows × 30 columns):
  - **Scroll Throttling via `requestAnimationFrame`**: Throttled high-frequency scroll events (up to 120Hz on macOS trackpads) to sync directly with display refresh rate, eliminating duplicate React render cycles.
  - **Lightweight Static Cell Rendering**: Extracted text editing into an on-demand `<EditingCell>` component. Static non-editing cells (99.9% of cells on screen) now render as pure, hook-free DOM elements wrapped with `React.memo`, removing 4,500+ hook evaluations per scroll frame.
  - **Eliminated Cascading App Root Re-renders**: Deduplicated selection stats emissions so uncached row fetching no longer triggers redundant state updates across the root `App` component.
  - **Sliding Window Prefetch & Smart Cache**: Expanded prefetch buffer around the visible viewport and retained nearby rows upon cache pruning instead of wiping the entire cache.
  - **Backend Contiguous Batch Read**: Added single-seek, single-read batch row parsing (`read_rows`) in Rust when reading sequential unmodified rows, fetching 100 rows in under 1 millisecond.

### 🐛 Bug Fixes
- **Cell Selection on Frozen Columns & Headers**: Fixed an issue where cells in frozen sticky columns were not visually highlighted when selected due to background property overrides. Combined the selection highlight with an opaque background (`linear-gradient(...) var(--bg)`), ensuring selections are clearly visible while preventing scrolling content from bleeding through. Added full mouse selection and gutter click support to the pinned header row (`freezeHeader`).

---

## [v0.5.3] - 2026-10-12

### 🚀 Features & Enhancements
- **Preserve Pinned Header During Filter & Sort**: Ensured that the first row of the CSV file (row 0, column header titles) is permanently preserved at index 0 when `freezeHeader` is enabled. Multi-criteria filtering and sorting now evaluate strictly against data rows (row 1+), preventing data rows from masquerading as headers and ensuring the real headers never vanish under filtered views.
- **Dynamic View Sync on Freeze Header Toggle**: Added the `set_freeze_header` backend IPC command to automatically recompute active filtered/sorted views and invalidate cell caches whenever users toggle sticky header on or off.
- **Per-Condition Filter Enable/Disable Toggles**: Added individual toggle checkboxes to each filter condition in the multi-criteria filter popover. Users can temporarily disable specific rules without deleting them, allowing rapid comparison between filtered views while preserving typed search queries and column selections.

---

## [v0.5.2] - 2026-10-12

### 🚀 Features & Enhancements
- **High-Performance Filter Engine (30x Speedup)**: Redesigned multi-criteria filtering to use buffered sequential disk streaming (2MB buffer) and column byte-slice matching. Searching 500,000+ rows on a 683MB CSV now completes in ~730ms instead of >20s, eliminating millions of redundant syscalls and memory allocations.
- **Asynchronous Non-Blocking Execution**: Shifted filter, sort, and view-rebuilding operations to asynchronous background threads (`spawn_blocking`) without holding the global application lock, ensuring fluid UI responsiveness and preventing OS/watchdog termination on massive datasets.
- **IME Composition Guard**: Prevented premature filter application while confirming IME candidates (Japanese, Vietnamese Telex, Chinese, etc.). Filter only applies on clicking "Apply" or pressing Enter outside composition mode.
- **Filter Loading State**: Added explicit disabled and "Applying…" loading states to filter buttons to give clear visual feedback and prevent accidental duplicate execution.
- **Graceful Error Handling**: Wrapped all IPC data fetching and filtering invocations with robust error capture, presenting actionable error notifications on the status bar rather than risking crashes.

---

## [v0.5.1] - 2026-10-12

### 🚀 Features & Enhancements
- **Cell Editing Under Active Filter**: Enabled inline cell editing and paste operations while multi-criteria filters are active, following the Excel/Google Sheets frozen filter view model. Filtered rows remain locked in place during and immediately after cell commits without unexpected row shifts or premature exclusions.
- **Backend View Remapping**: Added coordinate remapping in backend commands (`set_cell`, `set_cells_batch`) to correctly translate display row indices to logical row coordinates via `open_file.view`, preventing data corruption across filtered views.
- **Visual Modified Indicator**: Highlighted edited cells with an amber indicator dot (`#f59e0b`) in the top-right corner to indicate modified content within the current filter session.
- **Re-apply Filter Action & Shortcut**: Added a dedicated "Re-apply filter" toolbar button and shortcut (`Cmd/Ctrl + Shift + R`) to allow users to manually re-evaluate active filter criteria when ready, updating the row set and clearing modified markers.

---

## [v0.5.0] - 2026-09-26

### 🚀 Features & Enhancements
- **Keyboard Shortcuts on Toolbar Buttons**: Added visual shortcut badges to functional toolbar buttons (`⌘O` / `Ctrl+O`, `⌘S` / `Ctrl+S`, `⌘F` / `Ctrl+F`, `⇧⌘F` / `Ctrl+Shift+F`, `⌘L` / `F5`, `⌘Z` / `Ctrl+Z`, `⇧⌘Z` / `Ctrl+Shift+Z`, `⌘N` / `Ctrl+N`) for immediate discoverability and high-efficiency keyboard workflows.
- **Global Keybindings Expansion**: Implemented global shortcuts for jumping to rows/columns (`Cmd/Ctrl + L` / `F5`), opening the multi-criteria filter popover (`Cmd/Ctrl + Shift + F`), toggling and stepping through search results (`Cmd/Ctrl + G` / `Cmd/Ctrl + Shift + G`), and quick tab cycling.
- **Toolbar Layout Reorganization**: Reorganized toolbar into distinct functional groups (History/Undo, Data Tools & Inspection, File Management) separated by subtle vertical dividers, moving file actions (`New`, `Open`, `Save`) cleanly to the right side of the toolbar.
- **Status Bar Version & Updater Anchor**: Relocated the "Check for Updates" version badge from the top toolbar to the bottom-right status bar, streamlining the primary workspace header while keeping update status accessible.

---

## [v0.4.4] - 2026-09-26

### 🐛 Bug Fixes
- **Sticky Chrome TopCover in Virtual Scroll Bounds**: Fixed an issue where the very last row in massive datasets (e.g. 2,000,000 rows) was cut off and could not be scrolled completely into view. Included the height of sticky column headers and frozen rows (`topCover`) into both physical and virtual scroll boundary computations, ensuring the last row sits 100% flush at the bottom of the viewport with zero clipping.
- **Frozen Header Container DOM Stabilization**: Ensured the frozen header bar container remains stable in the DOM with placeholders while row 0 loads asynchronously, eliminating layout jitter and preserving exact scroll coordinates from initial render.

---

## [v0.4.3] - 2026-09-25

### 🐛 Bug Fixes
- **Virtual Scroll Height Scaling (>1M Rows)**: Overcame the browser's hard DOM element height limit (~33.55M px) via virtual scroll stretching and height scaling. Gigagrid can now smoothly scroll, jump, and navigate through millions of rows all the way to the end without hitting container ceilings.
- **Scroll Position Mapping**: Linearly maps physical container scroll positions to virtual row coordinates, ensuring `scrollToRow`, arrow-key navigation, and search result jumping work across datasets of any scale.
- **Error Boundary & Crash Resilience**: Added a root React `ErrorBoundary` and global error handling to safeguard against unexpected runtime or IPC errors, preventing white-screen crashes.

---

## [v0.4.2] - 2026-09-24

### 🐛 Bug Fixes
- **Dynamic Row Gutter Sizing**: Scaled the row-number gutter width dynamically according to total dataset rows (`rowCount`), preventing line numbers on large datasets (hundreds of thousands or millions of rows) from expanding and causing horizontal misalignment between column headers and data rows.
- **Unified Fixed Gutter Dimensions**: Pinned `width`, `minWidth`, and `maxWidth` across the top-left header corner, frozen row, and all virtualized rows to ensure pixel-perfect vertical alignment at any scroll depth.

---

## [v0.4.1] - 2026-09-24

### 🐛 Bug Fixes
- **Filter Popover Alignment & Overflow**: Aligned the multi-criteria filter popover to the right edge expanding towards the left (`right: 0`), preventing viewport boundary overflow and eliminating unwanted horizontal and vertical window-level scrollbars.
- **Responsive Sizing**: Adjusted filter criteria column selection width (`100px`) and search input (`minWidth: 0, flex: 1`) with bounds capping (`maxWidth: min(320px, calc(100vw - 24px))`) to ensure clean rendering across all window resolutions.
- **Window Scroll Guard**: Pinned `overflow: hidden` on root `html, body` to maintain strict desktop application viewport boundaries.

---

## [v0.4.0] - 2026-09-24

### 🚀 Features & Enhancements
- **Multi-Criteria Filter Popover**: Replaced the single inline filter text input with a dedicated Filter button and Popover dropdown. Supports filtering by a specific column or all columns, combined with AND logic and case-insensitive matching.
- **Selection Statistics (Count & Sum)**: Enhanced status bar selection readout displaying selected cells, rows, and columns, with automatic calculation of Count and Sum for numeric cells.
- **High-Performance Hybrid Calculation**: Zero-latency instant JavaScript calculation for visible/cached rows, and debounced asynchronous Rust core evaluation (`get_selection_stats`) for large/GB-scale selections without UI lag.

---

## [v0.3.1] - 2026-09-23

### ⚙️ Architecture & Standardization
- **Modern Package Management**: Migrated from npm to `pnpm 11.0.9` with deterministic lockfile.
- **Core Ecosystem Upgrade**: Upgraded React to `^19.2.8` (React 19.3 runtime), Tauri core to `^2.11.1`, and `@tauri-apps/plugin-updater` to `^2.12.0`.
- **High-Speed Linting**: Integrated Oxlint (`^1.81.0`) with automated validation steps across local scripts and GitHub Actions workflows.
- **CI/CD Alignment**: Synchronized GitHub Actions release and quality workflows with frozen lockfile support and automated release notes synchronization.
- **Licensing & Identity**: Standardized MIT License attribution to AM Software.

---

## [v0.3.0] - 2026-09-22

### 🚀 Features & Enhancements
- **Drag-and-Drop File Opening**: Drag any CSV/TSV file directly onto the window with visual drop zone feedback.
- **Linux Platform Support**: Full native packaging for Ubuntu/Debian (`.deb`) and AppImage.

### ⚡ Performance & Byte-Offset Indexing
- **Instant GB File Seeking**: Zero-memory full-load with O(1) row lookups.
- **Multi-Tab Architecture**: Open and switch between multiple large files seamlessly (up to 10 tabs).

### 🛠️ Maintenance & Branding
- **AM Software Ownership**: Updated repository metadata, author attribution, and documentation.

---

## [v0.2.3] - 2026-09-18

### 🚀 Features & Enhancements
- **Tab Open Shortcut (`Cmd/Ctrl + O`)**: Fast native file picker shortcut for opening CSV/TSV documents.
- **TSV Detection & Switching**: Enhanced tab-separated values support with automatic delimiter switching.
- **Status Bar Popovers**: Improved interaction and visual alignment for format, encoding, and line-ending selectors.

### 🧪 Testing & Reliability
- **Selector Stability**: Restored visual-check test selectors and mocked dialog handling for automated UI tests.

---

## [v0.2.2] - 2026-09-17

### 🚀 Features & Enhancements
- **Keyboard Shortcuts**: Added `Cmd/Ctrl + W` to close active tabs and `Cmd/Ctrl + S` to save.
- **Encoding & Line Ending Conversion**: Live switching and conversion between UTF-8, Shift-JIS, Windows-1252, CRLF, and LF.

---

## [v0.2.1] - 2026-09-15

### 🎨 Visual & Identity
- **Adaptive Tab Sizing**: Flexible tab widths with automatic label truncation and smart close button visibility.
- **Floating Find & Replace Panel**: Compact overlay at the top-right corner with auto-select on open (`Cmd/Ctrl + F`).
- **Tab Focus Guard**: Automatically focuses existing tab when attempting to reopen an already active file path.

---

## [v0.2.0] - 2026-09-12

### 🚀 Features & Enhancements
- **Column Freezing**: Freeze N leading columns for persistent row headers during horizontal scrolling.
- **Ragged Row Flagging**: Automatically flags malformed rows with mismatched column counts.
- **Recent Files Quick List**: Easily reopen recently accessed files.
- **4-Way Delimiter Sniffer**: Automatic detection of comma, tab, semicolon, and pipe delimiters.

### 🎨 Visual & Identity
- **Refined Toolbar Groups**: Reorganized toolbar into distinct functional groups with improved icons.
- **Status Bar Error Notifications**: Moved error banners into the non-intrusive bottom status bar.

---

## [v0.1.4] - 2026-09-11

### 🚀 Features & Enhancements
- **Full-Text Find & Replace**: Instant search with forward/backward navigation and single/batch replace.
- **Context Menu Cell Operations**: Insert and delete rows/columns directly from the right-click context menu.

---

## [v0.1.3] - 2026-09-11

### 🔒 Security & Auto-Update
- **Signed Auto-Update Keypair**: Regenerated updater keypair and verification flow.

---

## [v0.1.2] - 2026-09-11

### 🐛 Bug Fixes & Stability
- **Cell Auto-Scroll Precision**: Resolved cell auto-scroll offset under header/gutter boundaries.
- **Scrollbar Interaction**: Prevented edit box from prematurely closing during scrollbar drag.

---

## [v0.1.1] - 2026-09-10

### 🐛 Bug Fixes & Cross-Platform Stability
- **Cross-Platform Event Handling**: Gated macOS-specific `RunEvent::Opened` to fix Windows and Linux compilation.
- **Multi-Tab Backend**: Completed multi-document state engine in Rust.

---

## [v0.1.0] - 2026-09-10

### 🚀 Initial Desktop Release
- **Byte-Offset Virtualized CSV Viewer**: Instant GB-scale tabular viewing without loading entire files into RAM.
- **In-Place Cell Editing**: Fast inline editing with full Undo/Redo stack.
- **Multi-Cell Selection**: Range selection and TSV clipboard copy/paste compatible with Excel and Google Sheets.
- **Multi-Platform Support**: Packaged for macOS, Windows, and Linux via Tauri v2.
