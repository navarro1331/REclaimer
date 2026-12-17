# Test access for the remaining CLI-Anything integrations

Reclaimer's `app backend-check` runs a specific read-only operation for each of 1Password, UEAtelier, and SmithUE. The host makes the request to the selected test backend. The pinned CLI checks the projected response inside its offline worker, and Reclaimer saves the receipt. All three pinned CLIs completed this path against disposable loopback fixtures. Live acceptance needs the dedicated endpoints below. The focused Reclaimer verification finished with 18 passed, two optional desktop checks skipped, and zero failures.

Share the test endpoint, fixture IDs, and local credential binding name. Keep the credential value in the local test session or approved secret store. For generation services, specify a test credit ceiling and one approved sample.

## First three integrations

| Integration | Test access needed | First live acceptance |
| --- | --- | --- |
| 1Password | A reachable 1Password Connect origin, an access token with read access to one dedicated test vault, the vault ID, and the item ID and title of an empty Secure Note. Provide the name of the local environment variable holding the token. | Read the selected note and verify its ID, title, vault, and category through the pinned CLI. Only projected metadata enters the worker. [Connect with the CLI](https://www.1password.dev/connect/cli) |
| UEAtelier | A lab with Unreal Editor 5.6 or 5.7, the compatible UEAtelier plugin built and enabled in a disposable project, that project's name, and its reachable loopback MCP URL. | Check the advertised editor-status tool and verify the returned project and engine version. [UEAtelier](https://github.com/edwinmeng163-oss/UEAtelier/tree/6e7b775511f590a563217b3bb69487a4635cdab4/Tools/UEAtelierCli) |
| SmithUE | A Windows Unreal Editor lab with the SmithUE plugin compatible with CLI 0.8.0, a disposable project, its name, and its current SmithUE `.port` file. Run Reclaimer where that local port is reachable. | Verify the project binding from the selected portfile and check the plugin's ready state. [SmithUE plugin](https://github.com/123dx-svg/SmithUE) |

Use the image ID from `app build` and a new output directory.

    node scripts/reclaimer.mjs app backend-check 1password-cli --image <image-id> --output <new-directory> --endpoint <connect-origin> --vault <test-vault-id> --item <empty-note-id> --expected-title "<note title>" --token-env <local-env-name> --format json
    node scripts/reclaimer.mjs app backend-check ueatelier --image <image-id> --output <new-directory> --endpoint http://127.0.0.1:8765/mcp --project <test-project> --format json
    node scripts/reclaimer.mjs app backend-check smithue-cli --image <image-id> --output <new-directory> --portfile <test-project-portfile> --project <test-project> --format json

## Remaining integrations

| Integration | Test access needed |
| --- | --- |
| Contentful | A disposable space and environment ID, plus a management credential scoped through a test user that can read its content model. [Contentful authentication](https://www.contentful.com/developers/docs/references/authentication/) |
| DeployHQ | A test account subdomain, project identifier, and read-only API binding for a user with project access. [DeployHQ API keys](https://www.deployhq.com/support/api/api-keys) |
| ElevenLabs | A restricted test workspace key for model discovery and, for audio generation, an approved voice and credit limit. [ElevenLabs API authentication](https://elevenlabs.io/docs/api-reference/authentication) |
| Generate Veo Video | A Google Cloud test project, region, an authorized identity with access to the selected Veo model, and a disposable output bucket if using Vertex AI storage output. Include the generation budget. [Vertex AI Veo](https://cloud.google.com/vertex-ai/generative-ai/docs/video/generate-videos-from-text) |
| Jimeng / Dreamina | A dedicated account in the supported region, an approved local CLI session, and an allowed sample and credit ceiling for generation. |
| Magnific | A dedicated Magnific account with the pinned integration's OAuth consent and an approved fixture asset and generation budget. |
| MiniMax | A test API binding for the enabled MiniMax region and model, plus a credit limit for a small generation. [MiniMax CLI](https://platform.minimax.io/docs/token-plan/minimax-cli) |
| Suno | A test key for the pinned CLI's provider, sunoapi.org, and an approved generation budget or a job ID owned by the test account. [Suno API documentation](https://docs.sunoapi.org/) |
| VE Twini | An authorized test X account, the pinned companion CLI versions, and a permitted read-only operation through their supported sign-in paths. |
| Vivideo | A test account and API binding for the pinned CLI, plus an owned job ID or an approved sample and budget for generation. |
| WeCom | A test organization and a dedicated application or bot identity with permission for the selected read-only operation. Provide an isolated test conversation only if message delivery is part of acceptance. |
| Xquik | A dedicated API binding, a permitted query or fixture account, and a read-only test scope. |
| ArcGIS Pro | A licensed Windows installation with its ArcPy environment, a disposable project or geodatabase, and a test job on that machine. [ArcPy licensing](https://support.esri.com/en-us/knowledge-base/faq-can-arcpy-be-used-without-installing-arcgis-pro-000032656) |
| Stata | A licensed Stata installation, a disposable dataset, and an accessible upstream harness distribution or its approved replacement. |
| CloakBrowser | Catalog reference. Browser-evasion functionality remains outside Reclaimer's supported integrations. |
