# Security Policy

## Reporting a Vulnerability

PoE Crafting Blueprint is a static web application without user authentication. Its only server code, in `functions/`, creates and opens short links. However, if you discover a security issue (such as XSS, dependency vulnerabilities, or unsafe URL fragment or short link handling), please report it privately rather than opening a public issue:

- Use GitHub's **Private Vulnerability Reporting** feature under the repository's **Security** tab (`Security → Advisories → Report a vulnerability`).

Please include reproduction steps and, if applicable, the affected URL hash or browser environment. We will review and respond as soon as possible.
