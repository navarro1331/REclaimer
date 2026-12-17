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
