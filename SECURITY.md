# Security Policy

## Security model

`admob-mcp` runs locally on your machine over stdio:

- **Read-only access:** requests only `https://www.googleapis.com/auth/admob.readonly` and `https://www.googleapis.com/auth/admob.report`. All tools carry `readOnlyHint: true`.
- **Local credentials:** OAuth refresh tokens are stored locally in `credentials.json` with `0600` file permissions (`0700` directory).
- **No telemetry:** the server only communicates with `oauth2.googleapis.com` and `admob.googleapis.com`.

## Supported versions

Security fixes are applied to the latest release on the `main` branch.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories:

- <https://github.com/oleksandrtry/admob-mcp/security/advisories/new>

*(Make sure Private Vulnerability Reporting is enabled in the repository settings, and never include OAuth client secrets, refresh tokens, or real AdMob publisher IDs in public issues.)*
