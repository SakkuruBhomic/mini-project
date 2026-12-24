# Design Brief: Attendance Tracker (VIIT)
*Visual Identity, Motion Architecture, and UX Specification*

---

## 1. Visual Direction & Identity — Cathedral Night & Illuminated Parchment

- **Theme Philosophy**: Gothic & Medieval manuscript craftsmanship paired with modern collegiate precision. Dark mode (**Cathedral Night**) uses deep obsidian basalt surfaces (`#0B090C` / `#141016` / `#1C1620`), candlelit radial ambiance, subtle quatrefoil stone lattice texture, and burnished brass/gold hairline bevels (`rgba(212, 168, 83, 0.20)`). Light mode (**Illuminated Parchment**) evokes aged vellum (`#F2E8D5` / `#FAF4E8` / `#EFE3CE`) with sepia ink borders and royal rubric accents.
- **Primary Accent Pair**:
  - **Cathedral Night (Dark)**: **Burnished Gold Leaf (`#D4A853` / `#E1B762`)** with deep ink text (`#160F07`) on active controls and subtle cathedral crimson (`#9E2436`) ambient warmth.
  - **Illuminated Parchment (Light)**: **Royal Wax-Seal Crimson (`#8B1E2E` / `#701624`)** with vellum ink text (`#FAF4E8`) and antique gold leaf (`#9E6C24`) highlights.
- **Accessible Status Colors**:
  - **Safe (>= 75%)**: Stained-Glass Verdant Emerald (`#4ADE80` dark / `#1E6B43` light) — student is safely clear of detention rules.
  - **Borderline (65% – 74.9%)**: Torchlight Amber (`#F59E0B` dark / `#9A5B0A` light) — warning zone, actionable danger.
  - **Critical (< 65%)**: Blood-Ruby Crimson (`#F8515C` dark / `#A61B2B` light) — urgent attendance alert.
- **Threshold Constants**:
  - `SAFE_THRESHOLD = 75.0`
  - `WARNING_THRESHOLD = 65.0`
- **Dual Themes**: System preference by default with an instant, smooth manual toggle (Cathedral Night Dark / Illuminated Parchment Light) persisted in `localStorage`.

---

## 2. Typography & Scale

- **Display & Heraldic Headings**: `Cinzel` (weights 600–800, serif fallback `Georgia, 'Times New Roman', serif`) for carved titles, hero percentage gauges, skip counters, brand wordmark, and section tabs.
- **Editorial Flourish**: `Cormorant Garamond` (600–700 italic/regular) for subtitles and scholar greetings.
- **Body, Inputs & Tabular Figures**: `Plus Jakarta Sans` (with `font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1`) strictly enforced on all roll inputs, attendance counts, percentages, daywise registers, and live what-if simulators so digits remain unambiguous and jitter-free.
- **Type Scale & Spacing**:
  - Hero display: `38px` / `1.14` (Bold 700)
  - Section titles: `17px – 20px` / `1.3` (Bold 700)
  - Body & labels: `14px – 15px` / `1.5` (Medium 500–600)
  - Microcopy / tags: `11px – 12px` / `1.3` (Bold 700)
  - Architectural radii: `6px`, `10px`, `14px`.

---

## 3. Motion System & Physics

- **Timing Tokens**:
  - Micro-interactions: `140ms` (press, hover, toggle)
  - State morphing: `260ms`
  - Entrance animations: `480ms – 520ms`
  - Easing curve: `cubic-bezier(0.22, 1, 0.36, 1)` (snappy spring deceleration)
- **Hardware Acceleration**: Only `transform` and `opacity` are transitioned to preserve 60/120 FPS on mobile.
- **Accessibility**: `@media (prefers-reduced-motion: reduce)` completely disables layout morphs, transforms, and number counting, falling back to instant zero-duration transitions.
- **Signature Choreography**:
  1. *Form Entrance*: Smooth entrance of badge, gothic ledger card, and animated bell chronicle strip.
  2. *Submit Feedback*: Button press feedback, skeleton shimmer with warm gold sweep.
  3. *Error Shake*: 4-point horizontal recoil (`±8px`) with crimson alert banner.
  4. *Hero Radial Meter*: SVG circle dynamically recalculates `stroke-dashoffset` from 0 to target value while the central number counts up with easing.
  5. *Subject Accordion*: Fluid expansion revealing the interactive **What-If Attendance Simulator**.

---

## 4. Key Component Architecture

1. **Header / Heraldic Bar**:
   - Pointed-arch crest emblem, college branding ("VIIT • Chronicle Sync"), direct link to **Voice Herald (`/voice`)**, Theme switcher (Cathedral Night / Illuminated Parchment), and Switch Roll control.
2. **Dual Hero Cards**:
   - Left crest card: Skip / Need period budget (`days` + `periods`) styled per status tier.
   - Right dial card: Circular SVG gauge with animated stroke matching the status tier.
3. **Today's Bell Chronicle & Interactive Simulator**:
   - Live `P1–P7` or `P1–P8` period grid separating Present (`P`), Absent (`A`), and Unmarked (`—`), paired with interactive period toggles.
4. **Filter, Sort & Subject What-If Simulator**:
   - Status chips: `All`, `Critical (<65%)`, `Borderline (65–75%)`, `Safe (≥75%)`.
   - Sort dropdown and live typewriter search input.
   - Tap-to-expand **What-If Simulator** (`-5` to `+15` classes).
5. **End-of-Day Planner & Daywise Register**:
   - Interactive leave/holiday mini-calendars, keyboard- and touch-accessible daily projection rows, and full `P1–P7`/`P1–P8` Daywise Register table.
6. **Voice Herald (`/voice`)**:
   - Dedicated Sarvam AI speech lookup console with wax-seal microphone medallion, confidence handling, and spoken summary playback.
7. **Progressive Web App (PWA)**:
   - Web App Manifest (`#0B090C` theme) and Service Worker (`att-tracker-shell-v6`) caching both `/` and `/voice` static shells while keeping `/api/*` network-only.
