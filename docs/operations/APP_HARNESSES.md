# App harnesses

Use the Reclaimer app commands to discover app interfaces, plan a harness from evidence, build an individual package, and verify artifacts in an offline worker.

| Capability | Reclaimer command |
| --- | --- |
| Search pinned harnesses and public CLI references | app catalog, app info |
| Inspect workflows, pick a recipe and find offline providers | app matrix, app matrix-plan, app matrix-install |
| Generate, refine, test and validate a harness with the original developer tooling | app workflow, app tooling |
| Mirror the source revision into a separate local Git object depot | app source |
| Inspect a build context or build and install selected app packages | app prepare, app build, app install, app build-generated |
| Audit installed app images, rebuild and remove a selected image | app installed, app status, app update, app uninstall |
| Run one app action or upstream test suite | app run, app test |
| Verify catalog contexts, recipes and available worker startup | app verify |
| Use a native desktop backend on an isolated virtual display | app build --desktop, app run --desktop, app test --desktop |
| Read the live Ollama Cloud catalog or request authenticated generation | app cloud models, app cloud generate |
| Read live Hacker News stories through Hacker Feeds | app live hacker-feeds-cli |
| Check a dedicated 1Password note or Unreal editor test backend | app backend-check |
| Inspect a preview bundle, render its HTML or follow a live session | app preview inspect, html, trajectory, watch, open |

## Build and operate an app

Begin with the app's requirements. The pinned inventory contains 79 harness registry entries and 24 external CLI references. Sixty-eight registry entries point to package source in the pinned tree. The unregistered Rekordbox package brings the local source inventory to 69 packages. A source package establishes an available build input. App capabilities still depend on native executables, remote services, SDKs, operating systems, and individual package terms.

Use a pre-existing parent directory for new source, build context or output directories. An existing local CLI-Anything Git checkout containing the source pin works in place of the source depot.

    node scripts/reclaimer.mjs app catalog --query draw.io --format json
    node scripts/reclaimer.mjs app source --output <new-source-depot> --format json
    node scripts/reclaimer.mjs app build drawio --source <source-depot> --format json
    node scripts/reclaimer.mjs app installed --format json

Supply the installed image ID returned by build. Pass --argv a JSON string array with container paths. Pass each CLI argument as a distinct value when invoking from an agent or script.

| Input | Value |
| --- | --- |
| App | drawio |
| Image | The returned exact image ID |
| Output | A new local directory |
| App argv JSON | ["--json","project","new","-o","/artifacts/diagram.drawio"] |

Use app run with --image, --output and --argv. Add --inputs with a JSON array of explicit file paths to stage read-only copies in /project. Add --editable to give an application a working copy under /artifacts/work and preserve the source. Both app outputs and the run receipt carry hashes or identities for the selected inputs, retained artifacts and worker cleanup.

For app test, build the image with --with-tests and provide a new output directory. Some upstream tests need the real backend and will skip or fail on the base image. App update rebuilds against the recorded integration pin and returns the previous exact image ID. An upstream revision change requires reviewing the pin, catalog and notices. For a catalog entry with a locked package recipe, use the normal app build command without a base override. App info reports the package URL, version or commit, and checksum. Reclaimer checks the download during the Docker build and returns the provider checksum with the exact image ID. A supported entry with a separately provisioned backend can use --base with its digest-pinned image.

## Use app evidence to build a harness

Use an owned artifact or documented app interface. First use the existing Reclaimer artifact and comparison routes to identify what is observed and what remains unknown. Export the exact CLI-Anything developer tooling with app tooling generate, refine, test or validate. Pass --evidence to include a bounded Reclaimer record or evidence bundle as a hash-bound reference. The archive contains the upstream Claude, Codex and other agent integrations along with their instructions. Load the needed resources in an isolated development session, choose the single app/backend, and build and verify the proposed CLI there. Use app build-generated with a name starting with generated-, the clean committed harness checkout, the package executable, and the Python or Node package system. It builds offline from the committed files and labels the image with that commit. Supply a digest-pinned base with dependencies already installed or cached for packages that need them. App run and app status accept the image from this build. Use a dedicated harness repository containing only the files intended for the image.

## Desktop backends

Inkscape, LibreOffice, and VideoCaptioner have built-in Linux desktop profiles. Build an image with --desktop and select --desktop when running or testing the harness. Reclaimer starts Xvfb in the same offline worker, waits for its private socket, and runs the app there. The native application gets a fresh runtime directory. Prepared bases for other apps need Python, Xvfb, and the selected native backend.

## Live Hacker News

Build the Hacker Feeds image and provide its exact image ID with a new output directory. The host fetches the official top stories and the selected item records. The pinned CLI renders those records inside its offline worker. The receipt contains the response digests, selected stories, and worker cleanup.

    node scripts/reclaimer.mjs app live hacker-feeds-cli --image <image-id> --output <new-directory> --limit 5 --format json

## Dedicated test backends

Use app backend-check to verify a selected empty 1Password note, UEAtelier editor status, or SmithUE readiness. The host makes the scoped request. The native CLI uses a projected response in its offline worker and returns a receipt. [Required test access and commands](../verification/CLI_ANYTHING_TEST_ACCESS.md)

## Obsidian and Py4CSR

The locked Obsidian image starts the vendor desktop under Xvfb and enables the CLI in a new worker profile. Pass selected files with `--inputs` to seed the vault. Obsidian writes the job vault under the output directory. With `--editable`, it uses the existing working copy under `work`.

    node scripts/reclaimer.mjs app run obsidian-cli --image <image-id> --output <new-directory> --inputs '["<selected-note>"]' --argv '["read","file=Probe"]' --format json

The Py4CSR recipe supplies a Reclaimer-authored `tracecsr summary` adapter for the published library. Pass a CSV with a numeric value column and a grouping column. The worker writes counts, means, and medians to a JSON artifact.

    node scripts/reclaimer.mjs app run py4csr --image <image-id> --output <new-directory> --inputs '["<csv>"]' --argv '["summary","--input","/project/study.csv","--value","value","--group","cohort","--output","/artifacts/stats.json"]' --format json

## Cloud

App cloud models fetches the public Ollama Cloud model catalog over HTTPS, saves the exact response and digest, and passes it to the Ollama harness through an internal loopback server. The worker stays offline. Provide an Ollama harness image and a new output directory.

App cloud generate submits one non-streaming request to Ollama Cloud with a selected model and prompt file. Select the local bearer-token environment variable by name with --token-env. Authentication stays in the host request, and the receipt records the response digest and HTTP result. The request record distinguishes an attempt from a completed response. Hosted usage and account access depend on the configured provider. [Ollama Cloud authentication](https://docs.ollama.com/api/authentication)

## Live preview

Build preview-hub and provide its image to preview inspect or preview html for a static bundle. For a live session, preview watch follows session.json and its current bundle inside the selected --scope directory. When the current link points to a sibling bundle, choose an owned scope containing both session and bundles. Supply a separate new output directory. Preview open additionally launches the loopback URL in the local default browser. Preview trajectory reads the session's retained timeline.

The watcher renders each verified head in an offline worker and serves the published HTML, image and media files at a temporary loopback URL. The frame has scripts disabled and local assets support range requests. If the head advances while rendering, the watcher retains the last complete preview and retries. Ctrl+C or --duration-ms stops the server. [Upstream preview protocol](https://github.com/HKUDS/CLI-Anything/blob/34f519533bc175d2fe287ab8316b0dd99bb9cc43/docs/PREVIEW_PROTOCOL.md)

## Verification

Use app verify with --source and --output to check the catalog's pinned build contexts, capability plans and recipes. Add --smoke to check startup on any matching installed images. The JSON report records a state for every entry, including external references and missing images. The separate scripts/verify-app-startup.mjs verifier accepts the source depot and a new evidence directory. It builds all in-tree Python packages inside a worker with networking disabled and probes their entry points, using a base image with test dependencies. Optional app names select a subset. Startup success establishes the entry point rather than live behavior across all app operations. [Integration verification](../verification/CLI_ANYTHING_INTEGRATION.md) Ã‚Â· [External app verification](../verification/CLI_ANYTHING_EXTERNAL.md)

## Scope and implementation

The package build runs from a scratch context containing a committed archive and generated Dockerfile. Dependency downloads happen in the Docker build. Runtime containers use a read-only filesystem and selected input copies, a dedicated output directory, no network, no port exposure, no host credentials, no capabilities, a non-root UID, time and capture limits, and exact container ownership cleanup. The host launches processes using argv arrays. App binaries are installed in local Docker images. Desktop and native dependencies may require a compatible separately provisioned base image. The host handles the explicit cloud request and loopback preview while worker app execution stays offline. OS-specific desktop plugins, external app packages, and additional cloud providers have separate prerequisites.

The catalog is a projection of the three pinned upstream registries. It preserves app identifiers, requirements, supported package locations, provider data and recipes. Installer command strings and analytics are excluded from the Reclaimer execution path. Generation and other host-agent integrations are delivered as pinned development resources. The Reclaimer app group adds local CLI commands and keeps the existing CLI and MCP contract files intact.

The existing package inventories and notices govern dependency attribution. CLI-Anything is pinned at 34f519533bc175d2fe287ab8316b0dd99bb9cc43. The registry projection includes original catalog metadata. Individual upstream packages may carry separate or conflicting declarations. [Pinned upstream](https://github.com/HKUDS/CLI-Anything/tree/34f519533bc175d2fe287ab8316b0dd99bb9cc43), [Third-party notices](../../THIRD_PARTY_NOTICES.md)
