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
| Inspect and generate static HTML for an existing preview bundle | app preview inspect, app preview html |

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

For app test, build the image with --with-tests and provide a new output directory. Some upstream tests need the real backend and will skip or fail on the base image. App update rebuilds against the recorded integration pin and returns the previous exact image ID. An upstream revision change requires reviewing the pin, catalog and notices. For an external catalog entry, pass a digest-pinned base image containing that entry point and its backend.

## Use app evidence to build a harness

Use an owned artifact or documented app interface. First use the existing Reclaimer artifact and comparison routes to identify what is observed and what remains unknown. Export the exact CLI-Anything developer tooling with app tooling generate, refine, test or validate. Pass --evidence to include a bounded Reclaimer record or evidence bundle as a hash-bound reference. The archive contains the upstream Claude, Codex and other agent integrations along with their instructions. Load the needed resources in an isolated development session, choose the single app/backend, and build and verify the proposed CLI there. Use app build-generated with a name starting with generated-, the clean committed harness checkout, the package executable, and the Python or Node package system. It builds offline from the committed files and labels the image with that commit. Supply a digest-pinned base with dependencies already installed or cached for packages that need them. App run and app status accept the image from this build. Use a dedicated harness repository containing only the files intended for the image.

For previews, build preview-hub, then pass its image ID to app preview inspect or app preview html. The latter copies preview assets and emits static HTML into a new output directory. Captured bundles use regular files. Live sessions with symlinked heads, auto-open, and the upstream live preview server use separate upstream runtime setup.

## Scope and implementation

The package build runs from a scratch context containing a committed archive and generated Dockerfile. Dependency downloads happen in the Docker build. Runtime containers use a read-only filesystem and selected input copies, a dedicated output directory, no network, no port exposure, no host credentials, no capabilities, a non-root UID, time and capture limits, and exact container ownership cleanup. The host launches processes using argv arrays. App binaries are installed in local Docker images. Desktop and native dependencies may require a compatible separately provisioned base image. Cloud APIs, OS-specific desktop plugins, third-party/public-package installation, and live browser bridges require their own environments.

The catalog is a projection of the three pinned upstream registries. It preserves app identifiers, requirements, supported package locations, provider data and recipes. Installer command strings and analytics are excluded from the Reclaimer execution path. Generation and other host-agent integrations are delivered as pinned development resources. The Reclaimer app group adds local CLI commands and keeps the existing CLI and MCP contract files intact.

The existing package inventories and notices govern dependency attribution. CLI-Anything is pinned at 34f519533bc175d2fe287ab8316b0dd99bb9cc43. The registry projection includes original catalog metadata. Individual upstream packages may carry separate or conflicting declarations. [Pinned upstream](https://github.com/HKUDS/CLI-Anything/tree/34f519533bc175d2fe287ab8316b0dd99bb9cc43), [Third-party notices](../../THIRD_PARTY_NOTICES.md)
