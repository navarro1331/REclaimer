# CLI-Anything integration verification

Source revision 34f519533bc175d2fe287ab8316b0dd99bb9cc43. Reclaimer baseline 715b27c7d8fa52273e15ed3d4c4d32e20b1de747. The app command group uses the pinned upstream package sources and keeps the native Reclaimer CLI and MCP schemas byte-identical. [App commands](../operations/APP_HARNESSES.md)

| Check | Observation |
| --- | --- |
| Source and authoring | A fresh Git depot fetched the exact upstream commit. The complete developer tooling export contained 65,228,800 bytes with SHA-256 3904ed84f19a1e13a5ee47f34d469ac7de05b4c0c3296ba2ed22792471609294. |
| Catalog and matrix inventory | 104 entries include 79 upstream harness registry entries, 24 public CLI references, and the unregistered Rekordbox package. The five matrices carry 62 capabilities and 32 recipes. |
| Build context preparation | All 69 in-tree packages produced a context using only the pinned source paths and license. This check verifies source availability and build context preparation. |
| Draw.io offline operation | Created a diagram, added a label to a working copy, parsed the output XML, and rechecked the unchanged input. The upstream draw.io suite in the worker passed 142 tests and skipped three. Output SHA-256 8735474987e9e1014e7fb1145d51f781a0a0c0e12b7ecba57dc4a5ebe27deb9d. |
| Sketch offline operation | Built an owned Sketch document, verified the ZIP document and expected layer, inspected the file with Reclaimer, and exported a refinement handoff with the exact Reclaimer evidence digest. Output SHA-256 fa9a97e3fb6999dad0e022b98c1d5d294e0cae2e9feffb3e2f1e9fc3e46167ac. |
| Preview bundle | Created an owned single-pixel preview, inspected its metadata, and rendered HTML. Verified that the copied image matches the source bytes and the page resolves it by a local relative path. Output SHA-256 60ee5f0449a1f026d73e71b13ad7b0789b542243df1be06d20b152e4b680b749. |
| App image lifecycle | Rebuilt Sketch from the pinned source, verified the previous image stayed addressable, and removed only the exact superseded proof image. |
| New harness | Built an authored Node CLI from a separate committed fixture with build networking disabled. Offline execution returned the expected byte count for a selected input, with its hash and owned container cleanup recorded. |

App-specific runtime proof applies to the workloads above. Additional catalog entries and matrix providers have their own installation, platform, licensing or service requirements. The tooling export carries all source assets, including workflows that need a separate desktop, live preview, or authenticated provider setup.

## Reclaimer regressions

The broad suite initially recorded 636 pass, four fail and 50 skipped. Routing the app group separately restored both frozen CLI discovery tests. The originally absent owned Linux X11/AT-SPI fixture passed after building the fixture image in the integration test scope. Both Chromium tests passed on an isolated rerun. The earlier run's Chromium coverage assertion remains recorded as a transient failure. This combination is broad-suite evidence plus focused reruns.

Final focused regression passed all 22 tests across the app group, offline package installation, installed app discovery, worker ownership and cleanup, and the frozen CLI and MCP interfaces. The build check covered 229 syntax files and found handlers for all 139 MCP operations and six prompts.

## Extended verification on 2026-12-17

| Area | Observed result |
| --- | --- |
| Catalog and matrix coverage | 104 catalog rows checked, all 69 in-tree build contexts prepared, and all 62 capabilities and 32 recipes resolved across five matrices. The catalog identifies 35 entries with external package requirements. |
| Entrypoint coverage | The offline startup fixture checked 68 Python packages. A shared verification base supplied the declared missing libraries; a focused rerun cleared the last 3MF startup failure. The Node-based Sketch package also ran in the Reclaimer worker. These checks establish startup for all 69 in-tree harnesses. |
| Native desktop | An isolated Xvfb display ran Inkscape and LibreOffice with no host display binding. Native PDF exports passed signature and artifact checks. Inkscape PDF SHA-256 ebad61905d1e1ac126f95253e0a2ead83f1db133fa51c391116a95cf833dd039. LibreOffice PDF SHA-256 b3197f4dbc4af5cdb5eeb54ae7152e142b420e3acb33807b2f46203c14335df9. |
| Live cloud | Ollama Cloud's public model catalog returned HTTP 200 with 28 models. The offline Ollama harness consumed the catalog through its private loopback service and exited successfully. A second live run matched the complete catalog returned by the harness. Response SHA-256 41ac26ee390abe86b4ed1abb631137e94dc0ca5a77142c5ea0262aca071b2fb6. Authenticated generation exercised a fixture transport. The local environment had no Ollama Cloud API key configured. |
| Live preview | The real preview-hub renderer produced two new preview pages. Chromium observed the live head advance, decoded the first image, and verified that prior publications remained available. Range requests stayed inside the published asset scope, and cancellation closed the loopback server. |
| Reclaimer regression suite | 643 passed, 50 skipped, zero failures. The run used the existing owned Linux UI fixture. The separate real-Chromium preview run passed three checks. Final focused app, packaging, and contract regression passed 25 tests. |
| Upstream app tests | Draw.io 142 passed and three skipped, Inkscape 206 passed and four skipped, and Ollama 88 passed and 11 skipped. LibreOffice passed all 180 tests in the final desktop-worker run, including Calc XLSX and Impress PPTX conversions. Earlier runs hit a spreadsheet crash and presentation conversion failures. The working worker uses single-threaded LibreOffice conversion and Docker's init process for desktop child cleanup. |
| VideoCaptioner | The pinned upstream startup depended on a missing review module. The local image overlays an independently authored SRT/VTT/ASS comparison and FFmpeg preview adapter. The runner stages all four original v1.4.2 styles missing from the wheel. All 32 upstream tests passed. A real FFmpeg preview rendered visible caption pixels in a 320 by 180 PNG with SHA-256 e57f7ad216ede774c2553778fe5659def573f2fc567f2cda1625477d52f19f44. |

The five app suites passed 648 tests and skipped 18 in the recorded runs. Live cloud generation consumes the operator-selected provider's credentials and usage allowance. Real accounts and additional cloud providers have separate configuration. Native desktop evidence covers the named Linux backends inside the worker. The test matrix distinguishes startup checks from app-specific command behavior.
