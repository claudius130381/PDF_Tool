# SDD ledger — plan: docs/superpowers/plans/2027-01-01-pdf-werkzeug-stufe-1.md

Spec: docs/superpowers/specs/2027-01-01-pdf-werkzeug-design.md (approved 2027-01-01)
Branch: stufe-1 (from main 04a698d, which holds only docs). Execution: subagent-driven.
Skill dir: .../rpm/plugin_01JETPTMWTgidsotmEhVkQTG/skills/subagent-driven-development
Implementer/reviewer model: sonnet for tasks; final review on most capable.

## Pre-flight scan

| Tasks | Produces / consumes | Found |
|---|---|---|
| 1 self | git init, download, runner | git init already done by controller; download needs user consent |
| 1→all | runner API test/assert*; "Tests ausführen" via browser | subagents need a CLI way to run browser tests |
| 2→4,7 | makeTransform | consistent |
| 2→9,13 | fitRect added to coords.js in T9, consumed T13 | consistent |
| 3→4,5,14 | createState/createStore, actions | consistent |
| 4→5,7,8,14 | openPdf, createViewer, fixtures | consistent; workerSrc must be relative (T6 step 1) |
| 5→7,8,9,14 | exportPdf(state,{flatten}) -> {bytes,warnings} | consistent |
| 7→10,11,12 | registerRenderer/registerDrawer/registerTool, renderElement | consistent |
| 7↔11 | annotation /F 4 vs note on flatten /F 196 | consistent (note is the stated exception) |
| 8↔14 | form layer only for d1; removed pages' fields | consistent |
| 9→13 | storage.js, image drawing in export | consistent |
| 15 | storage.js draft store created in T9 DB version 1 | consistent |
| 16 | PRECACHE must list all files | consistent |
| 6 | needs user's GitHub account and push consent | stop-and-ask item |
| each task self | tests vs code | T7 rotated-page test wording is loose (AP matrix = 90° rotation); acceptable, reviewer judges |

Ruling: skip Task 1 Step 1 (git init) — controller did it, branch stufe-1 — none.
Ruling: Task 1 Step 2 (vendor download) and the vendor import check in Step 6 are deferred to a "Task 1b" right before Task 4, after the user consents in chat — download is a stop-and-ask action — Task 4 cannot start without it.
Ruling: add tests/run.sh (headless Chrome, prints #summary, exit 1 on failure) to Task 1 so subagents can run browser tests from the shell — plan only describes manual browser reading — small extra file.
Ruling: git identity set locally to "PDF-Werkzeug <pdf-werkzeug@localhost>" because none was configured and the repo will be public — user may change before first push.
Ruling: commits end with the Co-Authored-By line for Claude Fable 5.2.

## Progress
Task 1: complete (commits 04a698d..d91717b, review clean) — vendor download still open as Task 1b (awaiting user consent).
Deferred minors from Task 1 review, folded into Task 2 dispatch as a first commit "Testseite härten": (1) error+unhandledrejection listeners at module top level; (2) await promises returned by assertThrows in run(); (3) negative tests for each assert helper incl. assertClose; (4) reject missing/empty codeOrText; (5) count non-test failures separately in total; (6) launch.json bind 127.0.0.1.
Ruling: bind local server to 127.0.0.1 — iPhone testing goes via GitHub Pages, so LAN exposure of the folder buys nothing — none.
Note: implementers use their own model's Co-Authored-By trailer (Sonnet 5.6); accepted.
Test registration: add name to tests/manifest.js. Run: bash tests/run.sh [name].
Task 1b: complete (vendor libs committed, tests/vendor.test.js, suite 20 passing). Task 2 implemented d91717b..443d01e, in review.
Task 2: complete (commits d91717b..443d01e, review clean). HEAD now ad5d07c (vendor).
Deferred minors Task 2: coords tests thin at 180/270 + offset box (folded into Task 3 dispatch as extra commit); runner track() thenable lacks catch/finally; top-level assertThrows attributed to first test; no regression tests for runner hardening — left for final review.
Task 3: dispatched, BASE ad5d07c.
Task 3: implemented ad5d07c..89772d3 (suite 38), in review. Notes: addImage+addElement need same coalesceKey for one undo step; unknown pageId throws UNKNOWN_PAGE.
Task 3: complete (commits ad5d07c..89772d3, review clean).
Deferred minors Task 3 folded into Task 4 dispatch as first commit "Modell härten": no-op update/removeElement with unknown id → no undo step; movePage validates toIndex (throws BAD_INDEX); appendDoc with existing docId throws DUPLICATE_DOC; drop stray rotatePage in test; test that a different/no coalesceKey ends a group.
Ruling: visual checks by subagents use headless Chrome screenshots via a dev page tests/view.html?fixture=<name>&scale=<n> (not part of the app, not precached) — subagents cannot drive a browser by hand — a little extra dev code.
Task 4: dispatched, BASE 89772d3.
Task 4: implemented 89772d3..f2ffd4b (suite 60), in review. Notes: getPdfFor(docId) must return openPdf result synchronously; zoom may go below 25% for fit-width; pdf.js standard fonts/CMaps not vendored (needs extra download + user consent; raise with user); owner-password PDFs open silently → Task 5 export must handle (pdf-lib ignoreEncryption or message); viewer.js 463 lines.
Task 4: review → Needs fixes. Important: (1) stale detail render overwrites correct one (covered early-return doesn't cancel); (2) page.cleanup() never called. Fix round 1 dispatched to implementer ac427673692422754, FIX_BASE f2ffd4b.
Task 4: minor (deferred): zoom-out lower bound uses current page fitScale → can zoom in on mixed docs (use Math.min(MIN_SCALE, fitScale(), scale))
Task 4: minor (deferred): quiet timer can fire during pinch
Task 4: minor (deferred): two-finger pan/tap turns off fit-width (setScale(scale*1))
Task 4: minor (deferred): render failures only logged, page stays white
Task 4: minor (deferred): viewer tests lack refresh()/rotation/release/scroll-detail coverage; fixed 600ms wait in 800% test
Task 4: minor (deferred): error banner cannot be dismissed (main.js)
Task 4: minor (deferred): viewer.js 463 lines; split gestures into own module before Tasks 8/10
Task 4: controller observation: first page takes 2-3 s to appear in tests/view.html (may be fixture generation); check in Task 5 with real open.
Task 4: fix round 1/5 (2 addressed, 0 open; commits f2ffd4b..cbb58a8)
Task 4: complete (commits 89772d3..cbb58a8, review clean after round 1)
Task 4: minor (deferred): three new viewer tests use fixed sleeps 400-1000 ms (flaky risk)
Ruling: PDFs that pdf-lib reports as encrypted (owner password) are refused at open with code 'PROTECTED' / „Dieses PDF ist geschützt und kann hier nicht bearbeitet werden.“ — otherwise the user edits and then cannot save — some openable PDFs are rejected. Carried into Task 5.
Task 5: dispatched, BASE cbb58a8.
Task 5: implemented cbb58a8..2f00532 (suite 93), in review. Concerns: long export may lose user activation → share/dialog refused → falls back to download and marks saved; 'Seiten' disabled; zoom buttons hidden <768px; discard-confirm added.
Task 5: review → Needs fixes. Important: (1) refused share/dialog silently becomes "saved" download (user activation lost after async export); (2) save.test last test asserts nothing, download path untested. Controller finding (3): in mobile emulation (375x812, dpr2, touch, Android UA) pages stay white, canvas.base width 0. Fix round 1 dispatched to a4517eda13570daed, FIX_BASE 2f00532.
Ruling: export runs when the save sheet opens / switch changes; confirm calls saveBytes immediately; download path announced „Als Download gespeichert: <Name>“ — replaces earlier order to keep user activation on iPhone.
Ruling: zoom buttons hidden <768px stands (design's iPhone sketch has none; pinch zooms) — fit-width unreachable on phone; deferred minor: double-tap to fit width.
Task 5: minor (deferred): warnings shown in red error box; dark-mode accent contrast 2.8:1; toolbar lacks arrow-key nav; ui tests: size loop passes on zero elements, fixed 500ms sleep, keydown/beforeunload wiring untested; isEncrypted parses every PDF twice on open (cost on large plans unmeasured); export error after cancel still shows message; download URL revoked after 60 s.
User asked about moving to cloud: not available (no_github_remote). Needs repo URL from user; before move commit the ledger into the repo.
Task 5 fix round 1 (in progress): a27919f fixes findings 1+2 (suite 103). Finding 3 (white pages in mobile emulation): implementer found no app bug — hidden browser pane produces no frames (rAF/IntersectionObserver idle). Accepted as environment artefact; real check happens on the user's iPhone in Task 6. Note: headless Chrome cannot go narrower than ~500 px window, so phone-width screenshots from the shell are unreliable.
Ruling: after a refused dialog/share the sheet offers „Stattdessen herunterladen“ — otherwise a platform that always refuses cannot save at all — extra button. Sent to implementer as addition to round 1.
GitHub: remote origin = https://github.com/claudius130381/PDF_Tool.git (empty, reachable). Push failed: no credentials on the Mac; user must create a fine-grained token and run the push command once. Not yet pushed.
Task 5 fix round 1: commits 2f00532..2df8163 (suite 107), re-review dispatched.
Task 5: fix round 1/5 (3 addressed, 0 open; commits 2f00532..2df8163)
Task 5: complete (commits cbb58a8..2df8163, review clean after round 1)
Task 5: minor (deferred): savesheet deliver() finally not guarded by `mine === opening` (cancel+reopen+tap race)
Task 5: minor (deferred): misplaced comment above downloadBytes in js/save.js
Task 6: BLOCKED on user (push needs their token; Pages setup). Ruling: proceed with Task 7 meanwhile — Task 7 does not depend on hosting — iPhone real-device checks accumulate.
Task 7: dispatched, BASE 2df8163, model opus (keystone: export framework).
GitHub: user pushed main (04a698d) and stufe-1 (2df8163) on 2027-01-01. Pages source must be branch stufe-1, folder / → https://claudius130381.github.io/PDF_Tool/ (user sets it). No absolute paths in index.html/js/css.
User consent 2027-01-01: controller may push to origin stufe-1 after each approved task without asking (only stufe-1; not main).
GitHub Pages live: https://claudius130381.github.io/PDF_Tool/ (branch stufe-1). User asked to test open/zoom/save on iPhone; result pending.
Task 7: implemented 2df8163..fbf9527 (suite 162), in review (opus).
Ruling: on rotated pages the text annotation /Rect is the bbox of the rotated appearance (rect [100,700,128.8,900] on makeRotatedPdf; test pins rect[1]≈700) — follows controller rotation rule, overrides brief's rect[3]≈700 — none.
Carry forward: Task 11 needs a single-tap hook in overlay (only onDoubleTap exists); Task 12 needs two annotations per element (renderElement returns one); drag/resize/typing write once on release/blur (one undo step, coalesceKey unused); addRotation not yet written by export (Task 14) but text already oriented for it.
Task 6: complete except README (user confirmed on real iPhone 2027-01-01: pages display, zoom and save all work at https://claudius130381.github.io/PDF_Tool/). White pages were a preview-pane artefact. README.md still to add (fold into a later task).
Task 7: review (opus) → Needs fixes. Important: (1) touch hit area for text 10 px / marks 30 px at 390 px; (2) AP stream clips Ä/Ö/Ü/É tops (BASELINE 0.87 → ~0.94); (3) tap on another element swallowed while editing text (redraw detaches target). Fix round 1 dispatched to abd16a4081e1032f6, FIX_BASE fbf9527.
Task 7: minor (deferred): flatten with unbalanced page stream (unmatched q leaks CTM)
Task 7: minor (deferred): /Rotate not multiple of 90 → NaN in PDF; normalise
Task 7: minor (deferred): colour compared by reference → no-op undo step when re-choosing black
Task 7: minor (deferred): textarea wraps earlier than export when enlarged text is clamped
Task 7: minor (deferred): weak position check in rotated round-trip test (overlay.test.js:304)
User request 2027-01-01: own logo + design. Three directions shown (A Werkstatt blue/yellow, B Wolke red cloud+check on paper white, C Signatur petrol); recommended B; awaiting user's pick. Plan: refine chosen logo, show mockup, get approval, then apply after tools are built (replaces "einfaches Blatt-Symbol" in Task 16).
Design: user picked direction A (Werkstatt: blue #1F4E79, yellow #F5C542, light #F4F6F8, dark #16202B). Name left to controller ("ziemlich cool") → proposed "Stiftwerk" (alternatives Blattwerk, Kontur); refined logo + light/dark mockup shown; awaiting user's OK. Not checked whether the name is in use elsewhere. Apply after tools are built (own task before Task 16; repo/URL stay PDF_Tool).
Design: name DECIDED by user = Stiftwerk. Logo (tilted sheet + stroke) rejected; three new ideas shown (S stroke / pen drawing a line / gear with pen tip); awaiting pick.
Design: name CHANGED by user → PDF-Labor (replaces Stiftwerk). Three lab logos shown (flask / sheet with flask / test tube on yellow); awaiting pick.
Task 7 fix round 1: a8c4bfa (suite 169), re-review dispatched (sonnet). Carry forward: tool handlers are now onDown(pt, pageId, ev, elementId) — elementId is the exact hit without padding; Task 11 drawers for thin/diagonal lines need a wide transparent stroke for touch.
Task 7: fix round 1/5 (3 addressed, 0 open; commits fbf9527..a8c4bfa)
Task 7: complete (commits 2df8163..a8c4bfa, review clean after round 1). Pushed to origin stufe-1.
Task 7: minor (deferred): in the text tool, editing existing text needs an exact hit (~10 px high on phone); tap beside opens new text — product trade-off, ask user after iPhone test
Task 7: minor (deferred): comment at js/tools/text.js:82 overstates "no jump" when enlarge != 1
Task 8: dispatched, BASE a8c4bfa, model sonnet.
Design: name CHANGED again by user → PDF-Werk (final so far; replaces PDF-Labor). Three logos shown (Werkhalle / W stroke / sheet with gear); awaiting pick. User's 'stopp' read as ending the name discussion, build continues (told user the stop button halts work).
Design: user picked logo 1 Werkhalle for PDF-Werk. Refined SVG saved as logo-werkhalle.svg in this workspace (not yet in repo). Mockup light/dark shown (navy #16324F, yellow #F5C542, light bg #F4F6F8, dark bg #111A24; active tool = navy chip with yellow icon / yellow chip in dark); awaiting approval. To build as own task after the tools (name, icons, manifest, colours, start page).
Design APPROVED by user 2027-01-01: name PDF-Werk, logo Werkhalle (logo-werkhalle.svg), colours as in mockup. Build as own task after the tools (after Task 14, before/with Task 16 PWA icons).
User decision 2027-01-01: after Task 8 is accepted+pushed → commit ledger + logo into repo, push, then trial run of tests in cloud (env Default, repo claudius130381/PDF_Tool); move Tasks 9-17 to cloud only if tests pass there.
Task 8: implemented a8c4bfa..668ed8b (suite 207), in review (sonnet).
Ruling: with Text/Häkchen tool active a tap on a form field places the user's element; only Hand opens the field — the user chose the tool deliberately and Hand is the default — if wrong: small change in overlay pass-through.
Task 8 limits (tell user at acceptance): multi-select lists take one value; flatten of unusual third-party field appearances may misplace; auto font size capped at 12 pt.
Task 8: review → Needs fixes. Critical: checkbox field with differing on-values (Ja/Nein) saves the opposite answer. Important: dangling /Fields ref or page-less widget makes whole export throw. Fix round 1 dispatched to a27497ed154a63e1a, FIX_BASE 668ed8b (plus two folded minors: Heute vs maxLength, a11y label from /TU).
Task 8: minor (deferred): checkbox hit areas can cover neighbouring text inputs (stack typed inputs above .form-hit)
Task 8: minor (deferred): multi-select lists lose selections
Task 8: minor (deferred): text alignment /Q and comb spacing ignored on screen
Task 8: minor (deferred): flatten may misplace unusual foreign appearances (BBox/Matrix) — check with user's real PDFs
Task 8: minor (deferred): weak assertion in forms-ui "Ebene lässt Tipps durch"
Task 8: minor (deferred): js/forms.js 413 lines — split readFields into own module
User 2027-01-01 late: "bitte arbeite durch, ich gehe schlafen". Ruling: keep building locally overnight (Tasks 8 fix → 9 → …), push each accepted task to stufe-1; commit ledger+logo into repo after Task 8; cloud test run only as a side check, the actual move is decided with the user in the morning — a cloud session cannot be supervised while the user sleeps — costs nothing if wrong. Keep-awake requested (session_idle; closed lid still sleeps).
Task 8 fix round 1: a987e85 (suite 217), re-review dispatched.
Task 8: fix round 1/5 (4 addressed, 0 open; commits 668ed8b..a987e85)
Task 8: complete (commits a8c4bfa..a987e85, review clean after round 1). Pushed.
Task 8: minor (deferred): flatten-loop catch warns "nicht gespeichert" for untouched broken fields (guard with Object.hasOwn(state.formValues, name))
Task 8: minor (deferred): readStates has one try around the whole loop — one broken checkbox (/AP without /N) disables radio/JaNein mapping for later fields; use try per field
Task 8: minor (deferred): every form PDF parsed a second time with pdf-lib on open (cost on large forms, unmeasured)
