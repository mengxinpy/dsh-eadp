Adds [mengxinpy/dsh-eadp](https://github.com/mengxinpy/dsh-eadp), an EADP administration sidebar for DeepSeek Harness.

What it does:

- Right-sidebar panel (shown as an EADP tab on the **Plugins** page's right pane) for signing in to one or more EADP environments with a global or tenant admin account, and switching between them.
- Server-side login flow against the EADP gateway (`/api-gateway/sei-basic/auth/login`), including the multi-tenant, image-captcha, SMS second-factor and first-time password change prompts; credentials are stored in the macOS keychain and the issued API key is handed to the upstream `eadp-cli` so the agent can drive it.
- Exposes a model-callable tool for running EADP CLI resources (query / preview / write), with a single confirmation gate on writes.
- Keeps a searchable operation history — persisted as JSONL on disk, filterable by kind and time range from the panel, with secrets redacted from stored arguments and output.
- Ships its own market index at `market/index.json` (format 1) and a 180×180 storefront icon at `assets/icon-180.png`.

Manifest: `dsh.bundle` in `package.json` with `cordis.patch.yml` at the repo root; installed with `dsh plugin add github:mengxinpy/dsh-eadp`. Declares `dsh.engines.dsh: ">=0.2.0-rc.1 <0.3.0"` and was smoke-tested mounting on DSH 0.2.0-rc.2, 0.2.1-rc.5, 0.2.2-rc.5 and 0.2.3-alpha.3 (state endpoint 200, client bundle served, panel renders in each).

Category `tools`: it is an operations surface over an external admin CLI, not a UI theme or a model adapter.
