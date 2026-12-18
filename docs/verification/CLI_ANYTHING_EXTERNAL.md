# External CLI-Anything verification

Reclaimer's CLI-Anything catalog is pinned to `34f519533bc175d2fe287ab8316b0dd99bb9cc43`. Of the 35 external entries in that catalog, 30 have checksum-verified provisioning recipes. The primary artifact and its version or commit are recorded in the [package inventory](../../lib/app-external-packages.json). Build receipts include the provider checksum and exact local image ID. npm, pip, and Debian dependencies resolve at build time. The local image ID identifies the build that ran.

In the initial round, the 30 provisioned entries passed startup checks. Eight completed local workflows and six completed loopback service workflows. The catalog verifier prepared 99 of 104 entries and reported zero failures for the available images.

The checks ran with Linux containers on Docker Desktop. Workers used network isolation, a read-only filesystem, selected fixture files, and a separate output directory. Local HTTP fixtures ran inside the same worker and verified the expected request path or protocol exchange. The checks used public package downloads and disposable inputs.

| External entry | Observed result | Additional prerequisite |
| --- | --- | --- |
| 1password-cli | The worker now starts the native daemon with its own Unix identity and reaches the account check. | A dedicated 1Password account and authorized test transport for vault workflows. |
| android-cli | Analyzed a synthetic JAR via `android analyze --analysis=basic --format=json`. | Optimization analysis downloads a separate vendor pack. SDK, build, and device operations need the associated SDK and tools. |
| arcgis-pro | Native backend required. | Licensed ArcGIS Pro and its ArcPy environment on Windows. |
| browser-cdp | A Reclaimer worker launched clean Chromium and navigated to the staged HTML fixture. | Network access for navigation outside the worker. |
| clibrowser | Fetched a disposable loopback HTML page and verified HTTP 200. | Network access to an explicitly selected site for external browsing. |
| cloakbrowser | Catalog reference retained. | Browser evasion capabilities are outside the integration. |
| contentful | CLI startup observed. | Contentful account with a disposable space and environment. |
| deployhq | CLI startup observed. | DeployHQ account and an owned test project. |
| elevenlabs | CLI startup observed. | An ElevenLabs test account with provider access. |
| feishu | Extracted and checked the mailbox-list input schema locally. | A Lark test workspace for live requests. |
| generate-veo-video | CLI startup observed. | An authorized Google Cloud project with generation enabled. |
| hacker-feeds-cli | The host fetched live Hacker News data and the pinned `hf` companion rendered the selected stories in the worker. | Other feed sources have separate prerequisites. |
| inkstitch | Opened and normalized a synthetic SVG project, then enumerated the known path from the generated project. | Native Ink/Stitch for stitch-plan rendering or machine-format export. |
| jimeng | CLI startup observed. | A Dreamina or Jimeng test account with generation access. |
| magnific | CLI startup observed with the pinned MCP companion installed. | A Magnific account with OAuth access. |
| meerk40t | Loaded a synthetic SVG and exported a valid SVG using the dummy device. | A dedicated device and test setup for hardware control. |
| minimax-cli | Official `mmx-cli` started through the catalog's `minimax-cli` entry point. | A MiniMax test account with generation access. |
| obsidian-agent-cli | Checked REST availability and listed a known command against a loopback fixture. | An isolated Obsidian vault with its Local REST API plugin configured. |
| obsidian-cli | The pinned desktop and native CLI read a staged note and created a Markdown artifact in separate disposable vaults. | A selected profile and authentication for live Sync or Publish operations. |
| openwebui | Read the version from an owned loopback HTTP fixture and verified its response. | A running OpenWebUI test deployment for live API calls. |
| palmier | Verified MCP initialization, notification, and tool discovery on a loopback fixture. | Palmier Pro with its local MCP server running in a test profile. |
| pieces | Verified user, application, model, and asset lookups against a loopback fixture. | A dedicated Pieces OS test instance. |
| py4csr | The Reclaimer-authored `tracecsr summary` adapter produced counts, means, and medians through the published library. | Additional CLI operations need their own interface and verification. |
| sanity | Extracted a JSON schema from a disposable project and verified the fixture document type. | A Sanity test project for hosted schema and content operations. |
| sentry | Injected an identical debug ID into disposable JavaScript and its source map and checked both outputs. | A Sentry test project for uploads. |
| shopify | Theme Check reported the expected missing Liquid snippet in a disposable theme. | A Shopify development store for hosted operations. |
| smithue-cli | CLI startup observed. | Unreal Engine on Windows with the SmithUE plugin loaded in a test project. |
| stata | The catalog source and public package probes did not yield an installable harness. | A usable Stata harness and a licensed Stata installation. |
| suno | CLI startup observed. | Access to the provider used by this CLI, sunoapi.org. |
| tinyfish | Sent a search with a fixture key and verified the response from a loopback endpoint. | A TinyFish test account and API key. |
| ueatelier | CLI startup observed. | Unreal Editor 5.6 or 5.7 with the UEAtelier plugin in a disposable project. |
| ve-twini | Python harness startup observed. | The upstream companion CLIs and an authorized test service session. |
| vivideo | CLI startup observed. | Vivideo test credentials and generation access. |
| wecom | CLI version observed with Debian's CA store installed. | A supported WeCom test account. |
| x-twitter-scraper | CLI startup observed. | An authorized Xquik test account for the selected API operations. |

The catalog receipt SHA-256 is `80931101332638e14d6939ed610583b7b924862adcd2b1cfad4ee5ad59220602`.

The original integration records are in [CLI-Anything integration verification](CLI_ANYTHING_INTEGRATION.md). Provider references for the catalog discrepancies include [MiniMax CLI installation](https://platform.minimax.io/docs/token-plan/minimax-cli), [Py4CSR on PyPI](https://pypi.org/project/py4csr/), and [the Android CLI reference](https://developer.android.com/tools/agents/android-cli).

The full Reclaimer suite passed 644 tests, with 50 skipped and zero failures. The build check reported 139 MCP operations and six prompts with all handlers present.

## Reproduce the checks

Build the named app from the pinned CLI-Anything checkout and save the returned image ID.

    node scripts/reclaimer.mjs app build sentry --source <source-depot> --format json

Run the command with selected fixture files and verify the receipt and artifact content. For Sentry, stage a JavaScript file and its companion map through `--inputs`, add `--editable`, and use `["sourcemaps","inject","--json","/artifacts/work"]` as `--argv`. The source files should retain their original hashes. The copied JavaScript and map should share the same debug ID.

Use the fixture verifier with exact image IDs and a new evidence directory to rerun the loopback checks.

    node scripts/verify-external-app-services.mjs <new-evidence-directory> openwebui=<image-id> palmier=<image-id> pieces=<image-id> clibrowser=<image-id> tinyfish=<image-id> obsidian-agent-cli=<image-id>

Run `app verify --smoke` against the same source depot to inspect each provisioned image's startup receipt. The Docker receipts record whether each owned container was removed.

## Real backend follow-up

Three of the 21 entries under follow-up completed another workflow on December 17, 2026. Hacker Feeds requested the official Hacker News top-stories list and five items. Reclaimer checked that all five titles appeared in the pinned worker output. Obsidian 1.13.7 read a staged Markdown note and wrote a new note in a separate run. Py4CSR 0.1.1 processed a synthetic four-row CSV and returned the expected group means of 2 and 9 and an overall mean of 5.5. The Obsidian read and Py4CSR runs preserved their original input files.

| Evidence | SHA-256 |
| --- | --- |
| Hacker News live receipt | `df16dadc71dad1f80ee2cd05563eedf8b6ec2fa39b774c04c8155d085e7c6350` |
| Obsidian read receipt | `f441db4c1cd1196152d1a134101306496df8d33c3f9f40fb9a21ae6a06a4abbd` |
| Obsidian create receipt | `e967a14a8779f05e95cf2b955ba38e9803bc74fb3bada7bbc5e5b470ba394c2e` |
| Py4CSR summary artifact | `ca7a2f3d5f9d68723d1d2a0d6c0498d17f9efb0ad0f48f8eda2e55585de2d712` |

The 1Password CLI previously stopped during daemon setup. With a worker-owned home and Unix identity, the same operation now reports that it needs an account. The worker was removed after the check. UEAtelier and SmithUE need Unreal Editor with their respective plugins in separate test projects. ArcGIS Pro needs a licensed ArcPy environment, and Stata needs a reachable harness distribution and a licensed installation. The checked Stata repository was inaccessible and the PyPI package endpoint returned 404.

Contentful, DeployHQ, ElevenLabs, Veo, Jimeng, Magnific, MiniMax, Suno, VE Twini, Vivideo, WeCom, and Xquik still need their own test environments or authorized sessions. No usable test binding was identified during the follow-up. CloakBrowser remains a catalog reference for its browser-evasion features.

The full regression run finished with 645 passed, 50 skipped, and zero failures. The final catalog prepared 101 of 104 entries and reported zero failures. The focused suite passed all 11 tests with the Py4CSR and Obsidian images enabled. The catalog receipt SHA-256 is 98f2d7108cae38101818d5ad1d490da9691829b15cff90bd49561204fd9b1d46.

[Official Hacker News API](https://github.com/HackerNews/API) Â· [Obsidian CLI documentation](https://obsidian.md/help/cli) Â· [Py4CSR package](https://pypi.org/project/py4csr/) Â· [1Password CLI authentication](https://www.1password.dev/cli/app-integration) Â· [ArcPy license requirements](https://support.esri.com/en-us/knowledge-base/faq-can-arcpy-be-used-without-installing-arcgis-pro-000032656)

The next round added dedicated backend checks for 1Password, UEAtelier, and SmithUE. Each native CLI passed against an owned protocol fixture. Live acceptance requires its selected test endpoint. [Backend access and verification](CLI_ANYTHING_TEST_ACCESS.md)
